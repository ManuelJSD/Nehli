const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const { playbackBusy } = require('./metadataCache');

const defaultDirectory = path.resolve(process.env.VIDEO_PREPARATION_FOLDER || path.join(os.homedir(), '.local', 'share', 'nehli', 'prepared-video'));
const minimumFreeBytes = 5 * 1024 ** 3;
const settingsFile = path.resolve(process.env.VIDEO_PREPARATION_SETTINGS_FILE ||
    path.join(os.homedir(), '.config', 'nehli', 'video-preparation.json'));
let directory = defaultDirectory;
let previousDirectories = [];
try {
    const saved = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
    if (typeof saved?.directory === 'string' && path.isAbsolute(saved.directory) && Array.isArray(saved.previousDirectories) &&
        saved.previousDirectories.every(value => typeof value === 'string' && path.isAbsolute(value))) {
        directory = saved.directory;
        previousDirectories = saved.previousDirectories;
    }
} catch (error) {
    if (error.code !== 'ENOENT') console.error('Preparación de vídeo: no se pudo leer la ubicación configurada.');
}

function mountFor(location) {
    return process.platform === 'linux' ? /^\/(?:media|mnt)\/[^/]+(?=\/|$)/.exec(location)?.[0] : undefined;
}

function confirmMounted(location) {
    const mount = mountFor(location);
    if (mount && fs.statSync(mount).dev === fs.statSync(path.dirname(mount)).dev) {
        throw new Error('El disco de las copias no está montado.');
    }
}

function managedDirectories() { return [directory, ...previousDirectories]; }
let freeBytes = null;
let storageCheckedAt = 0;
let storageRequest;
let storageBlockedJob;
let usageRequest;
let usageExpires = 0;
const leases = new Map();
let active;
let inspect;
let jobs = [];
try {
    jobs = JSON.parse(fs.readFileSync(path.join(directory, 'queue.json'), 'utf8')).map(job =>
        ['running', 'paused'].includes(job.state) ? { ...job, state: 'queued', progress: 0 } : job);
} catch (error) {
    if (error.code !== 'ENOENT') console.error('Preparación de vídeo: no se pudo leer la cola.');
}

function writeJson(filename, data) {
    fs.mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
    const temporary = filename + '.' + randomUUID();
    try {
        fs.writeFileSync(temporary, JSON.stringify(data), { mode: 0o600, flag: 'wx' });
        fs.renameSync(temporary, filename);
    } finally {
        if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
    }
}

function persist(target = directory) {
    confirmMounted(target);
    writeJson(path.join(target, 'queue.json'), jobs);
}

function storageLocation() { return { directory, previousDirectories: [...previousDirectories] }; }

function changeLocation(value) {
    const error = (status, message) => Object.assign(new Error(message), { status });
    if (typeof value !== 'string' || value.length > 1024 || value.includes('\0') || !path.isAbsolute(value.trim())) {
        throw error(400, 'Indica una ruta absoluta del servidor.');
    }
    const target = path.resolve(value.trim());
    if (target === directory) return storageLocation();
    if (active || blocked()) throw error(409, 'Espera a que termine la reproducción o preparación.');
    const known = managedDirectories();
    if (target === path.parse(target).root ||
        known.some(folder => folder !== target && (target.startsWith(folder + path.sep) || folder.startsWith(target + path.sep)))) {
        throw error(400, 'Usa una carpeta dedicada, separada de las ubicaciones de copias anteriores.');
    }
    try {
        confirmMounted(target);
        if (fs.realpathSync(path.dirname(target)) !== path.dirname(target)) throw error(409, 'El directorio padre debe ser una carpeta real.');
        if (!fs.existsSync(target)) fs.mkdirSync(target, { mode: 0o700 });
        if (fs.realpathSync(target) !== target || (!known.includes(target) && fs.readdirSync(target).length)) {
            throw error(409, 'Usa una carpeta vacía que no sea un enlace simbólico.');
        }
    } catch (failure) {
        if (failure.status) throw failure;
        throw error(409, 'No se puede utilizar la ruta. Comprueba el montaje y los permisos de escritura.');
    }
    const retained = known.filter(folder => folder !== target);
    if (retained.length > 24) throw error(409, 'Hay demasiadas ubicaciones anteriores configuradas.');
    let wroteJournal = false;
    try {
        persist(target);
        wroteJournal = true;
        writeJson(settingsFile, { directory: target, previousDirectories: retained });
    } catch {
        if (wroteJournal && !known.includes(target)) {
            try { fs.unlinkSync(path.join(target, 'queue.json')); } catch {}
        }
        throw error(409, 'No se pudo guardar la nueva ubicación. La carpeta actual sigue activa.');
    }
    directory = target;
    previousDirectories = retained;
    freeBytes = null;
    storageCheckedAt = 0;
    storageBlockedJob = undefined;
    usageExpires = 0;
    return storageLocation();
}

