const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const { playbackBusy } = require('./metadataCache');

const directory = path.resolve(process.env.VIDEO_PREPARATION_FOLDER || path.join(os.homedir(), '.local', 'share', 'nehli', 'prepared-video'));
const journal = path.join(directory, 'queue.json');
const leases = new Map();
let active;
let inspect;
let jobs = [];
try {
    jobs = JSON.parse(fs.readFileSync(journal, 'utf8')).map(job =>
        ['running', 'paused'].includes(job.state) ? { ...job, state: 'queued', progress: 0 } : job);
} catch (error) {
    if (error.code !== 'ENOENT') console.error('Preparación de vídeo: no se pudo leer la cola.');
}

function persist() {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temporary = journal + '.' + randomUUID();
    try {
        fs.writeFileSync(temporary, JSON.stringify(jobs), { mode: 0o600 });
        fs.renameSync(temporary, journal);
    } finally {
        if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
    }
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

async function prepared(file) {
    const filename = output(file);
    const stat = await fs.promises.stat(filename).catch(() => undefined);
    if (stat?.isFile() && stat.size > 0) return { filename, version: stat.mtimeMs + ':' + stat.size };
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

function state() {
    return { pausedForPlayback: blocked(), jobs: jobs.map(({ path: _path, ...job }) => job) };
}

async function prepare(job, task) {
    const { file, media, args } = await inspect(job.path);
    if (task.cancelled) return;
    if (media.directPlay || await prepared(file)) return 'ready';
    if (task.cancelled || blocked()) return 'queued';
    const target = output(file);
    const temporary = target + '.partial';
    await fs.promises.rm(temporary, { force: true });
    if (task.cancelled || blocked()) return 'queued';
    try {
        await new Promise((resolve, reject) => {
            const child = spawn(process.env.FFMPEG_PATH || 'ffmpeg', [...args, '-f', 'mp4', temporary],
                { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
            task.child = child;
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
        fs.renameSync(temporary, target);
        task.published = true;
        return 'ready';
    } finally {
        await fs.promises.rm(temporary, { force: true }).catch(() => {});
    }
}

function sync() {
    const busy = blocked();
    if (active) {
        if (active.cancelled) return;
        const { child, job } = active;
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
    if (busy) return;
    const job = jobs.find(item => item.state === 'queued');
    if (!job) return;
    job.state = 'running';
    const task = active = { job };
    void prepare(job, task).then(result => {
        if (task.cancelled) return;
        job.state = result;
        job.progress = result === 'ready' ? 100 : 0;
    }).catch(() => {
        if (task.cancelled) return;
        job.state = 'failed';
        job.progress = 0;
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

module.exports = { enqueue, cancel, state, prepared, playback, start };
