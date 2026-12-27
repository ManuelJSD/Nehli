const express = require('express');
const fs = require('node:fs/promises');
const { createWriteStream, constants } = require('node:fs');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const os = require('node:os');
const session = require('../middleware/session');
const admin = require('../middleware/rol')(['admin']);
const music = require('../controllers/musica');
const Collections = require('../models/musicCollection');
const { youtubeMaxMinutes, youtubeImportFailure } = require('../utils/youtubeImportFailure');

const router = express.Router();
const maxBytes = 100 * 1024 * 1024;
const youtubeTimeout = 15 * 60_000;
const probe = promisify(execFile);
const demuxers = { mp3: 'mp3', flac: 'flac', wav: 'wav', m4a: 'mov', ogg: 'ogg', opus: 'ogg',
    aac: 'aac', aiff: 'aiff', aif: 'aiff', wma: 'asf' };
let active = 0;
let editing = false;
const youtubeProgress = new Map();
const error = (status, message) => Object.assign(new Error(message), { status });
const tooLarge = () => error(413, 'Cada archivo admite hasta 100 MiB.');

async function musicRoot() {
    return fs.realpath(path.resolve(process.env.MUSIC_FOLDER || './musica')).catch(err => {
        if (err.code === 'ENOENT') throw error(409, 'La carpeta de Música no está disponible.');
        throw err;
    });
}

function validFolderName(name) {
    return typeof name === 'string' && !!name.trim() && !name.startsWith('.') &&
        Buffer.byteLength(name) <= 255 && !/[<>:"/\\|?*\x00-\x1f]/.test(name);
}

async function folderInside(root, relative, create = false) {
    let directory = root;
    const names = relative ? relative.split('/') : [];
    for (const [index, name] of names.entries()) {
        directory = path.join(directory, name);
        if (create && index === names.length - 1) {
            await fs.mkdir(directory).catch(err => { if (err.code !== 'EEXIST') throw err; });
        }
        const entry = await fs.lstat(directory).catch(err => { if (err.code !== 'ENOENT') throw err; });
        if (!entry?.isDirectory() || await fs.realpath(directory) !== directory) {
            throw error(409, 'La carpeta de destino no está disponible.');
        }
    }
    return directory;
}

async function importDirectory() {
    return folderInside(await musicRoot(), 'Importaciones', true);
}

function validRelative(value) {
    return typeof value === 'string' && value.length <= 4096 &&
        (!value || value.split('/').every(validFolderName));
}

function sendFileError(err, res, next) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    if (['ENOENT', 'ENOTDIR', 'EEXIST', 'ENOTEMPTY', 'EXDEV'].includes(err.code)) {
        return res.status(409).json({ error: 'No se pudo cambiar el archivo o la carpeta. Comprueba el destino y actualiza la lista.' });
    }
    if (['EACCES', 'EPERM', 'EROFS'].includes(err.code)) {
        return res.status(403).json({ error: 'Nehli no tiene permisos para cambiar ese archivo o carpeta.' });
    }
    next(err);
}

router.get('/files', session, admin, async (req, res, next) => {
    const folder = req.query.folder ?? '';
    if (!validRelative(folder)) return res.sendStatus(400);
    try {
        const directory = await folderInside(await musicRoot(), folder);
        const entries = await fs.readdir(directory, { withFileTypes: true });
        const files = entries.filter(entry => validFolderName(entry.name) &&
            (entry.isDirectory() || (entry.isFile() && music.isAudioFilename(entry.name))))
            .map(entry => ({ name: entry.name, folder: entry.isDirectory() }))
            .sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name, 'es', { numeric: true }));
        res.set('Cache-Control', 'private, no-store').json({ files });
    } catch (err) { sendFileError(err, res, next); }
});