async function availableSpace(target) {
    const mountPath = mountFor(target);
    if (mountPath) {
        const [mount, parent] = await Promise.all([mountPath, path.dirname(mountPath)].map(entry => fs.promises.stat(entry)));
        if (mount.dev === parent.dev) return null;
    }
    let location = target;
    while (true) {
        try {
            const { bavail, bsize } = await fs.promises.statfs(location);
            return bavail * bsize;
        } catch (error) {
            if (error.code !== 'ENOENT' || location === mountPath || location === path.dirname(location)) throw error;
            location = path.dirname(location);
        }
    }
}

function refreshStorage(force = false) {
    if (storageRequest) return storageRequest;
    if (!force && Date.now() - storageCheckedAt < 2000) return Promise.resolve(freeBytes);
    const target = directory;
    storageRequest = availableSpace(target).catch(() => null).then(bytes => {
        if (target !== directory) return null;
        freeBytes = bytes;
        storageCheckedAt = Date.now();
        return bytes;
    }).finally(() => { storageRequest = undefined; });
    return storageRequest;
}

function preparedUsage() {
    if (usageRequest && Date.now() < usageExpires) return usageRequest;
    usageExpires = Date.now() + 30_000;
    usageRequest = (async () => {
        let bytes = 0;
        let count = 0;
        for (const folder of managedDirectories()) {
            const entries = await fs.promises.readdir(folder, { withFileTypes: true }).catch(error => {
                if (error.code === 'ENOENT') return [];
                throw error;
            });
            for (const entry of entries) {
                if (!entry.isFile() || !/^[a-f0-9]{64}\.mp4$/.test(entry.name)) continue;
                const stat = await fs.promises.lstat(path.join(folder, entry.name)).catch(error => {
                    if (error.code !== 'ENOENT') throw error;
                });
                if (stat?.isFile()) {
                    bytes += stat.size;
                    count++;
                }
            }
        }
        return { bytes, count };
    })().catch(error => error.code === 'ENOENT' ? { bytes: 0, count: 0 } : null);
    return usageRequest;
}

function blocked() {
    const now = Date.now();
    for (const [key, lease] of leases) if (now >= lease.expires) leases.delete(key);
    return [...leases.values()].some(lease => lease.playing) || playbackBusy();
}

function playback(account, id, playing, sequence) {
    const key = account + ':' + id;
    if (sequence <= (leases.get(key)?.sequence ?? 0)) return;
    leases.set(key, { playing, sequence, expires: Date.now() + 18000 });
    sync();
}

function output(file) {
    const key = createHash('sha256').update(JSON.stringify([file.filename, file.version, 1])).digest('hex');
    return path.join(directory, key + '.mp4');
}

async function locateCopy(name) {
    for (const folder of managedDirectories()) {
        const filename = path.join(folder, name);
        const stat = await fs.promises.lstat(filename).catch(() => undefined);
        if (stat?.isFile() && stat.size > 0) return { filename, version: stat.mtimeMs + ':' + stat.size, size: stat.size };
    }
}

function prepared(file) {
    return locateCopy(path.basename(output(file)));
}

function pending(job) {
    return ['queued', 'running', 'paused'].includes(job.state);
}

function enqueue(entries) {
    const paths = new Set(jobs.filter(pending).map(job => job.path));
    const fresh = entries.filter(entry => !paths.has(entry.path));
    if (!fresh.length) return 0;
    const previous = jobs;
    const replaced = new Set(fresh.map(entry => entry.path));
    jobs = jobs.filter(job => !replaced.has(job.path)).concat(fresh.map(entry => ({
        ...entry, id: randomUUID(), state: 'queued', progress: 0
    })));
    try { persist(); }
    catch (error) { jobs = previous; throw error; }
    return fresh.length;
}

async function enqueueVideos(entries, resolveFile) {
    const ready = new Set(jobs.filter(item => item.state === 'ready' && item.copy !== false).map(item => item.path));
    const protectedFiles = new Map(await Promise.all(entries.filter(entry => ready.has(entry.path)).map(async entry => {
        try { return [entry.path, (await resolveFile(entry.path)).filename]; }
        catch (error) {
            if (error.status !== 404) throw error;
            return [entry.path, undefined];
        }
    })));
    return enqueue(entries.filter(entry => {
        const original = protectedFiles.get(entry.path);
        return !original || !fs.existsSync(backupName(original));
    }));
}

