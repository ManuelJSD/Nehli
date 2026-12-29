const fs = require('node:fs');
const { record } = require('./activityLog');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const { backupName, replaceOriginal } = require('./videoOriginalReplacement');
const { parseConversionSpeed, averageConversionSpeed } = require('./conversionSpeed');

const defaultDirectory = path.resolve(process.env.VIDEO_PREPARATION_FOLDER || path.join(os.homedir(), '.local', 'share', 'nehli', 'prepared-video'));
const minimumFreeBytes = 5 * 1024 ** 3;
const settingsFile = path.resolve(process.env.VIDEO_PREPARATION_SETTINGS_FILE ||
    path.join(os.homedir(), '.config', 'nehli', 'video-preparation.json'));
let directory = defaultDirectory;
let diskPaused = false;
let previousDirectories = [];
let autoNext = false;
const autoNextLimit = 2;
try {
    const saved = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
    if (typeof saved?.directory === 'string' && path.isAbsolute(saved.directory) && Array.isArray(saved.previousDirectories) &&
        saved.previousDirectories.every(value => typeof value === 'string' && path.isAbsolute(value))) {
        directory = saved.directory;
        previousDirectories = saved.previousDirectories;
        autoNext = saved.autoNext === true;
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
const remoteLeases = new Map();
const nodes = new Map();
const nodeSettingsFile = settingsFile + '.nodes.json';
const speedFile = settingsFile + '.speed.json';
let speedRecords = {};
let speedSavedAt = 0;
try { speedRecords = JSON.parse(fs.readFileSync(speedFile, 'utf8')) || {}; } catch {}
function recordSpeed(id, encoder, sample, force = false) {
    if (!/^(libx264|h264_(nvenc|v4l2m2m|vaapi|qsv))$/.test(encoder || '') ||
        !Number.isFinite(sample) || sample <= 0 || sample > 10000) return;
    const previous = speedRecords[id] || { rates: {} };
    const first = !previous.rates[encoder];
    speedRecords[id] = { encoder, rates: { ...previous.rates,
        [encoder]: averageConversionSpeed(previous.rates[encoder], sample) } };
    if (force || first || Date.now() - speedSavedAt > 30000) {
        try { writeJson(speedFile, speedRecords); speedSavedAt = Date.now(); }
        catch { console.error('No se pudo guardar la velocidad de conversión.'); }
    }
}
function observedSpeed(id) {
    const record = speedRecords[id];
    return { speed: record?.rates?.[record.encoder] ?? null, speedEncoder: record?.encoder ?? null };
}
let nodeSettings = {};
let claimingRemote = false;
try { nodeSettings = JSON.parse(fs.readFileSync(nodeSettingsFile, 'utf8')) || {}; } catch {}
const nodeDefaults = { enabled: true, cpuLimit: 80, gpuLimit: 80, priority: 0, busyPolicy: 'auto', encoderMode: 'auto', threads: 0, quality: 22 };
const nodeTimeout = 45000;
function nodesPaused() { return nodeSettings._global?.paused === true; }
function pauseNodes(paused) {
    if (typeof paused !== 'boolean') throw Object.assign(new Error('Estado no válido.'), { status: 400 });
    const next = { ...nodeSettings, _global: { paused } };
    writeJson(nodeSettingsFile, next);
    nodeSettings = next;
    return { paused };
}
function nodePolicy(id) {
    return { ...nodeDefaults, ...nodeSettings[id] };
}
function validNodeId(id) { return typeof id === 'string' && /^[a-z0-9][a-z0-9-]{0,47}$/.test(id); }
function updateNode(id, change) {
    if (!validNodeId(id) || !change || typeof change !== 'object') throw Object.assign(new Error('Nodo no válido.'), { status: 400 });
    const policy = nodePolicy(id);
    if (typeof change.enabled === 'boolean') policy.enabled = change.enabled;
    if (change.alias !== undefined) {
        if (typeof change.alias !== 'string' || change.alias.trim().length > 80) throw Object.assign(new Error('Nombre no válido.'), { status: 400 });
        policy.alias = change.alias.trim();
    }
    if (change.encoderMode !== undefined) {
        if (!['auto', 'cpu', 'hardware'].includes(change.encoderMode)) throw Object.assign(new Error('Codificador no válido.'), { status: 400 });
        policy.encoderMode = change.encoderMode;
    }
    for (const [key, min, max] of [['threads', 0, 16], ['quality', 18, 30]]) {
        if (change[key] !== undefined) {
            if (!Number.isInteger(change[key]) || change[key] < min || change[key] > max)
                throw Object.assign(new Error('Ajuste de conversión no válido.'), { status: 400 });
            policy[key] = change[key];
        }
    }
    if (change.busyPolicy !== undefined) {
        if (!['auto', 'finish', 'requeue'].includes(change.busyPolicy)) throw Object.assign(new Error('Política no válida.'), { status: 400 });
        policy.busyPolicy = change.busyPolicy;
    }
    if (change.priority !== undefined) {
        if (!Number.isInteger(change.priority) || change.priority < 0 || change.priority > 10)
            throw Object.assign(new Error('La prioridad debe estar entre 0 (automática) y 10.'), { status: 400 });
        policy.priority = change.priority;
    }
    for (const key of ['cpuLimit', 'gpuLimit']) {
        if (change[key] !== undefined) {
            if (!Number.isInteger(change[key]) || change[key] < 1 || change[key] > 100)
                throw Object.assign(new Error('Los límites deben estar entre 1 y 100.'), { status: 400 });
            policy[key] = change[key];
        }
    }
    const next = { ...nodeSettings, [id]: policy };
    writeJson(nodeSettingsFile, next);
    nodeSettings = next;
    return policy;
}
function nodeStatus() {
    const ids = new Set(['principal', ...Object.keys(nodeSettings), ...nodes.keys()]);
    return [...ids].filter(id => id !== '_global').map(id => {
        const node = nodes.get(id);
        const lease = [...remoteLeases.values()].find(item => item.nodeId === id);
        if (id === 'principal') return { id, name: nodePolicy(id).alias || 'Raspberry principal', local: true, online: true,
            lastSeen: Date.now(), encoder: null, cpu: null, gpu: null, ...observedSpeed(id),
            policy: nodePolicy(id), jobId: active?.job.id ?? null };
        return { id, name: nodePolicy(id).alias || node?.name || nodePolicy(id).name || id, online: !!node && Date.now() - node.seen < nodeTimeout,
            lastSeen: node?.seen ?? null, encoder: node?.encoder || null, cpu: node?.cpu ?? null,
            gpu: node?.gpu ?? null, phase: node?.phase ?? null, ...observedSpeed(id),
            availableEncoder: node?.availableEncoder ?? null, cores: node?.cores ?? null,
            platform: node?.platform ?? null, cpuModel: node?.cpuModel ?? null, gpuName: node?.gpuName ?? null,
            memoryTotal: node?.memoryTotal ?? null, memoryFree: node?.memoryFree ?? null,
            temperature: node?.temperature ?? null, diskFree: node?.diskFree ?? null, eligible: !!node && nodeEligible(node),
            policy: nodePolicy(id), jobId: lease?.job.id ?? null };
    });
}
function expireRemote() {
    const now = Date.now();
    for (const [leaseId, lease] of remoteLeases) {
        if (now - lease.seen < nodeTimeout && lease.job.state === 'running') continue;
        remoteLeases.delete(leaseId);
        discardRemote(lease, leaseId);
        if (lease.job.state === 'running') {
            lease.job.state = 'queued';
            lease.job.progress = 0;
            delete lease.job.nodeId;
            try { persist(); } catch { console.error('No se pudo guardar la cola de nodos.'); }
        }
    }
}
function nodeScore(node) {
    const policy = nodePolicy(node.id);
    // Manual priorities take precedence over automatic ranking.
    if (policy.priority > 0) return 1000 - policy.priority;
    const selected = policy.encoderMode === 'cpu' ? 'libx264' : node.availableEncoder;
    const baseline = selected === 'h264_nvenc' ? 6 : selected === 'h264_v4l2m2m' ? 3 : Math.max(0.5, Math.sqrt((node.cores || 4) / 4));
    const measured = speedRecords[node.id]?.rates?.[selected];
    const speed = Number.isFinite(measured) && measured > 0 ? Math.min(30, measured) : baseline;
    const load = Math.max(node.cpu ?? 0, node.gpu ?? 0);
    return speed * (1 - 0.6 * load / 100);
}
function resourceBusy(node) {
    const policy = nodePolicy(node.id);
    return (node.cpu !== null && node.cpu >= policy.cpuLimit) ||
        (node.gpu !== null && node.gpu >= policy.gpuLimit) ||
        (node.memoryFree !== null && node.memoryFree < 128 * 1024 ** 2);
}
function activeResourceBusy(node) {
    const policy = nodePolicy(node.id);
    if (policy.busyPolicy === 'finish') return false;
    if (policy.busyPolicy === 'auto') return node.encoder === 'h264_nvenc' && node.gpu !== null && node.gpu >= policy.gpuLimit;
    return resourceBusy(node);
}
function nodeEligible(node) {
    const policy = nodePolicy(node.id);
    return !nodesPaused() && policy.enabled && !(node.deferUntil > Date.now()) && !(node.memoryFree !== null && node.memoryFree < 128 * 1024 ** 2) && !(policy.encoderMode === 'hardware' && node.encoder === 'libx264') &&
        (node.cpu === null || node.cpu < policy.cpuLimit) &&
        (node.gpu === null || node.gpu < policy.gpuLimit);
}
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

function storageLocation() { return { directory, previousDirectories: [...previousDirectories], autoNext, autoNextLimit }; }

function changeLocation(value) {
    const error = (status, message) => Object.assign(new Error(message), { status });
    if (typeof value !== 'string' || value.length > 1024 || value.includes('\0') || !path.isAbsolute(value.trim())) {
        throw error(400, 'Indica una ruta absoluta del servidor.');
    }
    const target = path.resolve(value.trim());
    if (target === directory) return storageLocation();
    if (active || remoteLeases.size || blocked()) throw error(409, 'Espera a que termine la reproducción o preparación.');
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
        writeJson(settingsFile, { directory: target, previousDirectories: retained, autoNext });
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
    return [...leases.values()].some(lease => lease.playing);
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

function setAutoNext(enabled) {
    writeJson(settingsFile, { directory, previousDirectories, autoNext: enabled });
    autoNext = enabled;
    return storageLocation();
}

function enqueueNext(entry) {
    if (!autoNext || jobs.some(job => job.path === entry.path)) return 0;
    const count = jobs.filter(job => job.automatic && job.category === entry.category && job.title === entry.title &&
        (pending(job) || (job.state === 'ready' && job.copy !== false))).length;
    if (count >= autoNextLimit) return 0;
    return enqueue([{ ...entry, automatic: true }]);
}

const priorityRank = { high: 2, normal: 1, low: 0 };
function priorityOf(job) {
    return Object.hasOwn(priorityRank, job.priority) ? job.priority : job.automatic ? 'low' : 'normal';
}
function orderedQueue() {
    return jobs.filter(job => job.state === 'queued')
        .sort((a, b) => priorityRank[priorityOf(b)] - priorityRank[priorityOf(a)]);
}
function nextQueued() { return orderedQueue()[0]; }

function updateOrder(id, change) {
    const fail = (status, message) => Object.assign(new Error(message), { status });
    const { direction, priority } = change || {};
    if ((direction === undefined) === (priority === undefined) ||
        (direction !== undefined && !['up', 'down'].includes(direction)) ||
        (priority !== undefined && (typeof priority !== 'string' || !Object.hasOwn(priorityRank, priority)))) {
        throw fail(400, 'Indica una dirección o prioridad válida.');
    }
    const ordered = orderedQueue();
    const index = ordered.findIndex(job => job.id === id);
    if (index < 0) throw fail(409, 'El vídeo ya no está pendiente en la cola.');
    const job = ordered[index];
    let updated;
    let neighbor;
    if (direction) {
        neighbor = ordered[index + (direction === 'up' ? -1 : 1)];
        if (!neighbor) return;
        updated = { ...job, priority: priorityOf(neighbor) };
    } else {
        if (priorityOf(job) === priority) return;
        updated = { ...job, priority };
    }
    const previous = jobs;
    jobs = jobs.filter(item => item !== job);
    if (neighbor) {
        jobs.splice(jobs.indexOf(neighbor) + (direction === 'down' ? 1 : 0), 0, updated);
    } else {
        jobs.push(updated);
    }
    try { persist(); }
    catch (error) { jobs = previous; throw error; }
    storageBlockedJob = undefined;
}

function retry(id) {
    const failed = jobs.filter(job => job.state === 'failed' && (id === undefined || job.id === id));
    return enqueue(failed.map(({ path, category, title, name, automatic }) => ({ path, category, title, name, automatic })));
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
    for (const [leaseId, lease] of remoteLeases) {
        if (selected.has(lease.job)) {
            lease.job.state = 'cancelled';
            remoteLeases.delete(leaseId);
            discardRemote(lease, leaseId);
        }
    }
    if (selected.has(task?.job)) {
        task.cancelled = true;
        task.child?.kill('SIGKILL');
    }
    return affected.length;
}

async function state() {
    const space = await refreshStorage();
    const usage = space === null ? null : await preparedUsage();
    const next = nextQueued();
    const requiredBytes = (next && storageBlockedJob?.id === next.id)
        ? storageBlockedJob.requiredBytes : minimumFreeBytes;
    const storagePause = space === null ? 'unavailable' : space < requiredBytes ? 'low' : null;
    const positions = new Map(orderedQueue().map((job, index) => [job.id, index]));
    return { pausedForPlayback: blocked(), nodesPaused: nodesPaused(), nodes: nodeStatus(), storage: {
        freeBytes: space, requiredBytes, pause: storagePause, preparedBytes: usage?.bytes ?? null, preparedCount: usage?.count ?? null
    }, jobs: jobs.map(({ path: _path, copy, ...job }) => ({
        ...job, ...(job.state === 'queued' ? { priority: priorityOf(job), queuePosition: positions.get(job.id) } : {}),
        canRemoveCopy: job.state === 'ready' && copy !== false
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

async function replacement(id, resolveFile, probe, action = 'check') {
    const job = jobs.find(item => item.id === id && item.state === 'ready' && item.copy !== false);
    return replaceOriginal({
        job, resolveFile, probe, action, copyFilename, output, persist,
        isBusy: () => blocked() || active?.job.path === job.path,
        isCurrent: () => jobs.includes(job)
    });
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
    const reasons = {};
    for (let index = 0; index < entries.length; index++) {
        const entry = entries[index];
        try {
            const result = await removeCopy(entry.id, resolveFile, true);
            if (result === 'playing') {
                reasons.playing = entries.length - index;
                break;
            }
            if (result !== 'removed') {
                reasons[result] = (reasons[result] || 0) + 1;
                continue;
            }
            removed++;
            bytes += entry.size;
        } catch (error) {
            console.error('Preparación de vídeo: no se pudo eliminar una copia vista:', error.code || error.message);
            const reason = ['EACCES', 'EPERM', 'EROFS'].includes(error.code) ? 'permissions' : 'error';
            reasons[reason] = (reasons[reason] || 0) + 1;
        }
    }
    return { removed, bytes, remaining: entries.length - removed, reasons };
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
    if (error.status === 422) return String(error.message || 'El archivo no se pudo analizar.').slice(0, 300);
    if (error.status === 503 || error.code === 'ENOENT') return 'No se pudo ejecutar ffprobe en el servidor.';
    if (task.phase === 'inspect') return ('No se pudo analizar el archivo original. ' + (error.message || '')).slice(0, 300);
    if (task.phase === 'output') return 'No se pudo guardar la copia preparada.';
    if (error.code === 'ENOENT') return 'FFmpeg no está disponible en el servidor.';
    if (/invalid data|error (?:while )?decoding/i.test(task.stderr || '')) {
        return 'FFmpeg encontró datos no válidos al leer o decodificar el vídeo.';
    }
    return 'FFmpeg terminó sin completar la conversión.';
}

async function prepare(job, task) {
    const { file, media, args, hardwareArgs } = await inspect(job.path);
    if (nodesPaused() || !nodePolicy('principal').enabled) return 'queued';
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
        const convert = conversionArgs => new Promise((resolve, reject) => {
            task.usedArgs = conversionArgs;
            task.speed = undefined;
            task.encodedUs = 0;
            task.startedAt = Date.now();
            task.lastSpeedSample = 0;
            const encoderIndex = conversionArgs.indexOf('-c:v');
            const encoder = encoderIndex >= 0 ? conversionArgs[encoderIndex + 1] : null;
            const child = spawn(process.env.FFMPEG_PATH || 'ffmpeg', [...conversionArgs, '-f', 'mp4', temporary],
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
                    const speed = parseConversionSpeed(line);
                    if (speed !== null) {
                        task.speed = speed;
                        if (encoder && Date.now() - task.lastSpeedSample >= 5000) {
                            recordSpeed('principal', encoder, speed);
                            task.lastSpeedSample = Date.now();
                        }
                    }
                    const match = /^out_time_us=(\d+)/.exec(line);
                    if (match) task.encodedUs = Math.max(task.encodedUs, Number(match[1]));
                    if (match && media.duration) job.progress = Math.max(job.progress,
                        Math.min(99, Math.floor(Number(match[1]) / 10000 / media.duration)));
                }
            });
            child.once('error', reject);
            child.once('close', code => {
                task.child = undefined;
                if (code === 0 || task.interrupted || task.cancelled) resolve();
                else reject(Object.assign(new Error('FFmpeg terminó sin completar el vídeo.'), { encodingFailed: true }));
            });
        });
        if (hardwareArgs) {
            try {
                await convert(hardwareArgs);
            } catch (error) {
                if (!error.encodingFailed || task.cancelled || task.interrupted) throw error;
                await fs.promises.rm(temporary, { force: true });
                task.stderr = '';
                job.progress = 0;
                if (blocked()) return 'queued';
                await convert(args);
            }
        } else {
            await convert(args);
        }
        if (task.cancelled || task.interrupted) return 'queued';
        const usedArgs = task.usedArgs;
        const copied = usedArgs?.some((arg, index) => arg === '-c:v' && usedArgs[index + 1] === 'copy');
        const encoderIndex = usedArgs?.indexOf('-c:v') ?? -1;
        const elapsed = (Date.now() - task.startedAt) / 1000;
        const speed = task.speed || (elapsed > 0 ? task.encodedUs / 1000000 / elapsed : null);
        if (!copied && encoderIndex >= 0) recordSpeed('principal', usedArgs[encoderIndex + 1], speed, true);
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

async function pollNode(id, report) {
    if (!validNodeId(id) || id === 'principal') throw Object.assign(new Error('Nodo no válido.'), { status: 400 });
    const metric = value => Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
    const node = { id, name: String(report?.name || id).slice(0, 80), seen: Date.now(),
        encoder: String(report?.encoder || 'libx264').slice(0, 40), cpu: metric(report?.cpu), gpu: metric(report?.gpu) };
    const oldNode = nodes.get(id);
    const bytes = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
    node.cores = Number.isInteger(report?.cores) && report.cores > 0 && report.cores <= 256 ? report.cores : null;
    node.platform = String(report?.platform || '').slice(0, 40);
    node.cpuModel = String(report?.cpuModel || '').slice(0, 120);
    node.gpuName = String(report?.gpuName || '').slice(0, 120);
    node.temperature = Number.isFinite(report?.temperature) && report.temperature >= 0 && report.temperature <= 120 ? report.temperature : null;
    node.memoryTotal = bytes(report?.memoryTotal);
    node.memoryFree = bytes(report?.memoryFree);
    node.diskFree = bytes(report?.diskFree);
    node.deferUntil = oldNode?.deferUntil || 0;
    node.busySamples = activeResourceBusy(node) ? (oldNode?.busySamples || 0) + 1 : 0;
    node.availableEncoder = String(report?.availableEncoder || node.encoder).slice(0, 40);
    if (!report?.phase || report.phase === 'convert') recordSpeed(id, node.encoder, Number(report?.speed));
    const selected = nodePolicy(id).encoderMode === 'cpu' ? 'libx264' : node.availableEncoder;
    node.speed = speedRecords[id]?.rates?.[selected] ?? null;
    node.phase = ['download', 'convert', 'upload'].includes(report?.phase) ? report.phase : null;
    nodes.set(id, node);
    if (!nodeSettings[id]) {
        const next = { ...nodeSettings, [id]: { ...nodePolicy(id), name: node.name } };
        try { writeJson(nodeSettingsFile, next); nodeSettings = next; } catch {}
    }
    expireRemote();
    const existing = [...remoteLeases.entries()].find(([, lease]) => lease.nodeId === id);
    if (report?.leaseId) {
        if (!existing || existing[0] !== report.leaseId) return { action: 'stop' };
        const [leaseId, lease] = existing;
        const overloaded = node.busySamples >= 3;
        if (overloaded) node.deferUntil = Date.now() + 60000;
        if (nodesPaused() || !nodePolicy(id).enabled || overloaded) {
            remoteLeases.delete(leaseId);
            discardRemote(lease, leaseId);
            lease.job.state = 'queued'; lease.job.progress = 0; delete lease.job.nodeId;
            persist();
            return { action: 'stop' };
        }
        lease.seen = Date.now();
        if (Number.isFinite(report.progress)) lease.job.progress = Math.max(0, Math.min(99, Math.floor(report.progress)));
        if (report.failure) {
            remoteLeases.delete(leaseId);
            lease.job.state = 'failed'; lease.job.progress = 0;
            lease.job.finishedAt = Date.now();
            lease.job.failureReason = String(report.failure).slice(0, 300);
            delete lease.job.nodeId;
            persist();
            return { action: 'stop' };
        }
        return { action: 'continue' };
    }
    if (existing || !nodeEligible(node) || claimingRemote) return { action: 'idle' };
    const idleHigherPriority = [...nodes.values()].some(other => other.id !== id &&
        Date.now() - other.seen < nodeTimeout && nodeEligible(other) &&
        (nodeScore(other) > nodeScore(node) || (nodeScore(other) === nodeScore(node) && other.id < id)) &&
        ![...remoteLeases.values()].some(lease => lease.nodeId === other.id));
    if (idleHigherPriority) return { action: 'idle' };
    const space = await refreshStorage(true);
    if (space === null || space < minimumFreeBytes || claimingRemote) return { action: 'idle' };
    const job = nextQueued();
    if (!job) return { action: 'idle' };
    claimingRemote = true;
    job.state = 'running'; job.nodeId = id; job.lastNodeId = id;
    try {
        const { file, media, args } = await inspect(job.path);
        if (job.state !== 'running' || nodesPaused() || !nodePolicy(id).enabled) {
            if (job.state === 'running') { job.state = 'queued'; delete job.nodeId; persist(); }
            return { action: 'idle' };
        }
        const existingCopy = media.directPlay ? null : await prepared(file);
        if (media.directPlay || existingCopy) {
            job.state = 'ready'; job.progress = 100;
            job.copy = media.directPlay ? false : path.basename(existingCopy.filename);
            delete job.nodeId; persist();
            return { action: 'idle' };
        }
        const original = await fs.promises.stat(file.filename);
        if (job.state !== 'running' || nodesPaused() || !nodePolicy(id).enabled) {
            if (job.state === 'running') { job.state = 'queued'; delete job.nodeId; persist(); }
            return { action: 'idle' };
        }
        if (node.diskFree !== null && node.diskFree < original.size * 2 + 256 * 1024 ** 2) {
            node.deferUntil = Date.now() + 30000;
            job.state = 'queued'; delete job.nodeId;
            return { action: 'idle' };
        }
        if (space < minimumFreeBytes + original.size) {
            job.state = 'queued'; delete job.nodeId; return { action: 'idle' };
        }
        const leaseId = randomUUID();
        remoteLeases.set(leaseId, { nodeId: id, job, file, duration: media.duration, seen: Date.now(), uploading: false });
        persist();
        return { action: 'convert', leaseId, jobId: job.id, name: job.name, duration: media.duration,
            originalBytes: original.size, copyVideo: !!args?.some((arg, index) => arg === '-c:v' && args[index + 1] === 'copy'),
            policy: nodePolicy(id) };
    } catch (error) {
        job.state = 'failed'; job.progress = 0; delete job.nodeId;
        job.failureReason = failureReason(error, { phase: 'inspect' });
        persist();
        return { action: 'idle' };
    } finally { claimingRemote = false; }
}
function remoteLease(nodeId, leaseId) {
    expireRemote();
    const lease = remoteLeases.get(leaseId);
    if (!lease || lease.nodeId !== nodeId || lease.job.state !== 'running')
        throw Object.assign(new Error('El trabajo ya no está asignado.'), { status: 409 });
    return lease;
}
function remoteInput(nodeId, leaseId) { return remoteLease(nodeId, leaseId).file.filename; }
function remoteTemporary(lease, leaseId) { return output(lease.file) + '.' + leaseId + '.partial'; }
function discardRemote(lease, leaseId) {
    return fs.promises.rm(remoteTemporary(lease, leaseId), { force: true }).catch(() => {});
}
async function publishRemote(nodeId, leaseId, lease, temporary, validate) {
    const stat = await fs.promises.stat(temporary);
    if (!stat.size) throw new Error('La copia recibida está vacía.');
    const media = await validate({ filename: temporary, version: stat.mtimeMs + ':' + stat.size });
    if (media.video?.codec_name !== 'h264' || (lease.duration &&
        (!media.duration || Math.abs(media.duration - lease.duration) > Math.max(5, lease.duration * 0.02)))) {
        throw new Error('La copia recibida no coincide con el vídeo esperado.');
    }
    const original = await fs.promises.stat(lease.file.filename);
    if (original.mtimeMs + ':' + original.size !== lease.file.version) throw new Error('El original ha cambiado.');
    if (remoteLease(nodeId, leaseId) !== lease) throw new Error('La asignación ha cambiado.');
    await fs.promises.rename(temporary, output(lease.file));
    lease.job.copy = path.basename(output(lease.file)); lease.job.state = 'ready'; lease.job.progress = 100;
    lease.job.completedBy = nodeId; lease.job.finishedAt = Date.now();
    delete lease.job.nodeId;
    remoteLeases.delete(leaseId); usageExpires = 0; persist();
    record('nehli', 'info', 'Copia de vídeo preparada por un nodo.');
}
async function acceptRemote(nodeId, leaseId, stream, validate) {
    const { pipeline } = require('node:stream/promises');
    const lease = remoteLease(nodeId, leaseId);
    if (lease.uploading) throw Object.assign(new Error('Ya se está recibiendo la copia.'), { status: 409 });
    lease.uploading = true;
    const temporary = remoteTemporary(lease, leaseId);
    try {
        confirmMounted(directory);
        await fs.promises.mkdir(directory, { recursive: true });
        const { Transform } = require('node:stream');
        const maximum = Math.max(1024 ** 3, Number(lease.file.version.split(':')[1]) * 4);
        let received = 0, nextDiskCheck = 32 * 1024 ** 2;
        const limit = new Transform({ transform(chunk, _encoding, callback) {
            received += chunk.length;
            if (received > maximum) return callback(new Error('La copia supera el tamaño permitido.'));
            if (received < nextDiskCheck) return callback(null, chunk);
            nextDiskCheck = received + 32 * 1024 ** 2;
            availableSpace(directory).then(space => {
                if (space === null || space < minimumFreeBytes) callback(new Error('El disco de copias se ha quedado sin espacio.'));
                else callback(null, chunk);
            }, callback);
        } });
        await pipeline(stream, limit, fs.createWriteStream(temporary, { flags: 'wx' }));
        await publishRemote(nodeId, leaseId, lease, temporary, validate);
    } finally { lease.uploading = false; await discardRemote(lease, leaseId); }
}
async function appendRemote(nodeId, leaseId, part, stream) {
    const { pipeline } = require('node:stream/promises');
    const { Transform } = require('node:stream');
    const lease = remoteLease(nodeId, leaseId);
    const conflict = () => Object.assign(new Error('Fragmento fuera de orden.'), { status: 409 });
    if (lease.uploading || !Number.isSafeInteger(part) || part !== (lease.parts || 0)) throw conflict();
    const space = await availableSpace(directory);
    if (space === null || space < minimumFreeBytes + 16 * 1024 ** 2) throw new Error('El disco de copias no tiene espacio.');
    if (remoteLease(nodeId, leaseId) !== lease || lease.uploading || part !== (lease.parts || 0)) throw conflict();
    lease.uploading = true;
    const temporary = remoteTemporary(lease, leaseId), previous = lease.received || 0;
    let bytes = 0;
    try {
        confirmMounted(directory);
        await fs.promises.mkdir(directory, { recursive: true });
        const maximum = Math.max(1024 ** 3, Number(lease.file.version.split(':')[1]) * 4);
        const limit = new Transform({ transform(chunk, _encoding, callback) {
            bytes += chunk.length;
            if (bytes > 16 * 1024 ** 2 || previous + bytes > maximum) return callback(new Error('Fragmento demasiado grande.'));
            callback(null, chunk);
        } });
        await pipeline(stream, limit, fs.createWriteStream(temporary, { flags: part === 0 ? 'wx' : 'a' }));
        if (!bytes || remoteLease(nodeId, leaseId) !== lease) throw conflict();
        lease.received = previous + bytes; lease.parts = part + 1;
    } catch (error) {
        if (previous) await fs.promises.truncate(temporary, previous).catch(() => {});
        else await discardRemote(lease, leaseId);
        throw error;
    } finally { lease.uploading = false; }
}
async function completeRemote(nodeId, leaseId, expected, validate) {
    const lease = remoteLease(nodeId, leaseId);
    if (lease.uploading || !lease.parts || expected?.parts !== lease.parts || expected?.bytes !== lease.received)
        throw Object.assign(new Error('La copia está incompleta.'), { status: 409 });
    lease.uploading = true;
    try { await publishRemote(nodeId, leaseId, lease, remoteTemporary(lease, leaseId), validate); }
    finally { lease.uploading = false; await discardRemote(lease, leaseId); }
}
function sync() {
    expireRemote();
    const busy = blocked();
    const next = nextQueued();
    if (active || next) void refreshStorage();
    const required = storageBlockedJob?.requiredBytes ?? minimumFreeBytes;
    const waitingForDisk = Boolean(storageCheckedAt && (active || next) && (freeBytes === null || freeBytes < required));
    if (waitingForDisk !== diskPaused) {
        diskPaused = waitingForDisk;
        if (waitingForDisk) record('disk', 'warning', 'Preparación pausada por falta de espacio o disco no disponible.', { free: freeBytes ?? undefined });
        else if (active || next) record('disk', 'info', 'La cola de preparación vuelve a tener espacio disponible.');
    }
    if (active) {
        if (active.cancelled) return;
        const { child, job } = active;
        if ((nodesPaused() || !nodePolicy('principal').enabled) && child && !active.interrupted) {
            active.interrupted = true;
            child.kill('SIGKILL');
            return;
        }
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
    // Give available auxiliary nodes the first opportunity to claim queued work.
    const remoteAvailable = [...nodes.values()].some(node =>
        Date.now() - node.seen < nodeTimeout && nodeEligible(node) &&
        ![...remoteLeases.values()].some(lease => lease.nodeId === node.id));
    if (nodesPaused() || !nodePolicy('principal').enabled || claimingRemote || remoteAvailable) return;
    if (busy || !next || !storageCheckedAt || freeBytes === null ||
        freeBytes < (storageBlockedJob?.id === next.id ? storageBlockedJob.requiredBytes : minimumFreeBytes)) return;
    storageBlockedJob = undefined;
    const job = next;
    job.state = 'running'; job.nodeId = 'principal'; job.lastNodeId = 'principal';
    const task = active = { job, phase: 'inspect' };
    void prepare(job, task).then(result => {
        if (task.cancelled) return;
        job.state = result;
        delete job.nodeId;
        if (result === 'ready') { job.completedBy = 'principal'; job.finishedAt = Date.now(); }
        job.progress = result === 'ready' ? 100 : 0;
        if (result === 'ready' && task.published) record('nehli', 'info', 'Copia de vídeo preparada.');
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
        delete job.nodeId;
        job.finishedAt = Date.now();
        job.progress = 0;
        job.failureReason = failureReason(error, task);
        record('nehli', 'error', job.failureReason);
    }).finally(() => {
        active = undefined;
        try { persist(); }
        catch { console.error('Preparación de vídeo: no se pudo guardar la cola.'); }
    });
}

async function cleanAbandonedParts() {
    try {
        confirmMounted(directory);
        const entries = await fs.promises.readdir(directory);
        for (const entry of entries) {
            const match = /^[a-f0-9]{64}\.mp4\.([a-f0-9-]{36})\.partial$/.exec(entry);
            if (match && !remoteLeases.has(match[1])) await fs.promises.rm(path.join(directory, entry), { force: true });
        }
    } catch {}
}
function start(resolveVideo) {
    void cleanAbandonedParts();
    inspect = resolveVideo;
    setInterval(sync, 500).unref();
    for (const signal of ['SIGINT', 'SIGTERM']) {
        process.once(signal, () => {
            active?.child?.kill('SIGKILL');
            process.kill(process.pid, signal);
        });
    }
}

module.exports = { pollNode, nodeStatus, updateNode, pauseNodes, remoteInput, acceptRemote, appendRemote, completeRemote, enqueue, enqueueVideos, enqueueNext, setAutoNext, retry, cancel, state, prepared, playback, start, removeCopy, clearHistory, copies, currentCopy, replacement, storageLocation, changeLocation, watchedCopies, cleanWatched, blocked, updateOrder };
