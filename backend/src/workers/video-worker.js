'use strict';
// Standalone Node.js worker. All conversion inputs and destinations come from Nehli.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const execute = promisify(execFile);
const env = process.env;
let base = (env.NEHLI_URL || 'http://192.168.1.12:3000').replace(/\/$/, '');
const detectedId = (process.arch.startsWith('arm') ? 'pi-' : 'pc-') +
    os.hostname().toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 40);
const id = env.NEHLI_NODE_ID || detectedId;
let name = env.NEHLI_NODE_NAME || os.hostname();
const ffmpeg = env.FFMPEG_PATH || 'ffmpeg';
const ffprobe = env.FFPROBE_PATH || 'ffprobe';
const availableCores = os.availableParallelism?.() || os.cpus().length;
const threads = Math.max(1, Math.min(16, Number(env.NEHLI_THREADS) || Math.floor(availableCores / 2)));
const workRoot = path.resolve(env.NEHLI_WORK_DIR || path.join(os.tmpdir(), 'nehli-worker'));
const endpoint = () => '/api/preparation/nodes/' + encodeURIComponent(id);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let token;
let encoder = 'libx264';
let currentEncoder;
let hardwareCooldownUntil = 0;
let gpuName = '';
const effectiveEncoder = () => Date.now() < hardwareCooldownUntil ? 'libx264' : encoder;
let previousCpu;

