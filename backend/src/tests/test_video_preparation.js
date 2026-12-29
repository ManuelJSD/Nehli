const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createHash } = require('node:crypto');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { parseConversionSpeed, averageConversionSpeed } = require('../utils/conversionSpeed');

test('FFmpeg speed accepts padded values and ignores unavailable or invalid samples', () => {
    assert.equal(parseConversionSpeed('speed=  1.25x\r'), 1.25);
    assert.equal(parseConversionSpeed('speed=0.07x'), 0.07);
    assert.equal(parseConversionSpeed('speed=N/A'), null);
    assert.equal(parseConversionSpeed('speed=0x'), null);
    assert.equal(averageConversionSpeed(null, 2), 2);
    assert.equal(averageConversionSpeed(2, 4), 2.5999999999999996);
    assert.equal(averageConversionSpeed(2, NaN), 2);
});

const source = fs.readFileSync(require.resolve('../utils/videoPreparation'), 'utf8');

test('preparation encoding uses the detected encoder and bounds CPU threads', () => {
    const { preparationVideoEncoders } = require('../utils/videoEncoding');
    const options = { platform: 'linux', arch: 'arm', cores: 4 };
    const encoders = preparationVideoEncoders(false, { ...options, encoder: { name: 'h264_v4l2m2m', hardware: true } });
    assert.ok(encoders.hardware.includes('h264_v4l2m2m'));
    assert.deepEqual(encoders.inputArgs, []);
    assert.ok(encoders.cpu.includes('libx264'));
    assert.equal(encoders.cpu[encoders.cpu.indexOf('-threads:v') + 1], '4');
    const cpuOnly = preparationVideoEncoders(false, { ...options, encoder: { name: 'libx264', hardware: false } });
    assert.equal(cpuOnly.hardware, undefined);
    const vaapi = preparationVideoEncoders(false, { ...options, encoder: { name: 'h264_vaapi', hardware: true, device: '/dev/dri/renderD129' } });
    assert.deepEqual(vaapi.inputArgs, ['-vaapi_device', '/dev/dri/renderD129']);
    assert.ok(vaapi.hardware.some(arg => arg.includes('format=nv12,hwupload')));
    assert.deepEqual(preparationVideoEncoders(true, options).cpu, ['-c:v', 'copy']);
});

test('a failed hardware conversion retries with CPU before publishing', async t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nehli-encoder-test-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const attempts = [];
    let tick;
    const fakeFs = { ...fs, promises: { ...fs.promises, statfs: async () => ({ bavail: 20 * 1024 ** 3, bsize: 1 }) } };
    const queue = loadQueue({
        'node:fs': fakeFs,
        './metadataCache': { playbackBusy: () => false },
        'node:child_process': {
            spawn(command, args) {
                const child = new EventEmitter();
                child.stdout = new EventEmitter();
                child.stderr = new EventEmitter();
                child.stdout.setEncoding = () => child.stdout;
                child.stderr.setEncoding = () => child.stderr;
                attempts.push(args[0]);
                setImmediate(() => {
                    if (args[0] === 'cpu') fs.writeFileSync(args.at(-1), 'prepared');
                    child.emit('close', args[0] === 'cpu' ? 0 : 1);
                });
                return child;
            }
        }
    }, {
        process: { platform: process.platform, env: {
            VIDEO_PREPARATION_FOLDER: root, VIDEO_PREPARATION_SETTINGS_FILE: path.join(root, 'settings.json')
        }, once() {} },
        setInterval(fn) { tick = fn; return { unref() {} }; }
    });
    const input = path.join(root, 'input.mkv');
    fs.writeFileSync(input, 'source');
    queue.start(async () => ({
        file: { filename: input, version: '1' }, media: { duration: 60 },
        args: ['cpu'], hardwareArgs: ['hardware']
    }));
    queue.enqueue([{ path: 'test' }]);
    for (let i = 0; i < 100; i++) {
        await new Promise(resolve => setTimeout(resolve, 10));
        tick();
        if ((await queue.state()).jobs[0].state === 'ready') break;
    }
    assert.deepEqual(attempts, ['hardware', 'cpu'], JSON.stringify(await queue.state()));
    assert.equal((await queue.state()).jobs[0].state, 'ready');
});