async function moveWithCollections(source, target, directory) {
    const ids = await music.movedTrackIds(source, target, directory);
    if (!ids.size) return fs.rename(source, target);
    let moved = false;
    try {
        await Collections.sequelize.transaction(async transaction => {
            const rows = await Collections.findAll({ transaction, lock: transaction.LOCK.UPDATE });
            for (const row of rows) {
                if (row.kind === 'favorite' && ids.has(row.id)) {
                    await Collections.upsert({ accountId: row.accountId, kind: row.kind, id: ids.get(row.id) }, { transaction });
                    await Collections.destroy({ where: { accountId: row.accountId, id: row.id }, transaction });
                } else if (row.kind === 'playlist') {
                    const tracks = typeof row.tracks === 'string' ? JSON.parse(row.tracks) : row.tracks;
                    if (tracks?.some(id => ids.has(id))) {
                        await row.update({ tracks: tracks.map(id => ids.get(id) ?? id) }, { transaction });
                    }
                }
            }
            await fs.rename(source, target);
            moved = true;
        });
    } catch (err) {
        if (moved) await fs.rename(target, source);
        throw err;
    }
}

router.post('/files', session, admin, async (req, res, next) => {
    const { source, action, folder, name } = req.body || {};
    if (!source || !validRelative(source) || !['move', 'rename', 'trash'].includes(action) ||
        (action === 'move' && !validRelative(folder)) || (action === 'rename' && !validFolderName(name))) {
        return res.status(400).json({ error: 'La ruta o el nombre no es válido.' });
    }
    if (active || editing) return res.status(409).json({ error: 'Hay otra operación de música en curso. Inténtalo cuando termine.' });
    editing = true;
    try {
        const root = await musicRoot();
        const parts = source.split('/');
        const basename = parts.pop();
        const parent = await folderInside(root, parts.join('/'));
        const file = path.join(parent, basename);
        const entry = await fs.lstat(file);
        const directory = entry.isDirectory();
        if ((!directory && (!entry.isFile() || !music.isAudioFilename(basename))) || await fs.realpath(file) !== file) {
            throw error(400, 'Solo se pueden gestionar carpetas y archivos de audio dentro de Música.');
        }
        if (action === 'trash') {
            const trash = await folderInside(root, '.nehli-trash', true);
            const slot = await fs.mkdtemp(path.join(trash, 'item-'));
            const manifest = path.join(slot, '.original.json');
            try {
                await fs.writeFile(manifest, JSON.stringify({ source }), { flag: 'wx' });
                await fs.rename(file, path.join(slot, basename));
            } catch (err) {
                await fs.unlink(manifest).catch(() => {});
                await fs.rmdir(slot).catch(() => {});
                throw err;
            }
        } else {
            const destination = action === 'move' ? await folderInside(root, folder) : parent;
            const newName = action === 'rename' && !directory ? name + path.extname(basename) : name;
            const targetName = action === 'move' ? basename : newName;
            if (!validFolderName(targetName)) throw error(400, 'El nombre resultante no es válido.');
            const target = path.join(destination, targetName);
            if (target === file) return res.sendStatus(204);
            if (directory && (destination === file || destination.startsWith(file + path.sep))) {
                throw error(400, 'No se puede mover una carpeta dentro de sí misma.');
            }
            const existing = await fs.lstat(target).catch(err => { if (err.code !== 'ENOENT') throw err; });
            if (existing) throw error(409, 'Ya existe un elemento con ese nombre en el destino.');
            await moveWithCollections(file, target, directory);
        }
        music.refreshAfterImport();
        res.sendStatus(204);
    } catch (err) { sendFileError(err, res, next); }
    finally { editing = false; }
});

router.get('/folders', session, admin, async (req, res, next) => {
    try {
        const root = await musicRoot();
        const folders = [];
        const pending = [''];
        while (pending.length) {
            const parent = pending.pop();
            const entries = await fs.readdir(path.join(root, parent), { withFileTypes: true }).catch(err => {
                if (parent && ['EACCES', 'ENOENT', 'ENOTDIR'].includes(err.code)) return [];
                throw err;
            });
            for (const entry of entries) {
                if (!entry.isDirectory() || !validFolderName(entry.name)) continue;
                const child = parent ? parent + '/' + entry.name : entry.name;
                folders.push(child);
                pending.push(child);
            }
        }
        res.json({ folders: folders.sort((a, b) => a.localeCompare(b, 'es')) });
    } catch (err) {
        if (err.status) return res.status(err.status).json({ error: err.message });
        next(err);
    }
});