async function login() {
    if (!env.NEHLI_USERNAME || !env.NEHLI_PASSWORD) throw new Error('Configura NEHLI_USERNAME y NEHLI_PASSWORD.');
    const response = await fetch(base + '/api/auth/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: env.NEHLI_USERNAME, password: env.NEHLI_PASSWORD, remember: false })
    });
    if (!response.ok) throw new Error('No se pudo iniciar sesión en Nehli.');
    token = (await response.json()).data.token;
}
async function request(route, options = {}) {
    const response = await fetch(base + endpoint() + route, {
        ...options, headers: { ...options.headers, Authorization: 'Bearer ' + token }
    });
    if (response.status === 401) token = undefined;
    if (!response.ok) throw new Error('Nehli respondió ' + response.status + '.');
    return response;
}
async function detectEncoder() {
    const candidates = process.arch.startsWith('arm') ? ['h264_v4l2m2m'] : ['h264_nvenc'];
    for (const candidate of candidates) {
        try {
            await execute(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=size=128x128:rate=25',
                '-frames:v', '3', '-c:v', candidate, '-f', 'null', '-'], { timeout: 10000, windowsHide: true });
            return candidate;
        } catch {}
    }
    await execute(ffmpeg, ['-version'], { timeout: 10000, windowsHide: true });
    return 'libx264';
}
function cpuLoad() {
    const totals = os.cpus().reduce((sum, cpu) => {
        sum.total += Object.values(cpu.times).reduce((a, b) => a + b, 0);
        sum.idle += cpu.times.idle;
        return sum;
    }, { total: 0, idle: 0 });
    const old = previousCpu;
    previousCpu = totals;
    return old && totals.total > old.total
        ? Math.max(0, Math.min(100, Math.round(100 * (1 - (totals.idle - old.idle) / (totals.total - old.total))))) : null;
}
async function gpuLoad() {
    if (encoder !== 'h264_nvenc') return null;
    try {
        const { stdout } = await execute('nvidia-smi', ['--query-gpu=utilization.gpu', '--format=csv,noheader,nounits'],
            { timeout: 2500, windowsHide: true });
        const value = Number(stdout.trim().split(/\s+/)[0]);
        return Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : null;
    } catch { return null; }
}
async function diskFree() {
    try {
        await fs.promises.mkdir(workRoot, { recursive: true });
        const stat = await fs.promises.statfs(workRoot);
        return stat.bavail * stat.bsize;
    } catch { return null; }
}
async function temperature() {
    try {
        const value = Number((await fs.promises.readFile('/sys/class/thermal/thermal_zone0/temp', 'utf8')).trim()) / 1000;
        return Number.isFinite(value) && value >= 0 && value <= 120 ? value : null;
    } catch { return null; }
}
async function poll(extra = {}) {
    if (!token) await login();
    const report = { name, encoder: currentEncoder || effectiveEncoder(), availableEncoder: effectiveEncoder(),
        speed: extra.phase === 'convert' ? extra.speed : undefined, cpu: cpuLoad(), gpu: await gpuLoad(),
        cores: os.availableParallelism?.() || os.cpus().length, platform: process.platform,
        cpuModel: os.cpus()[0]?.model || '', gpuName, memoryTotal: os.totalmem(),
        memoryFree: os.freemem(), diskFree: await diskFree(), temperature: await temperature(), ...extra };
    return (await request('/poll', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(report) })).json();
}
async function probe(filename) {
    const { stdout } = await execute(ffprobe, ['-v', 'error', '-show_streams', '-of', 'json', filename],
        { timeout: 30000, maxBuffer: 1024 * 1024, windowsHide: true });
    const video = JSON.parse(stdout).streams.find(stream => stream.codec_type === 'video' && !stream.disposition?.attached_pic);
    if (!video) throw new Error('El original no contiene vídeo.');
    return video;
}
function convert(input, output, video, selected, signal, progress, duration, policy = {}, copyVideo = false) {
    progress.speed = undefined;
    const startedAt = Date.now();
    let encodedUs = 0;
    const threadCount = Math.max(1, Math.min(16, Number(policy.threads) || threads));
    const quality = Math.max(18, Math.min(30, Number(policy.quality) || 22));
    const copy = copyVideo && video.codec_name === 'h264' && video.pix_fmt === 'yuv420p' && video.width <= 1920 && video.height <= 1080;
    const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-progress', 'pipe:1',
        '-threads', String(threadCount), '-i', input, '-map', '0:' + video.index, '-map', '0:a?'];
    if (copy) args.push('-c:v', 'copy');
    else {
        args.push('-filter_threads', '1', '-vf', "scale=w='min(1920,iw)':h='min(1080,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2");
        if (selected === 'h264_nvenc') args.push('-c:v', selected, '-preset', 'p4', '-cq', String(quality), '-b:v', '0');
        else if (selected === 'h264_v4l2m2m') args.push('-c:v', selected, '-b:v', '8M');
        else args.push('-c:v', 'libx264', '-threads:v', String(threadCount), '-preset', 'veryfast', '-crf', String(quality));
        args.push('-pix_fmt', 'yuv420p', '-g', '50', '-force_key_frames', 'expr:gte(t,n_forced*2)');
    }
    args.push('-c:a', 'aac', '-ac', '2', '-b:a', '128k', '-movflags', '+faststart', output);
    return new Promise((resolve, reject) => {
        const child = spawn(ffmpeg, args, { windowsHide: true, signal, stdio: ['ignore', 'pipe', 'pipe'] });
        let pending = '', errorText = '';
        child.stdout.setEncoding('utf8').on('data', chunk => {
            const lines = (pending + chunk).split('\n'); pending = lines.pop();
            for (const line of lines) {
                const speed = /^speed=\s*([\d.]+)x/.exec(line);
                if (speed) progress.speed = Number(speed[1]);
                const match = /^out_time_us=(\d+)/.exec(line);
                if (match) encodedUs = Math.max(encodedUs, Number(match[1]));
                if (match && duration) progress.value = Math.max(progress.value, Math.min(95, 5 + Math.floor(Number(match[1]) / 10000 / duration * 0.9)));
            }
        });
        child.stderr.setEncoding('utf8').on('data', chunk => { errorText = (errorText + chunk).slice(-2000); });
        child.once('error', reject);
        child.once('close', code => {
            if (code !== 0) return reject(new Error(errorText || 'FFmpeg no terminó correctamente.'));
            const elapsed = (Date.now() - startedAt) / 1000;
            if (!progress.speed && elapsed > 0 && encodedUs > 0) progress.speed = encodedUs / 1000000 / elapsed;
            resolve();
        });
    });
}
async function runJob(job) {
    const controller = new AbortController();
    const progress = { value: 0, phase: 'download' };
    let stopped = false, beatBusy = false, lastContact = Date.now();
    const beat = setInterval(async () => {
        if (beatBusy) return;
        beatBusy = true;
        try {
            const response = await poll({ leaseId: job.leaseId, progress: progress.value, phase: progress.phase, speed: progress.phase === 'convert' && Number.isFinite(progress.speed) && progress.speed > 0 ? progress.speed : undefined });
            lastContact = Date.now();
            if (response.action !== 'continue') { stopped = true; controller.abort(); }
        } catch {
            if (Date.now() - lastContact > 30000) { stopped = true; controller.abort(); }
        } finally { beatBusy = false; }
    }, 5000);
    let folder;
    try {
        await fs.promises.mkdir(workRoot, { recursive: true });
        folder = await fs.promises.mkdtemp(path.join(workRoot, 'job-'));
        const input = path.join(folder, 'input.bin'), output = path.join(folder, 'output.mp4');
        const response = await request('/jobs/' + job.leaseId + '/input', { signal: controller.signal });
        const total = Number(response.headers.get('content-length'));
        let received = 0;
        const meter = new Transform({ transform(chunk, _encoding, callback) {
            received += chunk.length;
            if (total > 0) progress.value = Math.min(5, Math.floor(received / total * 5));
            callback(null, chunk);
        } });
        await pipeline(Readable.fromWeb(response.body), meter, fs.createWriteStream(input), { signal: controller.signal });
        const video = await probe(input);
        progress.phase = 'convert';
        currentEncoder = job.policy?.encoderMode === 'cpu' ? 'libx264' : effectiveEncoder();
        try { await convert(input, output, video, currentEncoder, controller.signal, progress, job.duration, job.policy, job.copyVideo); }
        catch (error) {
            if (controller.signal.aborted || currentEncoder === 'libx264' || job.policy?.encoderMode === 'hardware') throw error;
            await fs.promises.rm(output, { force: true });
            progress.value = 0;
            progress.speed = undefined;
            hardwareCooldownUntil = Date.now() + 10 * 60 * 1000;
            currentEncoder = 'libx264';
            await convert(input, output, video, currentEncoder, controller.signal, progress, job.duration, job.policy, job.copyVideo);
        }
        // A short conversion can finish between two heartbeats. Report its final speed now.
        if (!job.copyVideo && Number.isFinite(progress.speed) && progress.speed > 0) {
            try { await poll({ leaseId: job.leaseId, progress: progress.value, phase: 'convert', speed: progress.speed }); }
            catch { /* The upload will report a lost assignment if necessary. */ }
        }
        progress.phase = 'upload'; progress.value = 98;
        const stat = await fs.promises.stat(output);
        const chunkSize = 16 * 1024 ** 2;
        let part = 0;
        for (let start = 0; start < stat.size; start += chunkSize) {
            const end = Math.min(stat.size - 1, start + chunkSize - 1);
            await request('/jobs/' + job.leaseId + '/output/parts/' + part, {
                method: 'PUT', headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(end - start + 1) },
                body: fs.createReadStream(output, { start, end }), duplex: 'half', signal: controller.signal
            });
            part++;
        }
        await request('/jobs/' + job.leaseId + '/output/complete', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ parts: part, bytes: stat.size }), signal: controller.signal
        });
        console.log('Copia preparada:', job.name);
    } catch (error) {
        if (!stopped && !controller.signal.aborted) {
            console.error('Conversión fallida:', error.message);
            try { await poll({ leaseId: job.leaseId, failure: ('El nodo no pudo completar la conversión. ' + error.message).slice(0, 300) }); } catch {}
        }
    } finally {
        clearInterval(beat);
        currentEncoder = undefined;
        if (folder) await fs.promises.rm(folder, { recursive: true, force: true }).catch(() => {});
    }
}
async function configure() {
    if (!process.stdin.isTTY || !process.stdout.isTTY) return;
    if (env.NEHLI_URL && env.NEHLI_USERNAME && env.NEHLI_PASSWORD) return;
    const readline = require('node:readline/promises');
    const { Writable } = require('node:stream');
    let muted = false;
    const output = new Writable({ write(chunk, _encoding, callback) {
        if (!muted) process.stdout.write(chunk);
        callback();
    } });
    const input = readline.createInterface({ input: process.stdin, output, terminal: true });
    try {
        if (!env.NEHLI_URL) base = (await input.question('Dirección de Nehli [' + base + ']: ') || base).replace(/\/$/, '');
        console.log('Identificador automático:', id);
        name = env.NEHLI_NODE_NAME || os.hostname();
        if (!env.NEHLI_USERNAME) env.NEHLI_USERNAME = await input.question('Usuario de Nehli: ');
        if (!env.NEHLI_PASSWORD) {
            process.stdout.write('Contraseña de Nehli: ');
            muted = true;
            try { env.NEHLI_PASSWORD = await input.question(''); }
            finally { muted = false; process.stdout.write('\n'); }
        }
    } finally { input.close(); }
}
async function main() {
    await configure();
    encoder = await detectEncoder();
    if (encoder === 'h264_nvenc') {
        try {
            const { stdout } = await execute('nvidia-smi', ['--query-gpu=name', '--format=csv,noheader'],
                { timeout: 2500, windowsHide: true });
            gpuName = stdout.split('\n')[0].trim();
        } catch {}
    }
    console.log('Nodo Nehli:', id, '· Encoder:', encoder);
    for (;;) {
        try {
            if (!token) await login();
            const job = await poll();
            if (job.action === 'convert') await runJob(job);
        } catch (error) {
            console.error('Nodo Nehli:', error.message);
        }
        await sleep(5000);
    }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
