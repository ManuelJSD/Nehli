const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const run = require('node:util').promisify(execFile);

let activeVideo = 0;
let cachedStorage;
let expires = 0;
let cachedHardware;
let hardwareExpires = 0;

function cpuTimes() {
    const cores = os.cpus();
    return cores.reduce(({ idle, total, count }, { times }) => ({
        idle: idle + times.idle,
        total: total + Object.values(times).reduce((sum, time) => sum + time, 0),
        count: count + 1
    }), { idle: 0, total: 0, count: 0 });
}

async function cpuUsage() {
    const first = cpuTimes();
    await delay(250);
    const last = cpuTimes();
    const total = last.total - first.total;
    const idle = last.idle - first.idle;
    return {
        cores: last.count,
        percent: first.count === last.count && total > 0 && idle >= 0 && idle <= total
            ? Math.round((total - idle) * 100 / total) : null
    };
}

async function memory() {
    const total = os.totalmem();
    const info = await fs.readFile('/proc/meminfo', 'utf8').catch(() => '');
    const availableKb = info.match(/^MemAvailable:\s+(\d+)\s+kB/m);
    const available = Math.min(total, availableKb ? Number(availableKb[1]) * 1024 : os.freemem());
    const used = total - available;
    return { total, available, used, percent: total > 0 ? Math.round(100 * used / total) : null };
}

async function cpuTemperature() {
    const directory = '/sys/class/thermal';
    const zones = await fs.readdir(directory).catch(() => []);
    for (const zone of zones.filter(name => /^thermal_zone\d+$/.test(name))) {
        const sensor = path.join(directory, zone);
        const type = await fs.readFile(path.join(sensor, 'type'), 'utf8').catch(() => '');
        if (!/^(?:cpu[-_]?thermal|x86_pkg_temp|cpu[-_]?thermal\d+|soc[-_]?thermal)$/i.test(type.trim())) continue;
        const raw = await fs.readFile(path.join(sensor, 'temp'), 'utf8').catch(() => '');
        if (!/^-?\d+$/.test(raw.trim())) continue;
        const celsius = Number(raw) / 1000;
        if (celsius >= -40 && celsius <= 150) return Math.round(celsius * 10) / 10;
    }
    return null;
}

function hardware() {
    if (cachedHardware && Date.now() < hardwareExpires) return cachedHardware;
    hardwareExpires = Date.now() + 2000;
    cachedHardware = Promise.all([cpuUsage(), memory(), cpuTemperature()])
        .then(([cpu, ram, temperature]) => ({ cpu, ram, temperature }));
    return cachedHardware;
}

async function disk(directory) {
    try {
        if (fs.statfs) {
            const { bsize, blocks, bavail } = await fs.statfs(directory);
            return { total: blocks * bsize, free: bavail * bsize };
        }
        const { stdout } = await run('df', ['-Pk', directory], { timeout: 2500, maxBuffer: 8192 });
        const fields = stdout.trim().split('\n').at(-1).match(/^.+?\s+(\d+)\s+\d+\s+(\d+)\s+\d+%\s/);
        return fields ? { total: Number(fields[1]) * 1024, free: Number(fields[2]) * 1024 } : null;
    } catch { return null; }
}

async function cacheSize(directory) {
    try {
        const entries = await fs.readdir(directory, { withFileTypes: true });
        let bytes = 0;
        for (const entry of entries) {
            if (entry.isFile()) {
                const stat = await fs.lstat(path.join(directory, entry.name)).catch(err => {
                    if (err.code !== 'ENOENT') throw err;
                });
                if (stat?.isFile()) bytes += stat.size;
            }
        }
        return bytes;
    } catch (err) { return err.code === 'ENOENT' ? 0 : null; }
}

function storage() {
    if (cachedStorage && Date.now() < expires) return cachedStorage;
    expires = Date.now() + 30_000;
    const homeCache = path.join(os.homedir(), '.cache');
    cachedStorage = Promise.all([
        disk(path.resolve(process.env.VIDEO_FOLDER || './videos')),
        disk(path.resolve(process.env.MUSIC_FOLDER || './musica')),
        cacheSize(path.resolve(process.env.SEGMENT_CACHE_FOLDER || path.join(homeCache, 'nehli-segments'))),
        cacheSize(path.resolve(process.env.METADATA_CACHE_FOLDER || path.join(homeCache, 'nehli-metadata'))),
        cacheSize(path.resolve(process.env.CATALOG_INDEX_FOLDER || path.join(homeCache, 'nehli-index')))
    ]).then(([video, music, segments, metadata, index]) => ({
        disks: { video, music }, caches: { segments, metadata, index }
    }));
    return cachedStorage;
}

async function duringVideoConversion(work) {
    activeVideo++;
    try { return await work(); }
    finally { activeVideo--; }
}

module.exports = { disk, storage, hardware, duringVideoConversion, videoConversions: () => activeVideo };
