const { open, readFile, realpath } = require('node:fs/promises');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { homedir } = require('node:os');
const path = require('node:path');
const { importEvents } = require('./activityLog');
const { locations } = require('./activityStorage');

const run = promisify(execFile);
const windowMs = 10 * 60_000;
const tailBytes = 128 * 1024;
const previousDisks = new Map();

async function tail(file) {
    const handle = await open(file, 'r');
    try {
        const { size } = await handle.stat();
        const length = Math.min(tailBytes, size);
        const bytes = Buffer.alloc(length);
        const { bytesRead } = await handle.read(bytes, 0, length, size - length);
        const lines = bytes.toString('utf8', 0, bytesRead).split('\n');
        if (size > length) lines.shift();
        lines.pop(); // The daemon may still be writing the final line.
        return lines;
    } finally { await handle.close(); }
}

function pm2Events(lines, app, now) {
    const events = [];
    for (const line of lines) {
        const match = /^(\S+): PM2 (?:log|error|warn): (.*)$/.exec(line);
        if (!match) continue;
        const timestamp = Date.parse(match[1]);
        if (!Number.isFinite(timestamp) || timestamp < now - windowMs || timestamp > now) continue;
        const body = match[2];
        const prefix = 'App [' + app + ':';
        let message;
        let level = 'info';
        if (body.startsWith('--- New PM2 Daemon started')) message = 'PM2 inició su servicio.';
        else if (body === 'PM2 successfully stopped') message = 'PM2 detuvo su servicio.';
        else if (body.startsWith(prefix) || body.startsWith('Script ')) {
            const exit = body.startsWith(prefix) && /\] exited with code \[(\d+)\] via signal \[([A-Z]+)\]/.exec(body);
            if (exit) {
                const expected = exit[1] === '0' && ['SIGINT', 'SIGTERM'].includes(exit[2]);
                level = expected ? 'info' : 'error';
                message = 'Nehli se detuvo · código ' + exit[1] + ' · ' + exit[2];
            } else if (body.startsWith(prefix) && /\] starting in /.test(body)) message = 'PM2 está iniciando Nehli.';
            else if (body.startsWith(prefix) && /\] online$/.test(body)) message = 'Nehli está en línea en PM2.';
            else if (body.startsWith(prefix) && /\] (?:errored|failed to start)\b/i.test(body)) {
                level = 'error';
                message = 'PM2 no pudo iniciar Nehli.';
            } else if (body.startsWith('Script ') && /\b(?:too many unstable restarts|too many restarts)\b/i.test(body) &&
                body.includes(path.resolve(__dirname, '../app.js'))) {
                level = 'error';
                message = 'PM2 detuvo Nehli tras varios reinicios fallidos.';
            }
        }
        if (message) events.push({ key: 'pm2:' + line, category: 'pm2', at: timestamp, level, message });
    }
    return events;
}

function mountedDisks(contents) {
    return contents.split('\n').flatMap(line => {
        const [mount, filesystem] = line.split(' - ');
        const target = mount.split(' ')[4]?.replace(/\\([0-7]{3})/g, (_, code) => String.fromCharCode(parseInt(code, 8)));
        const source = filesystem?.split(' ')[1];
        return target && /^\/dev\/[\w-]+(?:\/[\w-]+)*$/.test(source ?? '') ? [{ target, source }] : [];
    }).sort((a, b) => b.target.length - a.target.length);
}

