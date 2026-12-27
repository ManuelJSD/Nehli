const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
    encoderInputArgs,
    encoderFilterSuffix,
    hardwareOutputArgs
} = require('../utils/videoEncoding');
const {
    candidateEncoders,
    detectVideoEncoder,
    createVideoEncoderManager
} = require('../utils/videoEncoder');

function noDriFs() {
    return {
        readdirSync() {
            throw Object.assign(new Error('no /dev/dri'), { code: 'ENOENT' });
        },
        existsSync() { return false; }
    };
}

test('candidate encoders prioritize the platform hardware', () => {
    assert.equal(candidateEncoders('linux', 'arm64')[0], 'h264_v4l2m2m');
    assert.equal(candidateEncoders('linux', 'x64')[0], 'h264_nvenc');
    assert.deepEqual(candidateEncoders('darwin', 'arm64'), []);
});

test('hardware encoder arguments adapt to VAAPI, QSV, NVENC and V4L2', () => {
    const quality = { rate: '12M', buffer: '24M' };
    assert.deepEqual(encoderInputArgs({ name: 'h264_vaapi', hardware: true, device: '/dev/dri/renderD129' }),
        ['-vaapi_device', '/dev/dri/renderD129']);
    assert.equal(encoderFilterSuffix({ name: 'h264_vaapi' }), 'format=nv12,hwupload');
    assert.deepEqual(encoderInputArgs('h264_qsv'), ['-init_hw_device', 'qsv=hw', '-filter_hw_device', 'hw']);
    assert.equal(encoderFilterSuffix('h264_qsv'), 'format=nv12,hwupload=extra_hw_frames=64');
    assert.deepEqual(encoderInputArgs('h264_nvenc'), []);
    assert.equal(encoderFilterSuffix('h264_nvenc'), '');

    const vaapi = hardwareOutputArgs({ name: 'h264_vaapi', hardware: true }, { quality });
    assert.equal(vaapi[vaapi.indexOf('-c:v') + 1], 'h264_vaapi');
    assert.equal(vaapi[vaapi.indexOf('-b:v') + 1], '12M');
    const nvenc = hardwareOutputArgs('h264_nvenc', { quality });
    assert.ok(nvenc.includes('p1'));
    const v4l2 = hardwareOutputArgs('h264_v4l2m2m', { quality });
    assert.deepEqual(v4l2.slice(0, 4), ['-c:v', 'h264_v4l2m2m', '-b:v', '12M']);
    const prepared = hardwareOutputArgs('h264_vaapi', { preparation: true });
    assert.equal(prepared[prepared.indexOf('-b:v') + 1], '8M');
});

test('detects and validates the first usable hardware encoder', async () => {
    const calls = [];
    const run = async (file, args) => {
        calls.push({ file, args });
        if (args.includes('-encoders')) {
            return { stdout: ' V....D h264_v4l2m2m H.264\n V....D h264_vaapi VAAPI\n' };
        }
        if (args.includes('h264_v4l2m2m')) return { stdout: '' };
        throw new Error('unexpected validation');
    };
    const encoder = await detectVideoEncoder({
        env: {}, platform: 'linux', arch: 'arm64', run, fs: noDriFs(), ffmpegPath: '/opt/ffmpeg'
    });
    assert.deepEqual(encoder, { name: 'h264_v4l2m2m', hardware: true });
    assert.equal(calls[0].file, '/opt/ffmpeg');
    assert.deepEqual(calls[0].args, ['-hide_banner', '-encoders']);
    assert.equal(calls.length, 2);
    assert.ok(calls[1].args.includes('h264_v4l2m2m'));
    assert.ok(calls[1].args.includes('format=yuv420p'));
});