async function publishAudio(temporary, directory, name) {
    let audio;
    try {
        const { stdout } = await probe(process.env.FFPROBE_PATH || 'ffprobe', [
            '-v', 'error', '-protocol_whitelist', 'file',
            '-format_whitelist', demuxers[path.extname(name).toLowerCase().slice(1)],
            '-select_streams', 'a:0', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', temporary
        ], { windowsHide: true, timeout: 6000, maxBuffer: 4096 });
        audio = stdout.trim() === 'audio';
    } catch (err) {
        if (err.code === 'ENOENT') throw error(503, 'FFprobe no está disponible para validar el archivo.');
    }
    if (!audio) throw error(422, 'El archivo no contiene una pista de audio compatible.');
    const target = path.join(directory, name);
    try {
        await fs.link(temporary, target);
    } catch (err) {
        if (['ENOSYS', 'ENOTSUP', 'EPERM', 'EOPNOTSUPP'].includes(err.code)) {
            await fs.copyFile(temporary, target, constants.COPYFILE_EXCL);
        } else throw err;
    }
    music.refreshAfterImport();
}

function youtubeVideoId(value) {
    if (typeof value !== 'string' || value.length > 2048) return;
    let url;
    try { url = new URL(value); } catch { return; }
    if (url.protocol !== 'https:' || url.port || url.username || url.password) return;
    let id;
    if (url.hostname === 'youtu.be') {
        id = url.pathname.slice(1);
    } else if (['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(url.hostname)) {
        id = url.pathname === '/watch' ? url.searchParams.get('v') : url.pathname.match(/^\/shorts\/([^/]+)$/)?.[1];
    }
    if (/^[A-Za-z0-9_-]{11}$/.test(id || '')) return id;
}

function youtubeFilename(stdout, id) {
    let title;
    try { title = JSON.parse(stdout.trim()); } catch { /* Fall back to the video ID. */ }
    if (typeof title !== 'string') return 'YouTube-' + id + '.mp3';
    const clean = title.replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ')
        .replace(/^[. ]+|[. ]+$/g, '');
    let prefix = '';
    for (const char of clean) {
        if (Buffer.byteLength(prefix + char) > 220) break;
        prefix += char;
    }
    return prefix.trim() ? prefix.trim() + ' [' + id + '].mp3' : 'YouTube-' + id + '.mp3';
}

async function checkYouTubeDuplicate(directory, id, reuse = false) {
    const entries = await fs.readdir(directory, { withFileTypes: true });
    const existing = entries.find(entry => entry.isFile() &&
        (entry.name === 'YouTube-' + id + '.mp3' || entry.name.endsWith(' [' + id + '].mp3')));
    if (!existing) return;
    if (reuse) return existing.name;
    throw error(409, 'Este vídeo ya está en la carpeta de destino.');
}

function youtubePlaylistId(value) {
    if (typeof value !== 'string' || value.length > 2048) return;
    try {
        const url = new URL(value);
        if (url.protocol !== 'https:' || url.port || url.username || url.password ||
            !['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'].includes(url.hostname)) return;
        const list = url.searchParams.get('list');
        if (/^[A-Za-z0-9_-]{2,100}$/.test(list || '')) return list;
    } catch {}
}

async function listYouTubeVideos(list, controller, preserveRepeats = false) {
    try {
        const { stdout } = await probe(process.env.YT_DLP_PATH || 'yt-dlp', [
            '--ignore-config', '--yes-playlist', '--flat-playlist', '--skip-download',
            '--socket-timeout', '20', '--retries', '3', '--print', '%(id)s',
            '--', 'https://www.youtube.com/playlist?list=' + list
        ], { windowsHide: true, timeout: 120_000, maxBuffer: 2 * 1024 * 1024, signal: controller.signal });
        const ids = stdout.split(/\r?\n/).filter(id => /^[A-Za-z0-9_-]{11}$/.test(id));
        if (!ids.length) throw error(422, 'La lista no contiene vídeos disponibles.');
        return preserveRepeats ? ids : [...new Set(ids)];
    } catch (err) {
        if (err.code === 'ENOENT') throw error(503, 'yt-dlp no está instalado en el servidor.');
        if (err.killed) throw error(504, 'YouTube tardó demasiado en devolver la lista.');
        if (typeof err.code === 'number') throw error(422, 'No se pudo leer la lista de YouTube.');
        throw err;
    }
}

router.post('/youtube/playlist', session, admin, async (req, res, next) => {
    const list = youtubePlaylistId(req.body?.url);
    if (!list) return res.status(400).json({ error: 'Introduce un enlace HTTPS a una lista de reproducción de YouTube.' });
    if (editing || active >= 2) return res.status(503).json({ error: 'Hay otras operaciones de música en curso.' });
    active++;
    const controller = new AbortController();
    const cancel = () => controller.abort();
    res.once('close', cancel);
    try {
        const ids = await listYouTubeVideos(list, controller);
        res.set('Cache-Control', 'private, no-store').json({ ids });
    } catch (err) {
        if (res.destroyed) return;
        if (err.status) return res.status(err.status).json({ error: err.message });
        next(err);
    } finally {
        res.off('close', cancel);
        active--;
    }
});

router.get('/youtube/progress/:id', session, admin, (req, res) => {
    const progress = youtubeProgress.get(req.user.id + ':' + req.params.id);
    res.set('Cache-Control', 'private, no-store').json(progress || { phase: 'preparing' });
});

function watchYouTubeProgress(stream, progress) {
    if (!stream) return;
    let pending = '';
    stream.setEncoding('utf8');
    stream.on('data', chunk => {
        const lines = (pending + chunk).split(/\r?\n/);
        pending = lines.pop();
        for (const line of lines) {
            if (line.startsWith('NEHLI_CONVERT:')) {
                progress.phase = 'converting';
                delete progress.percent;
            } else if (line.startsWith('NEHLI_DOWNLOAD:') && progress.phase !== 'converting') {
                progress.phase = 'downloading';
                const match = line.match(/^NEHLI_DOWNLOAD:\s*(\d+(?:\.\d+)?)%\s*$/);
                if (match) progress.percent = Math.min(100, Number(match[1]));
            }
        }
    });
}

async function importYouTubeTrack(id, folder, newFolder, progress, controller, report = true, reuse = false) {
    const destination = [folder, newFolder].filter(Boolean).join('/');
    let staging;
    try {
        const root = await musicRoot();
        const defaultFolder = folder === 'Importaciones';
        const parent = await folderInside(root, folder, defaultFolder);
        const newEntry = newFolder && await fs.lstat(path.join(parent, newFolder)).catch(err => {
            if (err.code !== 'ENOENT') throw err;
        });
        if (!newFolder || newEntry) {
            const directory = await folderInside(root, destination);
            const existing = await checkYouTubeDuplicate(directory, id, reuse);
            if (existing) return { name: existing, folder: destination, existing: true };
        }
        staging = await fs.mkdtemp(path.join(root, '.youtube-'));
        const args = [
            '--ignore-config', '--no-playlist', '--socket-timeout', '20', '--retries', '3',
            '--js-runtimes', 'node:' + process.execPath,
            '--max-filesize', String(maxBytes), '--no-simulate',
            '--print', 'pre_process:NEHLI_INFO:%(duration)s:%(live_status)s',
            '--match-filter', '!is_live & duration <= ' + youtubeMaxMinutes * 60, '-f', 'bestaudio[protocol=https]',
            '--extract-audio', '--audio-format', 'mp3', '--embed-thumbnail',
            '--embed-metadata', '--no-embed-chapters', '--no-embed-info-json',
            '--print', 'after_move:%(title)j',
            '--output', path.join(staging, 'track.%(ext)s')
        ];
        if (report) args.push(
            '--progress', '--newline', '--progress-delta', '1', '--color', 'never',
            '--progress-template', 'download:NEHLI_DOWNLOAD:%(progress._percent_str)s',
            '--progress-template', 'postprocess:NEHLI_CONVERT:%(progress.status)s'
        );
        if (process.env.FFMPEG_PATH) args.push('--ffmpeg-location', process.env.FFMPEG_PATH);
        args.push('--', 'https://www.youtube.com/watch?v=' + id);
        let stdout, stderr;
        try {
            const processResult = probe(process.env.YT_DLP_PATH || 'yt-dlp', args, {
                windowsHide: true, timeout: youtubeTimeout, maxBuffer: 256 * 1024, signal: controller.signal
            });
            if (report) {
                watchYouTubeProgress(processResult.child?.stdout, progress);
                watchYouTubeProgress(processResult.child?.stderr, progress);
            }
            ({ stdout, stderr } = await processResult);
        } catch (err) {
            throw error(...youtubeImportFailure(err));
        }
        controller.signal.throwIfAborted();
        progress.phase = 'saving';
        delete progress.percent;
        const temporary = path.join(staging, 'track.mp3');
        const output = await fs.lstat(temporary).catch(err => {
            if (err.code === 'ENOENT') throw error(...youtubeImportFailure({ stdout, stderr }));
            throw err;
        });
        if (!output.isFile() || !output.size) throw error(422, 'La descarga no produjo un archivo de audio.');
        if (output.size > maxBytes) throw tooLarge();
        const directory = await folderInside(root, destination, !!newFolder || defaultFolder);
        const duplicate = await checkYouTubeDuplicate(directory, id, reuse);
        if (duplicate) return { name: duplicate, folder: destination, existing: true };
        const title = stdout.split(/\r?\n/).reverse().find(line => line.trim().startsWith('"')) || '';
        const name = youtubeFilename(title, id);
        await publishAudio(temporary, directory, name);
        return { name, folder: destination };
    } finally {
        if (staging) await fs.rm(staging, { recursive: true, force: true }).catch(() => {});
    }
}

router.post('/youtube', session, admin, async (req, res, next) => {
    const id = youtubeVideoId(req.body?.url);
    if (!id) return res.status(400).json({ error: 'Introduce un enlace HTTPS a un vídeo de YouTube.' });
    const folder = req.body.folder ?? 'Importaciones';
    const newFolder = req.body.newFolder ?? '';
    if (!validRelative(folder) || (newFolder !== '' && !validFolderName(newFolder))) {
        return res.status(400).json({ error: 'El nombre de la carpeta de destino no es válido.' });
    }
    const progressId = req.body.progressId;
    if (progressId !== undefined && (typeof progressId !== 'string' || !/^[a-f0-9]{32}$/.test(progressId))) {
        return res.status(400).json({ error: 'Identificador de progreso no válido.' });
    }
    const progressKey = progressId && req.user.id + ':' + progressId;
    if (progressKey && youtubeProgress.has(progressKey)) return res.sendStatus(409);
    if (editing || active >= 2) return res.status(503).json({ error: 'Hay otras operaciones de música en curso.' });
    active++;
    const progress = { phase: 'preparing' };
    if (progressKey) youtubeProgress.set(progressKey, progress);
    const controller = new AbortController();
    const cancel = () => controller.abort();
    res.once('close', cancel);
    try {
        const result = await importYouTubeTrack(id, folder, newFolder, progress, controller, !!progressKey);
        res.status(201).json(result);
    } catch (err) {
        if (res.destroyed) return;
        if (err.code === 'EEXIST') return res.status(409).json({ error: 'Este vídeo ya está en la carpeta de destino.' });
        if (err.status) return res.status(err.status).json({ error: err.message });
        next(err);
    } finally {
        res.off('close', cancel);
        if (progressKey) youtubeProgress.delete(progressKey);
        active--;
    }
});

const youtubeJobs = new Map();
const jobsFile = path.resolve(process.env.YOUTUBE_QUEUE_FILE || path.join(os.homedir(), '.local', 'share', 'nehli', 'youtube-jobs.json'));
let jobsWrite = Promise.resolve();
let queueRunning = false;

const jobsReady = fs.readFile(jobsFile, 'utf8').then(contents => {
    for (const job of JSON.parse(contents)) {
        if (job.cancelRequested) job.state = 'cancelled';
        else if (job.state === 'running') job.state = 'queued';
        youtubeJobs.set(job.id, job);
    }
}, err => { if (err.code !== 'ENOENT') throw err; });

function persistYouTubeJobs() {
    const snapshot = JSON.stringify([...youtubeJobs.values()].map(({ controller, progress, ...job }) => job));
    const write = jobsWrite.catch(() => {}).then(async () => {
        const temporary = jobsFile + '.tmp';
        await fs.mkdir(path.dirname(jobsFile), { recursive: true, mode: 0o700 });
        await fs.writeFile(temporary, snapshot, { mode: 0o600 });
        await fs.rename(temporary, jobsFile);
    });
    jobsWrite = write;
    return write;
}

async function saveImportedPlaylist(job) {
    if (!job.playlistName) return;
    const tracks = job.order.flatMap(id => job.entries[id] ? [job.entries[id]] : []);
    if (!tracks.length) return;
    if (tracks.length > 1000) {
        job.playlistMessage = 'La lista supera las 1000 pistas que admite Mis listas.';
        return;
    }
    const where = { accountId: job.owner, id: job.playlistId || job.id, kind: 'playlist' };
    await Collections.sequelize.transaction(async transaction => {
        const existing = await Collections.findOne({ where, transaction, lock: transaction.LOCK.UPDATE });
        if (!existing) {
            if (job.playlistTracks) {
                job.playlistMessage = 'La lista se eliminó desde Mis listas.';
                return;
            }
            await Collections.create({ ...where, name: job.playlistName, tracks }, { transaction });
        } else {
            const current = typeof existing.tracks === 'string' ? JSON.parse(existing.tracks) : existing.tracks;
            if (JSON.stringify(current) !== JSON.stringify(tracks)) {
                if (JSON.stringify(current) !== JSON.stringify(job.playlistTracks)) {
                    job.playlistMessage = 'La lista se editó desde Mis listas y se conservaron sus cambios.';
                    return;
                }
                await existing.update({ tracks }, { transaction });
            }
        }
        job.playlistTracks = tracks;
    });
}

async function drainYouTubeQueue() {
    if (queueRunning) return;
    queueRunning = true;
    try {
        for (;;) {
            const job = [...youtubeJobs.values()].find(item => item.state === 'queued');
            if (!job) break;
            if (editing || active) {
                await new Promise(resolve => setTimeout(resolve, 500));
                continue;
            }
            active++;
            job.state = 'running';
            const controller = new AbortController();
            job.controller = controller;
            try {
                if (!job.ids) {
                    const order = job.list ? await listYouTubeVideos(job.list, controller, !!job.playlistName) : [job.video];
                    job.order = order;
                    job.ids = [...new Set(order)];
                }
                job.order ??= job.ids;
                await persistYouTubeJobs();
                if (job.playlistName) await music.refresh();
                while (job.cursor < job.ids.length) {
                    if (controller.signal.aborted) break;
                    const id = job.ids[job.cursor];
                    job.progress = { phase: 'preparing' };
                    try {
                        const existingId = job.playlistName && await music.findYouTubeTrack(id);
                        if (existingId) {
                            job.entries[id] = existingId;
                            job.skipped++;
                        } else {
                            const result = await importYouTubeTrack(id, job.folder, job.newFolder, job.progress, controller, true, true);
                            if (job.playlistName) job.entries[id] = music.trackIdFor(result.folder, result.name);
                            if (result.existing) job.skipped++;
                            else job.imported++;
                        }
                    } catch (err) {
                        if (controller.signal.aborted) break;
                        if ((err.status === 409 && err.message === 'Este vídeo ya está en la carpeta de destino.') || err.code === 'EEXIST') job.skipped++;
                        else job.failures.push({ id, message: err.status ? err.message : err.code === 'ENOSPC'
                            ? 'No hay espacio libre para guardar la pista.' : 'No se pudo guardar la pista.' });
                    }
                    job.cursor++;
                    await persistYouTubeJobs();
                }
                if (!controller.signal.aborted) {
                    try { await saveImportedPlaylist(job); }
                    catch { job.playlistMessage = 'No se pudo guardar la lista en Mis listas.'; }
                }
                job.state = controller.signal.aborted ? 'cancelled' : 'finished';
            } catch (err) {
                job.state = controller.signal.aborted ? 'cancelled' : 'finished';
                if (!controller.signal.aborted) job.message = err.status ? err.message : 'No se pudo leer la lista.';
            } finally {
                if (job.state === 'finished') {
                    const failed = Boolean(job.message || job.playlistMessage || job.failures.length);
                    record('nehli', failed ? 'error' : 'info', failed ? 'La importación de YouTube terminó con errores.' : 'Importación de YouTube completada.',
                        failed ? { count: job.failures.length } : {});
                }
                job.controller = undefined;
                job.progress = undefined;
                active--;
                await persistYouTubeJobs();
            }
        }
    } finally { queueRunning = false; }
}

function startYouTubeQueue() {
    void drainYouTubeQueue().catch(err => console.error('No se pudo persistir la cola de YouTube:', err.code || err.name));
}

void jobsReady.then(startYouTubeQueue).catch(err => console.error('No se pudo cargar la cola de YouTube:', err.code || err.name));

async function enqueueYouTubeJob(owner, fields) {
    let oldest;
    if (youtubeJobs.size >= 40) {
        oldest = [...youtubeJobs.values()].find(job => ['finished', 'cancelled'].includes(job.state));
        if (!oldest) return;
        youtubeJobs.delete(oldest.id);
    }
    const job = { id: randomUUID(), owner, entries: {}, ...fields, state: 'queued', imported: 0, skipped: 0, failures: [], cursor: 0 };
    youtubeJobs.set(job.id, job);
    try { await persistYouTubeJobs(); }
    catch (err) {
        youtubeJobs.delete(job.id);
        if (oldest) youtubeJobs.set(oldest.id, oldest);
        throw err;
    }
    startYouTubeQueue();
    return job;
}

router.use('/youtube/jobs', session, admin, async (req, res, next) => {
    try { await jobsReady; next(); }
    catch { res.status(503).json({ error: 'No se pudo leer la cola guardada.' }); }
});

router.get('/youtube/jobs', (req, res) => {
    const jobs = [...youtubeJobs.values()].filter(job => job.owner === req.user.id).reverse().map(job => ({
        id: job.id, url: job.url, destination: [job.folder, job.newFolder].filter(Boolean).join('/'),
        state: job.state, total: job.ids?.length, imported: job.imported, skipped: job.skipped,
        failures: job.failures, progress: job.progress, message: job.message,
        playlistName: job.playlistTracks ? job.playlistName : undefined, playlistMessage: job.playlistMessage
    }));
    res.set('Cache-Control', 'private, no-store').json(jobs);
});

router.post('/youtube/jobs', async (req, res, next) => {
    const { url, playlist, folder = 'Importaciones', newFolder = '', playlistName } = req.body || {};
    const list = playlist === true ? youtubePlaylistId(url) : undefined;
    const video = playlist === true ? undefined : youtubeVideoId(url);
    if ((!list && !video) || !validRelative(folder) || (newFolder && !validFolderName(newFolder)) || typeof newFolder !== 'string') {
        return res.status(400).json({ error: 'Comprueba el enlace de YouTube y la carpeta de destino.' });
    }
    if (playlistName !== undefined && (!list || typeof playlistName !== 'string' || !playlistName.trim() || playlistName.trim().length > 100)) {
        return res.status(400).json({ error: 'El nombre de la lista debe tener entre 1 y 100 caracteres.' });
    }
    try {
        const job = await enqueueYouTubeJob(req.user.id, { url, list, video, folder, newFolder, playlistName: playlistName?.trim() });
        if (!job) return res.status(503).json({ error: 'La cola de importación está llena.' });
        res.status(202).json({ id: job.id });
    } catch (err) { next(err); }
});

router.post('/youtube/jobs/:id/:action', async (req, res, next) => {
    const job = youtubeJobs.get(req.params.id);
    if (!job || job.owner !== req.user.id) return res.sendStatus(404);
    try {
        if (req.params.action === 'cancel') {
            if (!['queued', 'running'].includes(job.state)) return res.sendStatus(409);
            job.cancelRequested = true;
            if (job.state === 'queued') job.state = 'cancelled';
            else job.controller.abort();
            await persistYouTubeJobs();
            return res.sendStatus(204);
        }
        if (req.params.action !== 'retry' || !['finished', 'cancelled'].includes(job.state) || (!job.failures.length && !job.message)) {
            return res.sendStatus(409);
        }
        const existing = [...youtubeJobs.values()].find(item => item.retryOf === job.id && ['queued', 'running'].includes(item.state));
        if (existing) return res.status(202).json({ id: existing.id });
        const ids = job.failures.length ? job.failures.map(item => item.id) : undefined;
        const retry = await enqueueYouTubeJob(job.owner, {
            url: job.url, list: job.list, video: job.video, folder: job.folder, newFolder: job.newFolder, ids, retryOf: job.id,
            playlistName: job.playlistName, playlistId: job.playlistId || job.id, playlistTracks: job.playlistTracks,
            order: job.order, entries: { ...job.entries }
        });
        if (!retry) return res.status(503).json({ error: 'La cola de importación está llena.' });
        res.status(202).json({ id: retry.id });
    } catch (err) { next(err); }
});

const serverHealth = require('../utils/serverHealth');
const videoEncoder = require('../utils/videoEncoder');
const { record } = require('../utils/activityLog');
router.get('/health', session, admin, async (req, res, next) => {
    try {
        const [storage, hardware, encoder] = await Promise.all([
            serverHealth.storage(), serverHealth.hardware(),
            videoEncoder.selectVideoEncoder().catch(() => ({ name: 'libx264', hardware: false }))
        ]);
        const recent = [...youtubeJobs.values()].reverse().filter(job => job.message || job.failures.length || job.playlistMessage)
            .slice(0, 8).map(job => ({
                job: job.id, url: job.url, failures: job.failures.length,
                message: job.message || job.playlistMessage || job.failures.at(-1)?.message
            }));
        res.set('Cache-Control', 'private, no-store').json({
            ...storage, hardware, videoEncoder: encoder,
            videoConversions: serverHealth.videoConversions(), musicConversions: music.conversionCount(),
            youtubeConversions: [...youtubeJobs.values()].filter(job => job.progress?.phase === 'converting').length +
                [...youtubeProgress.values()].filter(progress => progress.phase === 'converting').length,
            recent
        });
    } catch (err) { next(err); }
});

router.post('/', session, admin, async (req, res, next) => {
    const name = req.query.name;
    if (typeof name !== 'string' || !name || name.startsWith('.') ||
        Buffer.byteLength(name) > 240 || /[<>:"/\\|?*\x00-\x1f]/.test(name) || !music.isAudioFilename(name)) {
        return res.status(400).json({ error: 'El nombre o el formato del archivo no es válido.' });
    }
    if (!req.is('application/octet-stream')) return res.sendStatus(415);
    if (Number(req.get('Content-Length')) > maxBytes) return res.status(413).json({ error: tooLarge().message });
    if (editing || active >= 2) return res.status(503).json({ error: 'Hay otras operaciones de música en curso.' });
    active++;
    let temporary;
    const timeout = setTimeout(() => req.destroy(), 10 * 60_000).unref();
    try {
        const directory = await importDirectory();
        temporary = path.join(directory, '.' + randomUUID() + '.part');
        let bytes = 0;
        const limit = new Transform({
            transform(chunk, encoding, callback) {
                bytes += chunk.length;
                if (bytes > maxBytes) callback(tooLarge());
                else callback(null, chunk);
            }
        });
        await pipeline(req, limit, createWriteStream(temporary, { flags: 'wx' }));
        if (!bytes) throw error(422, 'El archivo está vacío.');
        await publishAudio(temporary, directory, name);
        res.status(201).json({ name });
    } catch (err) {
        if (res.destroyed) return;
        if (err.code === 'EEXIST') return res.status(409).json({ error: 'Ya existe un archivo con ese nombre en Importaciones.' });
        if (err.status) return res.status(err.status).json({ error: err.message });
        next(err);
    } finally {
        clearTimeout(timeout);
        active--;
        if (temporary) await fs.unlink(temporary).catch(() => {});
    }
});

module.exports = router;