function loadQueue(dependencies, globals = {}) {
    const module = { exports: {} };
    dependencies = { './activityLog': { record() {} }, './videoOriginalReplacement': require('../utils/videoOriginalReplacement'),
        './conversionSpeed': require('../utils/conversionSpeed'), ...dependencies };
    vm.runInNewContext(source, {
        module, console, process, ...globals,
        require: name => Object.hasOwn(dependencies, name) ? dependencies[name] : require(name)
    });
    return module.exports;
}

test('queued jobs can be moved and reprioritized across restarts', async t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nehli-order-test-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const boot = () => loadQueue({ './metadataCache': { playbackBusy: () => false } }, { process: { platform: process.platform, env: {
        VIDEO_PREPARATION_FOLDER: root, VIDEO_PREPARATION_SETTINGS_FILE: path.join(root, 'settings.json')
    } } });
    const queue = boot();
    queue.enqueue([{ path: 'a' }, { path: 'b' }, { path: 'c', automatic: true }]);
    const ordered = async instance => (await instance.state()).jobs.filter(job => job.state === 'queued')
        .sort((a, b) => a.queuePosition - b.queuePosition);
    const [a, b, c] = await ordered(queue);
    queue.updateOrder(c.id, { priority: 'high' });
    assert.deepEqual(Array.from(await ordered(queue), job => job.id), [c.id, a.id, b.id]);
    queue.updateOrder(b.id, { direction: 'up' });
    const restored = await ordered(boot());
    assert.deepEqual(Array.from(restored, job => job.id), [c.id, b.id, a.id]);
    assert.equal(restored[0].priority, 'high');
    assert.throws(() => queue.updateOrder(a.id, { priority: 'invalid' }), /válida/);
});

test('disk reserve pauses jobs and resumes after the volume is available', async () => {
    const GiB = 1024 ** 3;
    let free = 2 * GiB;
    let now = 10000;
    let mounted = true;
    let tick;
    let child;
    let spawnCount = 0;
    const killed = [];
    const readyName = 'a'.repeat(64) + '.mp4';
    const device = entry => (entry === '/media' || !mounted ? 1 : 2);
    const fakeFs = {
        readFileSync: () => '[]',
        mkdirSync() {},
        writeFileSync() {},
        renameSync() {},
        existsSync: () => false,
        statSync: entry => ({ dev: device(entry) }),
        promises: {
            stat: async entry => ({ dev: device(entry), size: entry === '/input.mkv' ? 2 * GiB : 0 }),
            statfs: async () => ({ bavail: free, bsize: 1 }),
            readdir: async () => [readyName, 'unfinished.partial'].map(name => ({ name, isFile: () => true })),
            lstat: async filename => {
                if (!filename.endsWith(readyName)) throw Object.assign(new Error(), { code: 'ENOENT' });
                return { size: 124, isFile: () => true };
            },
            rm: async () => {}
        }
    };
    const queue = loadQueue({
        'node:fs': fakeFs,
        'node:path': path.posix,
        './metadataCache': { playbackBusy: () => false },
        'node:child_process': {
            spawn() {
                spawnCount++;
                const process = new EventEmitter();
                process.stdout = new EventEmitter();
                process.stderr = new EventEmitter();
                process.stdout.setEncoding = () => process.stdout;
                process.stderr.setEncoding = () => process.stderr;
                process.kill = signal => {
                    killed.push(signal);
                    setImmediate(() => process.emit('close', null));
                    return true;
                };
                child = process;
                return process;
            }
        }
    }, {
        Date: { now: () => now },
        process: { platform: 'linux', env: { VIDEO_PREPARATION_FOLDER: '/media/HDD/prepared' }, once() {} },
        setInterval(fn) { tick = fn; return { unref() {} }; }
    });
    queue.start(async () => ({ file: { filename: '/input.mkv', version: '1' }, media: { duration: 60 }, args: [] }));
    queue.enqueue([{ path: 'test', title: 'Test' }]);

    const settled = () => new Promise(resolve => setImmediate(resolve));
    async function advance(bytes) {
        free = bytes;
        now += 3000;
        await queue.state();
        tick();
        await settled();
        return queue.state();
    }

    let state = await advance(2 * GiB);
    assert.equal(state.storage.pause, 'low');
    assert.equal(state.storage.preparedBytes, 124);
    assert.equal(state.storage.preparedCount, 1);
    assert.equal(spawnCount, 0);

    state = await advance(6 * GiB);
    assert.equal(state.storage.pause, 'low');
    assert.equal(state.storage.requiredBytes, 7 * GiB);
    assert.equal(state.jobs[0].state, 'queued');
    assert.equal(spawnCount, 0);

    await advance(8 * GiB);
    assert.equal(spawnCount, 1);
    state = await advance(4 * GiB);
    assert.deepEqual(killed, ['SIGKILL']);
    assert.equal(state.jobs[0].state, 'queued');

    mounted = false;
    state = await advance(8 * GiB);
    assert.equal(state.storage.pause, 'unavailable');
    assert.equal(spawnCount, 1);

    mounted = true;
    await advance(8 * GiB);
    assert.equal(spawnCount, 2);
    child.emit('close', 0);
    await settled();
    assert.equal((await queue.state()).jobs[0].state, 'ready');
});