function retry(id) {
    const failed = jobs.filter(job => job.state === 'failed' && (id === undefined || job.id === id));
    return enqueue(failed.map(({ path, category, title, name }) => ({ path, category, title, name })));
}

function cancel(id) {
    const task = active;
    const affected = jobs.filter(job => pending(job) && (id === undefined || job.id === id)
        && !(job === task?.job && task.published));
    if (!affected.length) return 0;
    const previous = jobs;
    const selected = new Set(affected);
    jobs = jobs.map(job => selected.has(job) ? { ...job, state: 'cancelled' } : job);
    try { persist(); }
    catch (error) { jobs = previous; throw error; }
    if (selected.has(task?.job)) {
        task.cancelled = true;
        task.child?.kill('SIGKILL');
    }
    return affected.length;
}

async function state() {
    const space = await refreshStorage();
    const usage = space === null ? null : await preparedUsage();
    const next = jobs.find(job => job.state === 'queued');
    const requiredBytes = (next && storageBlockedJob?.id === next.id)
        ? storageBlockedJob.requiredBytes : minimumFreeBytes;
    const storagePause = space === null ? 'unavailable' : space < requiredBytes ? 'low' : null;
    return { pausedForPlayback: blocked(), storage: {
        freeBytes: space, requiredBytes, pause: storagePause, preparedBytes: usage?.bytes ?? null, preparedCount: usage?.count ?? null
    }, jobs: jobs.map(({ path: _path, copy, ...job }) => ({
        ...job, canRemoveCopy: job.state === 'ready' && copy !== false
    })) };
}

function clearHistory() {
    const previous = jobs;
    jobs = jobs.filter(job => pending(job) || (job.state === 'ready' && job.copy !== false));
    if (jobs.length === previous.length) return 0;
    try { persist(); }
    catch (error) { jobs = previous; throw error; }
    return previous.length - jobs.length;
}

async function copyFilename(job, resolveFile) {
    if (typeof job.copy === 'string' && /^[a-f0-9]{64}\.mp4$/.test(job.copy)) return (await locateCopy(job.copy))?.filename;
    try { return (await prepared(await resolveFile(job.path)))?.filename; }
    catch (error) {
        if (error.status !== 404) throw error;
        return undefined;
    }
}

async function copies(resolveFile) {
    const entries = jobs.filter(job => job.state === 'ready' && job.copy !== false);
    const results = [];
    for (let offset = 0; offset < entries.length; offset += 12) {
        const batch = await Promise.all(entries.slice(offset, offset + 12).map(async job => {
            const filename = await copyFilename(job, resolveFile);
            if (!filename) return undefined;
            const stat = await fs.promises.stat(filename).catch(error => {
                if (error.code !== 'ENOENT') throw error;
            });
            if (!stat?.isFile() || !stat.size) return undefined;
            const { id, category, title, name } = job;
            return { id, category, title, name, size: stat.size };
        }));
        results.push(...batch.filter(Boolean));
    }
    return results;
}

const backupName = filename => filename + '.nehli-original';
const sameInode = (a, b) => a.dev === b.dev && a.ino === b.ino;

function trackSignature(stream) {
    const tags = Object.fromEntries(Object.entries(stream.tags || {}).map(([key, value]) => [key.toLowerCase(), value]));
    const flags = Object.keys(stream.disposition || {}).filter(key => stream.disposition[key] === 1).sort();
    return [stream.codec_name, (tags.language || 'und').toLowerCase(), tags.title || '',
        stream.codec_type === 'audio' ? [stream.channels, stream.channel_layout || '', stream.sample_rate || ''] : null, flags];
}

function matchingTracks(original, copy) {
    const signatures = tracks => tracks.map(trackSignature).map(value => JSON.stringify(value));
    return JSON.stringify(signatures(original)) === JSON.stringify(signatures(copy));
}