test('falls back to CPU when a listed encoder fails its validation', async () => {
    let validations = 0;
    const run = async (file, args) => {
        if (args.includes('-encoders')) {
            return { stdout: ' V....D h264_v4l2m2m H.264\n V....D h264_qsv QSV\n' };
        }
        validations++;
        throw new Error('No device');
    };
    const encoder = await detectVideoEncoder({ env: {}, platform: 'linux', arch: 'arm64', run, fs: noDriFs() });
    assert.deepEqual(encoder, { name: 'libx264', hardware: false });
    assert.equal(validations, 2);
});

test('selects a writable VAAPI render node and validates the hardware pipeline', async () => {
    const calls = [];
    const fakeFs = {
        readdirSync: () => ['card0', 'renderD129', 'renderD128'],
        existsSync: () => true,
        accessSync: device => {
            if (device === '/dev/dri/renderD128') throw new Error('permission denied');
        },
        constants: { R_OK: 4, W_OK: 2 }
    };
    const run = async (file, args) => {
        calls.push(args);
        if (args.includes('-encoders')) return { stdout: ' V....D h264_vaapi VAAPI\n' };
        return { stdout: '' };
    };
    const encoder = await detectVideoEncoder({
        env: {}, platform: 'linux', arch: 'x64', run, fs: fakeFs, ffmpegPath: 'ffmpeg'
    });
    assert.deepEqual(encoder, { name: 'h264_vaapi', hardware: true, device: '/dev/dri/renderD129' });
    const args = calls.at(-1);
    assert.equal(args[args.indexOf('-vaapi_device') + 1], '/dev/dri/renderD129');
    assert.equal(args[args.indexOf('-vf') + 1], 'format=nv12,hwupload');
    assert.equal(args[args.indexOf('-c:v') + 1], 'h264_vaapi');
});

test('VIDEO_ENCODER can force CPU or probe a specific encoder', async () => {
    let calls = 0;
    const run = async () => {
        calls++;
        throw new Error('should not run');
    };
    assert.deepEqual(await detectVideoEncoder({ env: { VIDEO_ENCODER: 'cpu' }, run, fs: noDriFs() }),
        { name: 'libx264', hardware: false });
    assert.deepEqual(await detectVideoEncoder({ env: { VIDEO_PREPARATION_ENCODER: 'cpu' }, run, fs: noDriFs() }),
        { name: 'libx264', hardware: false });
    assert.equal(calls, 0);

    const probed = [];
    const runListed = async (file, args) => {
        if (args.includes('-encoders')) return { stdout: ' V....D h264_nvenc NVENC\n V....D h264_vaapi VAAPI\n' };
        probed.push(args);
        throw new Error('no gpu');
    };
    const result = await detectVideoEncoder({
        env: { VIDEO_ENCODER: 'h264_nvenc' }, platform: 'linux', arch: 'x64', run: runListed, fs: noDriFs()
    });
    assert.equal(result.name, 'libx264');
    assert.equal(probed.length, 1);
    assert.ok(probed[0].includes('h264_nvenc'));
});

test('manager caches hardware and retries it after the failure cooldown', async () => {
    let now = 1000;
    let validations = 0;
    const run = async (file, args) => {
        if (args.includes('-encoders')) return { stdout: ' V....D h264_nvenc NVENC\n' };
        validations++;
        return { stdout: '' };
    };
    const manager = createVideoEncoderManager({
        env: {}, platform: 'linux', arch: 'x64', fs: noDriFs(), run,
        now: () => now, cooldownMs: 1000
    });
    const first = await manager.select();
    assert.deepEqual(first, { name: 'h264_nvenc', hardware: true });
    assert.equal(await manager.select(), first);
    assert.equal(validations, 1);

    manager.markFailed(first);
    const fallback = await manager.select();
    assert.deepEqual(fallback, { name: 'libx264', hardware: false });
    now += 500;
    assert.equal(await manager.select(), fallback);
    now += 501;
    const recovered = await manager.select();
    assert.deepEqual(recovered, { name: 'h264_nvenc', hardware: true });
    assert.equal(validations, 2);
});