test('watched cleanup preserves originals and manages copies after changing the destination', async t => {
    const tempRoot = fs.realpathSync(os.tmpdir());
    const root = fs.mkdtempSync(path.join(tempRoot, 'nehli-preparation-test-'));
    t.after(() => {
        if (path.dirname(root) === tempRoot && path.basename(root).startsWith('nehli-preparation-test-')) {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });
    const old = path.join(root, 'old');
    const next = path.join(root, 'new');
    const settingsPath = path.join(root, 'settings', 'destination.json');
    fs.mkdirSync(old);

    const original = key => path.join(root, key + '.mkv');
    async function resolveVideo(key) {
        const filename = original(key);
        const info = await fs.promises.stat(filename);
        return { filename, version: info.mtimeMs + ':' + info.size };
    }

    const jobs = [];
    for (const [id, key] of ['watched', 'unwatched', 'promoted'].entries()) {
        fs.writeFileSync(original(key), key + ' ORIGINAL');
        const video = await resolveVideo(key);
        const copy = createHash('sha256').update(JSON.stringify([video.filename, video.version, 1])).digest('hex') + '.mp4';
        fs.writeFileSync(path.join(old, copy), key + ' COPY');
        jobs.push({ id: String(id), path: key, copy, state: 'ready' });
    }
    fs.writeFileSync(original('promoted') + '.nehli-original', 'BACKUP');
    fs.writeFileSync(path.join(old, 'queue.json'), JSON.stringify(jobs));

    const boot = () => loadQueue({
        './metadataCache': { playbackBusy: () => false }
    }, {
        process: { platform: process.platform, env: {
            VIDEO_PREPARATION_FOLDER: old,
            VIDEO_PREPARATION_SETTINGS_FILE: settingsPath
        } }
    });
    const settings = boot().changeLocation(next);
    assert.equal(settings.directory, next);
    assert.deepEqual([...settings.previousDirectories], [old]);

    const queue = boot();
    assert.equal(queue.storageLocation().directory, next);
    assert.equal((await queue.prepared(await resolveVideo('watched'))).filename, path.join(old, jobs[0].copy));

    const watched = new Set(['watched', 'promoted']);
    const preview = await queue.watchedCopies(watched, resolveVideo);
    assert.deepEqual(Array.from(preview, item => item.id), ['0']);
    assert.ok(fs.existsSync(path.join(old, jobs[0].copy)));
    assert.equal((await queue.watchedCopies(watched, resolveVideo, new Set(['1']))).length, 0);

    queue.playback(1, 'test', true, 1);
    const paused = await queue.cleanWatched(preview, resolveVideo);
    assert.equal(paused.removed, 0);
    assert.equal(paused.reasons.playing, 1);
    assert.ok(fs.existsSync(path.join(old, jobs[0].copy)));
    queue.playback(1, 'test', false, 2);
    const result = await queue.cleanWatched(preview, resolveVideo);
    assert.equal(result.removed, 1);
    assert.ok(result.bytes > 0);
    assert.ok(!fs.existsSync(path.join(old, jobs[0].copy)));
    assert.equal(fs.readFileSync(original('watched'), 'utf8'), 'watched ORIGINAL');
    assert.equal(fs.readFileSync(original('promoted') + '.nehli-original', 'utf8'), 'BACKUP');
    assert.equal((await queue.copies(resolveVideo)).length, 2);
});

test('replacement keeps the original recoverable and requires matching tracks', async t => {
    const { backupName, replaceOriginal } = require('../utils/videoOriginalReplacement');
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'nehli-replacement-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const original = path.join(directory, 'episode.mp4');
    const copy = path.join(directory, 'prepared.mp4');
    const backup = backupName(original);
    fs.writeFileSync(original, 'original');
    fs.writeFileSync(copy, 'prepared');
    const audio = { codec_type: 'audio', codec_name: 'aac', channels: 2, tags: { language: 'spa' } };
    const subtitle = { codec_type: 'subtitle', codec_name: 'mov_text', tags: { language: 'spa' } };
    const media = {
        container: 'mov,mp4', duration: 60, chapters: [],
        streams: [{ codec_type: 'video' }, audio, subtitle], audioStreams: [audio], subtitleStreams: [subtitle]
    };
    const options = {
        job: { path: 'episode', copy: 'prepared.mp4' },
        resolveFile: async () => ({ filename: original, version: '1' }),
        probe: async () => media,
        copyFilename: async () => copy,
        output: () => copy,
        isBusy: () => false,
        isCurrent: () => true,
        persist() { assert.fail('Copy identity is already stored'); }
    };
    const blocked = await replaceOriginal({
        ...options,
        action: 'replace',
        probe: async file => file.filename === original ? media : { ...media, subtitleStreams: [] }
    });
    assert.equal(blocked.state, 'blocked');
    assert.equal(fs.existsSync(backup), false);
    assert.deepEqual(await replaceOriginal({ ...options, action: 'replace' }), {
        state: 'replaced', audio: 1, subtitles: 1
    });
    assert.equal(fs.readFileSync(original, 'utf8'), 'prepared');
    assert.equal(fs.readFileSync(backup, 'utf8'), 'original');

    const denied = Object.assign(new Error('rename failed'), { code: 'EACCES' });
    const restoreRename = t.mock.method(fs, 'renameSync', () => { throw denied; });
    await assert.rejects(replaceOriginal({ ...options, action: 'restore' }), error => error === denied);
    restoreRename.mock.restore();
    assert.equal(fs.readFileSync(backup, 'utf8'), 'original');
    assert.deepEqual(await replaceOriginal({ ...options, action: 'restore' }), { state: 'restored' });
    assert.equal(fs.readFileSync(original, 'utf8'), 'original');

    const replaceRename = t.mock.method(fs, 'renameSync', () => { throw denied; });
    await assert.rejects(replaceOriginal({ ...options, action: 'replace' }), error => error === denied);
    replaceRename.mock.restore();
    assert.equal(fs.readFileSync(original, 'utf8'), 'original');
    assert.deepEqual(fs.readdirSync(directory).sort(), ['episode.mp4', 'prepared.mp4']);
});

test('automatic preparation is opt-in, persists and limits concurrent or saved copies per title', () => {
    const written = new Map();
    const files = {
        readFileSync(name) {
            if (written.has(name)) return written.get(name);
            throw Object.assign(new Error('Missing fixture'), { code: 'ENOENT' });
        },
        mkdirSync() {},
        writeFileSync(name, data) { written.set(name, data); },
        renameSync(from, to) { written.set(to, written.get(from)); written.delete(from); },
        existsSync: name => written.has(name)
    };
    const dependencies = { 'node:fs': files, './metadataCache': { playbackBusy: () => false } };
    const globals = { process: { platform: 'linux', env: { VIDEO_PREPARATION_FOLDER: '/prepared',
        VIDEO_PREPARATION_SETTINGS_FILE: '/settings.json' } } };
    const entry = { category: 'Series', title: 'Serie', name: 'Episodio', path: 'one' };
    const queue = loadQueue(dependencies, globals);
    assert.equal(queue.enqueueNext(entry), 0);
    assert.equal(queue.setAutoNext(true).autoNext, true);
    assert.equal(queue.enqueueNext(entry), 1);
    assert.equal(queue.enqueueNext(entry), 0);
    assert.equal(queue.enqueueNext({ ...entry, path: 'two' }), 1);
    assert.equal(queue.enqueueNext({ ...entry, path: 'three' }), 0);
    assert.equal(queue.enqueueNext({ ...entry, title: 'Otra serie', path: 'four' }), 1);
    assert.equal(queue.enqueue([{ ...entry, path: 'manual' }]), 1);
    const reloaded = loadQueue(dependencies, globals);
    assert.equal(reloaded.storageLocation().autoNext, true);
    assert.equal(reloaded.enqueueNext({ ...entry, path: 'five' }), 0);
    reloaded.setAutoNext(false);
    assert.equal(loadQueue(dependencies, globals).storageLocation().autoNext, false);
});

function remoteFixture(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nehli-nodes-test-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const fakeFs = { ...fs, promises: { ...fs.promises, statfs: async () => ({ bavail: 30 * 1024 ** 3, bsize: 1 }) } };
    const queue = loadQueue({ 'node:fs': fakeFs }, {
        process: { platform: process.platform, env: {
            VIDEO_PREPARATION_FOLDER: root, VIDEO_PREPARATION_SETTINGS_FILE: path.join(root, 'settings.json')
        }, once() {} },
        setInterval() { return { unref() {} }; }
    });
    const input = path.join(root, 'source.mkv');
    fs.writeFileSync(input, 'source');
    const stat = fs.statSync(input);
    queue.start(async () => ({ file: { filename: input, version: stat.mtimeMs + ':' + stat.size }, media: { duration: 60, directPlay: false } }));
    const report = { cpu: 10, gpu: 10, memoryFree: 1024 ** 3, diskFree: 20 * 1024 ** 3 };
    return { root, input, queue, report };
}

test('observed node speeds survive idle polls and server restarts', async t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nehli-speed-test-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const boot = () => loadQueue({}, { process: { platform: process.platform, env: {
        VIDEO_PREPARATION_FOLDER: root, VIDEO_PREPARATION_SETTINGS_FILE: path.join(root, 'settings.json')
    } } });
    const queue = boot();
    await queue.pollNode('pc-test', { encoder: 'h264_nvenc', phase: 'convert', speed: 2.5, leaseId: 'expired' });
    assert.equal(queue.nodeStatus().find(node => node.id === 'pc-test').speed, 2.5);
    await queue.pollNode('pc-test', { encoder: 'h264_nvenc' });
    assert.equal(queue.nodeStatus().find(node => node.id === 'pc-test').speed, 2.5);
    const restored = boot().nodeStatus().find(node => node.id === 'pc-test');
    assert.equal(restored.speed, 2.5);
    assert.equal(restored.speedEncoder, 'h264_nvenc');
});