async function replacement(id, resolveFile, probe, action = 'check') {
    const job = jobs.find(item => item.id === id && item.state === 'ready' && item.copy !== false);
    if (!job) return { state: 'unavailable', reason: 'No hay una copia preparada disponible.' };
    let file;
    try { file = await resolveFile(job.path); }
    catch (error) {
        if (error.status !== 404) throw error;
        return { state: 'unavailable', reason: 'No se encontró el vídeo original.' };
    }
    const filename = await copyFilename(job, resolveFile);
    const backup = backupName(file.filename);
    const statIfPresent = name => {
        try { return fs.lstatSync(name); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
    };
    const source = statIfPresent(file.filename);
    const candidate = filename && statIfPresent(filename);
    const saved = statIfPresent(backup);
    if (!source?.isFile() || !candidate?.isFile() || !candidate.size) {
        return { state: 'unavailable', reason: 'Falta el vídeo o su copia preparada.' };
    }

    if (saved && !sameInode(source, saved)) {
        if (!saved.isFile() || !sameInode(source, candidate)) {
            return { state: 'blocked', reason: 'El vídeo cambió desde el reemplazo. Se conserva el original de respaldo.' };
        }
        if (action !== 'restore') return { state: 'replaced' };
        if (blocked() || active?.job.path === job.path) return { state: 'busy', reason: 'Espera a que termine la reproducción o preparación.' };
        if (!jobs.includes(job)) return { state: 'unavailable', reason: 'La copia ya no está disponible.' };
        fs.renameSync(backup, file.filename);
        return { state: 'restored' };
    }
    if (action === 'restore') return { state: 'unavailable', reason: 'El original sigue en su ubicación.' };
    if (!['.mp4', '.m4v'].includes(path.extname(file.filename).toLowerCase())) {
        return { state: 'blocked', reason: 'Solo se pueden reemplazar originales MP4 o M4V en esta versión.' };
    }
    if (source.dev !== candidate.dev || path.basename(filename) !== path.basename(output(file)) || sameInode(source, candidate)) {
        return { state: 'blocked', reason: 'La copia debe corresponder al original actual y estar en el mismo volumen.' };
    }

    const [original, copy] = await Promise.all([probe(file),
        probe({ filename, version: candidate.mtimeMs + ':' + candidate.size })]);
    if (!original.container?.split(',').includes('mp4') || !copy.container?.split(',').includes('mp4') ||
        !original.duration || !copy.duration || Math.abs(original.duration - copy.duration) > 2 ||
        original.streams.length !== copy.streams.length || JSON.stringify(original.chapters) !== JSON.stringify(copy.chapters) ||
        !matchingTracks(original.audioStreams, copy.audioStreams) || !matchingTracks(original.subtitleStreams, copy.subtitleStreams)) {
        return { state: 'blocked', reason: 'La copia no conserva las pistas, los capítulos o la duración del original.' };
    }
    const counts = { audio: original.audioStreams.length, subtitles: original.subtitleStreams.length };
    if (action === 'check') return { state: 'eligible', ...counts };
    if (blocked() || active?.job.path === job.path) return { state: 'busy', reason: 'Espera a que termine la reproducción o preparación.' };

    // Complete the swap without an interval in which the video is missing from the catalog.
    const current = statIfPresent(file.filename);
    const currentCandidate = statIfPresent(filename);
    const existingBackup = statIfPresent(backup);
    const unchanged = (before, after) => after?.isFile() && sameInode(before, after) &&
        before.mtimeMs === after.mtimeMs && before.size === after.size;
    if (!jobs.includes(job) || !unchanged(source, current) || !unchanged(candidate, currentCandidate) ||
        (existingBackup && (!existingBackup.isFile() || !sameInode(existingBackup, source)))) {
        return { state: 'blocked', reason: 'El original o la copia cambió. Vuelve a verificarla.' };
    }
    if (!job.copy) {
        job.copy = path.basename(filename);
        try { persist(); }
        catch (error) { delete job.copy; throw error; }
    }
    const temporary = file.filename + '.' + randomUUID() + '.nehli-new';
    let createdBackup = false;
    try {
        fs.linkSync(filename, temporary);
        if (!existingBackup) {
            fs.linkSync(file.filename, backup);
            createdBackup = true;
        }
        fs.renameSync(temporary, file.filename);
    } catch (error) {
        if (createdBackup && sameInode(source, fs.lstatSync(file.filename))) fs.unlinkSync(backup);
        throw error;
    } finally {
        if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
    }
    return { state: 'replaced', ...counts };
}

async function currentCopy(encodedPath, resolveFile) {
    const job = jobs.find(item => item.path === encodedPath && item.state === 'ready' && item.copy !== false);
    if (!job) return { available: false };
    const file = await resolveFile(encodedPath);
    if (fs.existsSync(backupName(file.filename))) return { available: false };
    const copy = await prepared(file);
    return copy && await copyFilename(job, resolveFile) === copy.filename
        ? { available: true, id: job.id } : { available: false };
}

async function watchedCopies(watched, resolveFile, requested) {
    const results = [];
    const entries = jobs.filter(job => watched.has(job.path) && job.state === 'ready' &&
        job.copy !== false && (!requested || requested.has(job.id)));
    for (let offset = 0; offset < entries.length; offset += 12) {
        const batch = await Promise.all(entries.slice(offset, offset + 12).map(async job => {
            const original = await resolveFile(job.path).catch(error => {
                if (error.status !== 404 && error.status !== 403) throw error;
            });
            if (!original || fs.existsSync(backupName(original.filename))) return;
            const candidate = await prepared(original);
            if (!candidate || candidate.filename !== await copyFilename(job, resolveFile)) return;
            return { id: job.id, size: candidate.size };
        }));
        results.push(...batch.filter(Boolean));
    }
    return results;
}

async function cleanWatched(entries, resolveFile) {
    let removed = 0;
    let bytes = 0;
    for (const entry of entries) {
        try {
            const result = await removeCopy(entry.id, resolveFile, true);
            if (result === 'playing') break;
            if (result !== 'removed') continue;
            removed++;
            bytes += entry.size;
        } catch (error) {
            console.error('Preparación de vídeo: no se pudo eliminar una copia vista:', error.code || error.message);
            break;
        }
    }
    return { removed, bytes, remaining: entries.length - removed };
}

async function removeCopy(id, resolveFile, requireOriginal = false) {
    const job = jobs.find(item => item.id === id && item.state === 'ready' && item.copy !== false);
    if (!job) return 'unavailable';
    if (blocked()) return 'playing';
    const filename = await copyFilename(job, resolveFile);
    if (!filename) return 'unavailable';
    if (blocked()) return 'playing';
    const sourceFile = await resolveFile(job.path).catch(error => {
        if (error.status !== 404) throw error;
    });
    if (blocked()) return 'playing';
    if (!jobs.includes(job)) return 'unavailable';
    if (requireOriginal && (!sourceFile || path.basename(filename) !== path.basename(output(sourceFile)))) return 'unavailable';
    if (sourceFile && fs.existsSync(backupName(sourceFile.filename))) return 'replaced';
    confirmMounted(path.dirname(filename));
    const temporary = filename + '.' + randomUUID() + '.deleting';
    try { fs.renameSync(filename, temporary); }
    catch (error) {
        if (error.code !== 'ENOENT') throw error;
        jobs = jobs.map(item => item === job ? { ...item, copy: false } : item);
        return 'unavailable';
    }
    const previous = jobs;
    jobs = jobs.filter(item => item !== job);
    try { persist(); }
    catch (error) {
        jobs = previous;
        fs.renameSync(temporary, filename);
        throw error;
    }
    fs.unlinkSync(temporary);
    usageExpires = 0;
    void refreshStorage(true);
    return 'removed';
}

function outOfSpace(error, task) {
    return error.code === 'ENOSPC' || /no space left on device/i.test(task.stderr || '');
}

function failureReason(error, task) {
    if (outOfSpace(error, task)) {
        return 'No hay espacio libre para guardar la copia preparada.';
    }
    if (error.code === 'EACCES' || error.code === 'EPERM' || error.status === 403 ||
        /permission denied|read-only file system/i.test(task.stderr || '')) {
        return 'El servidor no pudo acceder al archivo o escribir la copia.';
    }
    if (error.status === 404) return 'El vídeo original ya no está disponible en su ubicación.';
    if (error.status === 422) return 'El archivo no contiene una pista de vídeo.';
    if (task.phase === 'inspect') return 'No se pudo analizar el archivo original.';
    if (task.phase === 'output') return 'No se pudo guardar la copia preparada.';
    if (error.code === 'ENOENT') return 'FFmpeg no está disponible en el servidor.';
    if (/invalid data|error (?:while )?decoding/i.test(task.stderr || '')) {
        return 'FFmpeg encontró datos no válidos al leer o decodificar el vídeo.';
    }
    return 'FFmpeg terminó sin completar la conversión.';
}

async function prepare(job, task) {
    const { file, media, args } = await inspect(job.path);
    if (task.cancelled) return;
    if (media.directPlay) {
        job.copy = false;
        return 'ready';
    }
    const existing = await prepared(file);
    if (existing) {
        job.copy = path.basename(existing.filename);
        return 'ready';
    }
    if (task.cancelled || blocked()) return 'queued';
    const original = await fs.promises.stat(file.filename);
    task.requiredBytes = minimumFreeBytes + original.size;
    const space = await refreshStorage(true);
    if (task.cancelled || blocked()) return 'queued';
    if (space === null || space < task.requiredBytes) {
        storageBlockedJob = { id: job.id, requiredBytes: task.requiredBytes };
        return 'queued';
    }
    const target = output(file);
    const temporary = target + '.partial';
    task.phase = 'output';
    await fs.promises.rm(temporary, { force: true });
    if (task.cancelled || blocked()) return 'queued';
    try {
        task.phase = 'convert';
        await new Promise((resolve, reject) => {
            const child = spawn(process.env.FFMPEG_PATH || 'ffmpeg', [...args, '-f', 'mp4', temporary],
                { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
            task.child = child;
            child.stderr.setEncoding('utf8').on('data', chunk => {
                task.stderr = ((task.stderr || '') + chunk).slice(-4096);
            });
            let pending = '';
            child.stdout.setEncoding('utf8').on('data', chunk => {
                const lines = (pending + chunk).split('\n');
                pending = lines.pop();
                for (const line of lines) {
                    const match = /^out_time_us=(\d+)/.exec(line);
                    if (match && media.duration) job.progress = Math.max(job.progress,
                        Math.min(99, Math.floor(Number(match[1]) / 10000 / media.duration)));
                }
            });
            child.once('error', reject);
            child.once('close', code => {
                task.child = undefined;
                if (code === 0 || task.interrupted || task.cancelled) resolve();
                else reject(new Error('FFmpeg terminó sin completar el vídeo.'));
            });
        });
        if (task.cancelled || task.interrupted) return 'queued';
        task.phase = 'output';
        fs.renameSync(temporary, target);
        job.copy = path.basename(target);
        task.published = true;
        usageExpires = 0;
        return 'ready';
    } finally {
        await fs.promises.rm(temporary, { force: true }).catch(() => {});
    }
}

function sync() {
    const busy = blocked();
    const next = jobs.find(job => job.state === 'queued');
    if (active || next) void refreshStorage();
    if (active) {
        if (active.cancelled) return;
        const { child, job } = active;
        if (child && (freeBytes === null || freeBytes < minimumFreeBytes)) {
            if (!active.interrupted) {
                active.interrupted = true;
                storageBlockedJob = { id: job.id, requiredBytes: active.requiredBytes };
                child.kill('SIGKILL');
            }
            return;
        }
        if (child && busy && job.state === 'running') {
            if (process.platform !== 'win32' && child.kill('SIGSTOP')) job.state = 'paused';
            else {
                active.interrupted = true;
                child.kill();
            }
        } else if (child && !busy && job.state === 'paused' && child.kill('SIGCONT')) {
            job.state = 'running';
        }
        return;
    }
    if (busy || !next || !storageCheckedAt || freeBytes === null ||
        freeBytes < (storageBlockedJob?.id === next.id ? storageBlockedJob.requiredBytes : minimumFreeBytes)) return;
    storageBlockedJob = undefined;
    const job = next;
    job.state = 'running';
    const task = active = { job, phase: 'inspect' };
    void prepare(job, task).then(result => {
        if (task.cancelled) return;
        job.state = result;
        job.progress = result === 'ready' ? 100 : 0;
    }).catch(error => {
        if (task.cancelled) return;
        if (outOfSpace(error, task)) {
            job.state = 'queued';
            job.progress = 0;
            storageBlockedJob = { id: job.id, requiredBytes: Math.max(task.requiredBytes || 0, (freeBytes || 0) + minimumFreeBytes) };
            void refreshStorage(true);
            return;
        }
        job.state = 'failed';
        job.progress = 0;
        job.failureReason = failureReason(error, task);
    }).finally(() => {
        active = undefined;
        try { persist(); }
        catch { console.error('Preparación de vídeo: no se pudo guardar la cola.'); }
    });
}

function start(resolveVideo) {
    inspect = resolveVideo;
    setInterval(sync, 500).unref();
    for (const signal of ['SIGINT', 'SIGTERM']) {
        process.once(signal, () => {
            active?.child?.kill('SIGKILL');
            process.kill(process.pid, signal);
        });
    }
}

module.exports = { enqueue, enqueueVideos, retry, cancel, state, prepared, playback, start, removeCopy, clearHistory, copies, currentCopy, replacement, storageLocation, changeLocation, watchedCopies, cleanWatched };