async function trackedDisks() {
    const mounts = mountedDisks(await readFile('/proc/self/mountinfo', 'utf8'));
    const devices = await Promise.all(locations().map(async ([name, directory]) => {
        const mount = mounts.find(item => directory === item.target || directory.startsWith(item.target === '/' ? '/' : item.target + '/'));
        // Keep the last known block device if a removable mount just disappeared.
        if (mount?.target === '/' && /^\/(?:media|mnt)\//.test(directory)) return previousDisks.get(name);
        if (!mount) return undefined;
        const source = await realpath(mount.source).catch(() => mount.source);
        const device = path.basename(source);
        const sysPath = await realpath('/sys/class/block/' + device).catch(() => '');
        const usb = sysPath.split('/').findLast(part => /^\d+-\d+(?:\.\d+)*$/.test(part));
        const parent = /\/block\/([^/]+)/.exec(sysPath)?.[1];
        const disk = { name, device, parent, usb };
        previousDisks.set(name, disk);
        return disk;
    }));
    return devices.filter(Boolean);
}

function kernelEvent(row, disks) {
    const message = row.MESSAGE;
    if (typeof message !== 'string' || typeof row.__CURSOR !== 'string') return;
    const at = Number(row.__REALTIME_TIMESTAMP) / 1000;
    if (!Number.isFinite(at) || at <= 0) return;
    const tokens = new Set(message.split(/[^A-Za-z0-9_.-]+/));
    const usb = /^usb (\d+-\d+(?:\.\d+)*):/.exec(message)?.[1];
    const disconnect = Boolean(usb && /\bUSB disconnect\b/i.test(message));
    const ioError = /\b(?:I\/O error|buffer I\/O|filesystem error|remounting filesystem read-only|EXT4-fs error|FAT-fs error|BTRFS error|ntfs3:.*(?:error|failed))\b/i.test(message);
    const reset = Boolean(usb && /\breset .*USB device\b/i.test(message));
    if (!disconnect && !ioError && !reset) return;
    const affected = disks.filter(disk => usb ? disk.usb === usb :
        tokens.has(disk.device) || (disk.parent && tokens.has(disk.parent)));
    if (!affected.length) return;
    const description = disconnect ? 'El sistema detectó una desconexión USB' : reset ? 'El sistema reinició la conexión USB' : 'El sistema detectó un error de disco';
    return { key: 'kernel:' + row.__CURSOR, category: 'system', at, level: ioError ? 'error' : 'warning',
        message: description + ' · ' + affected.map(item => item.name).join(', ') };
}

async function kernelEvents() {
    const devices = await trackedDisks();
    const { stdout } = await run('journalctl', [
        '-k', '--since', '10 minutes ago', '-n', '500', '--no-pager', '-o', 'json',
        '--output-fields=MESSAGE'
    ], { timeout: 5000, maxBuffer: 1024 * 1024, env: { ...process.env, LC_ALL: 'C' } });
    return stdout.split('\n').flatMap(line => {
        try {
            const event = kernelEvent(JSON.parse(line), devices);
            return event ? [event] : [];
        } catch { return []; }
    });
}

async function bootEvents() {
    const [identifier, stats] = await Promise.all([
        readFile('/proc/sys/kernel/random/boot_id', 'utf8'), readFile('/proc/stat', 'utf8')
    ]);
    const at = Number(/^btime (\d+)$/m.exec(stats)?.[1]) * 1000;
    return at > 0 ? [{ key: 'boot:' + identifier.trim(), category: 'system', at, level: 'info',
        message: 'El servidor arrancó.' }] : [];
}

function start() {
    if (process.platform !== 'linux') return;
    let running = false;
    const tick = async () => {
        if (running) return;
        running = true;
        try {
            const app = process.env.NEHLI_PM2_NAME || 'Nehli-backend';
            const pm2File = path.join(process.env.PM2_HOME || path.join(homedir(), '.pm2'), 'pm2.log');
            const sources = await Promise.allSettled([
                tail(pm2File).then(lines => pm2Events(lines, app, Date.now())),
                kernelEvents(),
                bootEvents()
            ]);
            await importEvents(sources.flatMap(result => result.status === 'fulfilled' ? result.value : []));
        } finally { running = false; }
    };
    const poll = () => void tick().catch(() => {});
    poll();
    setInterval(poll, 30_000).unref();
}

module.exports = { start, pm2Events, mountedDisks, kernelEvent };
