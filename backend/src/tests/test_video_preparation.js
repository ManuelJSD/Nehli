const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createHash } = require('node:crypto');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');

const source = fs.readFileSync(require.resolve('../utils/videoPreparation'), 'utf8');

function loadQueue(dependencies, globals = {}) {
    const module = { exports: {} };
    vm.runInNewContext(source, {
        module, console, process, ...globals,
        require: name => Object.hasOwn(dependencies, name) ? dependencies[name] : require(name)
    });
    return module.exports;
}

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

    const result = await queue.cleanWatched(preview, resolveVideo);
    assert.equal(result.removed, 1);
    assert.ok(result.bytes > 0);
    assert.ok(!fs.existsSync(path.join(old, jobs[0].copy)));
    assert.equal(fs.readFileSync(original('watched'), 'utf8'), 'watched ORIGINAL');
    assert.equal(fs.readFileSync(original('promoted') + '.nehli-original', 'utf8'), 'BACKUP');
    assert.equal((await queue.copies(resolveVideo)).length, 2);
});
