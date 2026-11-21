const express = require('express');
const fs = require('node:fs/promises');
const { createWriteStream, constants } = require('node:fs');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const session = require('../middleware/session');
const admin = require('../middleware/rol')(['admin']);
const music = require('../controllers/musica');
const Collections = require('../models/musicCollection');

const router = express.Router();
const maxBytes = 100 * 1024 * 1024;
const youtubeTimeout = 15 * 60_000;
const probe = promisify(execFile);
const demuxers = { mp3: 'mp3', flac: 'flac', wav: 'wav', m4a: 'mov', ogg: 'ogg', opus: 'ogg',
    aac: 'aac', aiff: 'aiff', aif: 'aiff', wma: 'asf' };
let active = 0;
let editing = false;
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

async function checkYouTubeDuplicate(directory, id) {
    const files = await fs.readdir(directory);
    if (files.some(file => file === 'YouTube-' + id + '.mp3' || file.endsWith(' [' + id + '].mp3'))) {
        throw error(409, 'Este vídeo ya está en la carpeta de destino.');
    }
}

router.post('/youtube/playlist', session, admin, async (req, res, next) => {
    let list;
    try {
        const value = req.body?.url;
        if (typeof value !== 'string' || value.length > 2048) throw new Error();
        const url = new URL(value);
        if (url.protocol !== 'https:' || url.port || url.username || url.password ||
            !['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'].includes(url.hostname)) {
            throw new Error();
        }
        list = url.searchParams.get('list');
        if (!/^[A-Za-z0-9_-]{2,100}$/.test(list || '')) throw new Error();
    } catch {
        return res.status(400).json({ error: 'Introduce un enlace HTTPS a una lista de reproducción de YouTube.' });
    }
    if (editing || active >= 2) return res.status(503).json({ error: 'Hay otras operaciones de música en curso.' });
    active++;
    const controller = new AbortController();
    const cancel = () => controller.abort();
    res.once('close', cancel);
    try {
        const { stdout } = await probe(process.env.YT_DLP_PATH || 'yt-dlp', [
            '--ignore-config', '--yes-playlist', '--flat-playlist', '--skip-download',
            '--socket-timeout', '20', '--retries', '3', '--print', '%(id)s',
            '--', 'https://www.youtube.com/playlist?list=' + list
        ], { windowsHide: true, timeout: 120_000, maxBuffer: 2 * 1024 * 1024, signal: controller.signal });
        const ids = [...new Set(stdout.split(/\r?\n/).filter(id => /^[A-Za-z0-9_-]{11}$/.test(id)))];
        if (!ids.length) return res.status(422).json({ error: 'La lista no contiene vídeos disponibles.' });
        res.set('Cache-Control', 'private, no-store').json({ ids });
    } catch (err) {
        if (res.destroyed) return;
        if (err.code === 'ENOENT') return res.status(503).json({ error: 'yt-dlp no está instalado en el servidor.' });
        if (err.killed) return res.status(504).json({ error: 'YouTube tardó demasiado en devolver la lista.' });
        if (typeof err.code === 'number') return res.status(422).json({ error: 'No se pudo leer la lista de YouTube. Comprueba que el enlace sea accesible.' });
        next(err);
    } finally {
        res.off('close', cancel);
        active--;
    }
});

router.post('/youtube', session, admin, async (req, res, next) => {
    const id = youtubeVideoId(req.body?.url);
    if (!id) return res.status(400).json({ error: 'Introduce un enlace HTTPS a un vídeo de YouTube.' });
    const folder = req.body.folder ?? 'Importaciones';
    const newFolder = req.body.newFolder ?? '';
    if (!validRelative(folder) || (newFolder !== '' && !validFolderName(newFolder))) {
        return res.status(400).json({ error: 'El nombre de la carpeta de destino no es válido.' });
    }
    const destination = [folder, newFolder].filter(Boolean).join('/');
    if (editing || active >= 2) return res.status(503).json({ error: 'Hay otras operaciones de música en curso.' });
    active++;
    let staging;
    const controller = new AbortController();
    const cancel = () => controller.abort();
    res.once('close', cancel);
    try {
        const root = await musicRoot();
        const defaultFolder = folder === 'Importaciones';
        const parent = await folderInside(root, folder, defaultFolder);
        if (!newFolder) await checkYouTubeDuplicate(parent, id);
        staging = await fs.mkdtemp(path.join(root, '.youtube-'));
        const args = [
            '--ignore-config', '--no-playlist', '--no-progress', '--socket-timeout', '20', '--retries', '3',
            '--max-filesize', String(maxBytes),
            '--match-filter', '!is_live & duration <= 3600', '-f', 'bestaudio[protocol=https]',
            '--extract-audio', '--audio-format', 'mp3', '--embed-thumbnail',
            '--embed-metadata', '--no-embed-chapters', '--no-embed-info-json',
            '--print', 'after_move:%(title)j',
            '--output', path.join(staging, 'track.%(ext)s')
        ];
        if (process.env.FFMPEG_PATH) args.push('--ffmpeg-location', process.env.FFMPEG_PATH);
        args.push('--', 'https://www.youtube.com/watch?v=' + id);
        let stdout;
        try {
            ({ stdout } = await probe(process.env.YT_DLP_PATH || 'yt-dlp', args, {
                windowsHide: true, timeout: youtubeTimeout, maxBuffer: 64 * 1024, signal: controller.signal
            }));
        } catch (err) {
            if (err.code === 'ENOENT') throw error(503, 'yt-dlp no está instalado en el servidor.');
            if (err.killed) throw error(504, 'La descarga y conversión superaron el límite de 15 minutos.');
            throw error(422, 'No se pudo descargar el audio de YouTube. Comprueba el enlace y la configuración de yt-dlp y FFmpeg.');
        }
        if (controller.signal.aborted) return;
        const temporary = path.join(staging, 'track.mp3');
        const output = await fs.lstat(temporary).catch(err => {
            if (err.code === 'ENOENT') throw error(422, 'La descarga no produjo audio. Se admiten vídeos de hasta una hora y archivos de hasta 100 MiB.');
            throw err;
        });
        if (!output.isFile() || !output.size) throw error(422, 'La descarga no produjo un archivo de audio.');
        if (output.size > maxBytes) throw tooLarge();
        const directory = await folderInside(root, destination, !!newFolder || defaultFolder);
        await checkYouTubeDuplicate(directory, id);
        const name = youtubeFilename(stdout, id);
        await publishAudio(temporary, directory, name);
        res.status(201).json({ name, folder: destination });
    } catch (err) {
        if (res.destroyed) return;
        if (err.code === 'EEXIST') return res.status(409).json({ error: 'Este vídeo ya está en la carpeta de destino.' });
        if (err.status) return res.status(err.status).json({ error: err.message });
        next(err);
    } finally {
        res.off('close', cancel);
        active--;
        if (staging) await fs.rm(staging, { recursive: true, force: true }).catch(() => {});
    }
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