test('automatic nodes prefer the faster available encoder and reclaim paused work', async t => {
    const { queue, report } = remoteFixture(t);
    await queue.pollNode('slow', { ...report, encoder: 'libx264' });
    await queue.pollNode('fast', { ...report, encoder: 'h264_nvenc' });
    queue.enqueue([{ path: 'episode', name: 'Episode' }]);
    assert.equal((await queue.pollNode('slow', { ...report, encoder: 'libx264' })).action, 'idle');
    const job = await queue.pollNode('fast', { ...report, encoder: 'h264_nvenc' });
    assert.equal(job.action, 'convert');
    queue.updateNode('fast', { enabled: false });
    assert.equal((await queue.pollNode('fast', { ...report, leaseId: job.leaseId })).action, 'stop');
    assert.equal((await queue.state()).jobs[0].state, 'queued');
});

test('remote output is published only after validation', async t => {
    const { queue, report, root, input } = remoteFixture(t);
    await queue.pollNode('worker', { ...report, encoder: 'h264_nvenc' });
    queue.enqueue([{ path: 'episode' }]);
    const job = await queue.pollNode('worker', { ...report, encoder: 'h264_nvenc' });
    const stream = () => require('node:stream').Readable.from([Buffer.from('prepared')]);
    await assert.rejects(queue.acceptRemote('worker', job.leaseId, stream(),
        async () => ({ video: { codec_name: 'hevc' }, duration: 60 })));
    assert.equal(fs.readdirSync(root).filter(name => name.endsWith('.mp4')).length, 0);
    await queue.acceptRemote('worker', job.leaseId, stream(),
        async () => ({ video: { codec_name: 'h264' }, duration: 60 }));
    assert.equal((await queue.state()).jobs[0].state, 'ready');
    assert.equal(fs.readFileSync(input, 'utf8'), 'source');
});

test('cancelling a remote job invalidates its assignment', async t => {
    const { queue, report } = remoteFixture(t);
    await queue.pollNode('worker', { ...report, encoder: 'libx264' });
    queue.enqueue([{ path: 'episode' }]);
    const job = await queue.pollNode('worker', { ...report, encoder: 'libx264' });
    assert.equal(queue.cancel(job.jobId), 1);
    assert.equal((await queue.pollNode('worker', { ...report, leaseId: job.leaseId })).action, 'stop');
    assert.equal((await queue.state()).jobs[0].state, 'cancelled');
});
test('automatic scheduling uses measured speed when available', async t => {
    const { queue, report } = remoteFixture(t);
    await queue.pollNode('gpu', { ...report, encoder: 'h264_nvenc', speed: 2 });
    await queue.pollNode('cpu', { ...report, encoder: 'libx264', speed: 5 });
    queue.enqueue([{ path: 'episode' }]);
    assert.equal((await queue.pollNode('gpu', { ...report, encoder: 'h264_nvenc' })).action, 'idle');
    assert.equal((await queue.pollNode('cpu', { ...report, encoder: 'libx264' })).action, 'convert');
});

test('automatic workers yield to sustained GPU load and cool down', async t => {
    const { queue, report } = remoteFixture(t);
    await queue.pollNode('gpu', { ...report, encoder: 'h264_nvenc' });
    queue.enqueue([{ path: 'episode' }]);
    const job = await queue.pollNode('gpu', { ...report, encoder: 'h264_nvenc' });
    const busy = { ...report, encoder: 'h264_nvenc', gpu: 95, leaseId: job.leaseId };
    assert.equal((await queue.pollNode('gpu', busy)).action, 'continue');
    assert.equal((await queue.pollNode('gpu', busy)).action, 'continue');
    assert.equal((await queue.pollNode('gpu', busy)).action, 'stop');
    assert.equal((await queue.state()).jobs[0].state, 'queued');
    assert.equal((await queue.pollNode('gpu', { ...report, encoder: 'h264_nvenc' })).action, 'idle');
});
test('chunked uploads require ordered complete parts before publishing', async t => {
    const { queue, report, root } = remoteFixture(t);
    const stream = value => require('node:stream').Readable.from([Buffer.from(value)]);
    await queue.pollNode('worker', { ...report, encoder: 'h264_nvenc' });
    queue.enqueue([{ path: 'episode' }]);
    const job = await queue.pollNode('worker', { ...report, encoder: 'h264_nvenc' });
    await assert.rejects(queue.appendRemote('worker', job.leaseId, 1, stream('bad')));
    await queue.appendRemote('worker', job.leaseId, 0, stream('first'));
    const validate = async () => ({ video: { codec_name: 'h264' }, duration: 60 });
    await assert.rejects(queue.completeRemote('worker', job.leaseId, { parts: 1, bytes: 999 }, validate));
    await queue.appendRemote('worker', job.leaseId, 1, stream('second'));
    await queue.completeRemote('worker', job.leaseId, { parts: 2, bytes: 11 }, validate);
    assert.equal((await queue.state()).jobs[0].state, 'ready');
    const copy = fs.readdirSync(root).find(name => name.endsWith('.mp4'));
    assert.equal(fs.readFileSync(path.join(root, copy), 'utf8'), 'firstsecond');
});
test('global pause stops remote assignments and persists across node updates', async t => {
    const { queue, report } = remoteFixture(t);
    await queue.pollNode('worker', { ...report, encoder: 'h264_nvenc' });
    queue.enqueue([{ path: 'episode' }]);
    const job = await queue.pollNode('worker', { ...report, encoder: 'h264_nvenc' });
    queue.pauseNodes(true);
    assert.equal((await queue.pollNode('worker', { ...report, leaseId: job.leaseId })).action, 'stop');
    assert.equal((await queue.state()).nodesPaused, true);
    assert.equal((await queue.pollNode('worker', report)).action, 'idle');
    queue.pauseNodes(false);
    assert.equal((await queue.pollNode('worker', report)).action, 'convert');
});
test('playback permits enqueue and auxiliary conversion while reserving the principal', async t => {
    const { queue, report } = remoteFixture(t);
    queue.playback(1, 'a'.repeat(32), true, 1);
    assert.equal(queue.enqueue([{ path: 'episode', name: 'Episode' }]), 1);
    assert.equal((await queue.state()).pausedForPlayback, true);
    const assignment = await queue.pollNode('worker', { ...report, encoder: 'h264_nvenc' });
    assert.equal(assignment.action, 'convert');
    assert.equal((await queue.pollNode('worker', { ...report, encoder: 'h264_nvenc', leaseId: assignment.leaseId })).action, 'continue');
});
