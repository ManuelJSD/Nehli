const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { promisify } = require('node:util');
const {
    encoderName,
    isHardwareEncoder,
    encoderInputArgs,
    encoderFilterSuffix,
    hardwareOutputArgs
} = require('./videoEncoding');

const execFileAsync = promisify(execFile);
const cpuEncoder = Object.freeze({ name: 'libx264', hardware: false });
const failureCooldownMs = 10 * 60_000;

function candidateEncoders(platform, arch) {
    if (platform !== 'linux' && platform !== 'win32') return [];
    const arm = platform === 'linux' && ['arm', 'arm64'].includes(arch);
    return arm
        ? ['h264_v4l2m2m', 'h264_vaapi', 'h264_nvenc', 'h264_qsv']
        : ['h264_nvenc', 'h264_qsv', 'h264_vaapi', 'h264_v4l2m2m'];
}

function configuredEncoder(env = {}) {
    const raw = String(env.VIDEO_ENCODER || '').trim().toLowerCase();
    if (raw === 'cpu' || raw === 'libx264') return 'cpu';
    if (raw && raw !== 'auto') return isHardwareEncoder(raw) ? raw : 'auto';
    const legacy = String(env.VIDEO_PREPARATION_ENCODER || '').trim().toLowerCase();
    return legacy === 'cpu' ? 'cpu' : 'auto';
}

async function ffmpegEncoders(ffmpeg, run) {
    try {
        const { stdout } = await run(ffmpeg, ['-hide_banner', '-encoders'], {
            timeout: 5000, windowsHide: true, maxBuffer: 1024 * 1024
        });
        const listed = new Set();
        for (const line of String(stdout).split('\n')) {
            const parts = line.trim().split(/\s+/);
            if (parts.length >= 2 && parts[0].startsWith('V') && /^[a-z0-9_]+$/i.test(parts[1])) {
                listed.add(parts[1]);
            }
        }
        return listed;
    } catch {
        return new Set();
    }
}

function findVaapiDevice(env, fsImpl = fs) {
    if (env.VAAPI_DEVICE) return env.VAAPI_DEVICE;
    let entries;
    try {
        entries = fsImpl.readdirSync('/dev/dri');
    } catch {
        return undefined;
    }
    const names = entries.filter(name => /^renderD\d+$/.test(name))
        .sort((a, b) => Number(a.slice(7)) - Number(b.slice(7)));
    for (const name of names) {
        const device = path.posix.join('/dev/dri', name);
        if (!fsImpl.existsSync(device)) continue;
        if (typeof fsImpl.accessSync === 'function') {
            try {
                fsImpl.accessSync(device, (fsImpl.constants?.R_OK ?? 4) | (fsImpl.constants?.W_OK ?? 2));
            } catch {
                continue;
            }
        }
        return device;
    }
    return undefined;
}

function validationArgs(encoder) {
    const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', ...encoderInputArgs(encoder),
        '-f', 'lavfi', '-i', 'color=c=black:s=320x240:r=25:d=0.2', '-frames:v', '4', '-an'];
    const suffix = encoderFilterSuffix(encoder);
    if (suffix) args.push('-vf', suffix);
    else if (encoder.name === 'h264_v4l2m2m') args.push('-vf', 'format=yuv420p');
    args.push(...hardwareOutputArgs(encoder, { quality: { rate: '1M', buffer: '2M' } }), '-f', 'null', '-');
    return args;
}

async function detectVideoEncoder(options = {}) {
    const env = options.env ?? process.env;
    const platform = options.platform ?? process.platform;
    const arch = options.arch ?? process.arch;
    const fsImpl = options.fs ?? fs;
    const run = options.run ?? execFileAsync;
    const ffmpeg = options.ffmpegPath ?? env.FFMPEG_PATH ?? 'ffmpeg';
    const now = options.now ?? Date.now();
    const disabled = options.disabled;

    const configured = configuredEncoder(env);
    if (configured === 'cpu') return { ...cpuEncoder };
    const listed = await ffmpegEncoders(ffmpeg, run);
    const candidates = configured === 'auto' ? candidateEncoders(platform, arch) : [configured];
    const device = findVaapiDevice(env, fsImpl);
    for (const name of candidates) {
        if (!listed.has(name)) continue;
        if (disabled && (disabled.get(name) ?? 0) > now) continue;
        if (name === 'h264_vaapi' && !device) continue;
        const encoder = name === 'h264_vaapi' ? { name, hardware: true, device } : { name, hardware: true };
        try {
            await run(ffmpeg, validationArgs(encoder), {
                timeout: 8000, windowsHide: true, maxBuffer: 65536
            });
            return encoder;
        } catch {
            // Listed by FFmpeg but not usable on this machine (for example Pi 5 or missing GPU).
        }
    }
    return { ...cpuEncoder };
}

function createVideoEncoderManager(dependencies = {}) {
    let cached;
    let cachedRetryAt = 0;
    let pending;
    const failed = new Map();
    const now = dependencies.now ?? Date.now;
    const cooldownMs = dependencies.cooldownMs ?? failureCooldownMs;

    async function select() {
        const current = now();
        if (cached && (!cachedRetryAt || current < cachedRetryAt)) return cached;
        if (pending) return pending;
        pending = detectVideoEncoder({
            env: dependencies.env ?? process.env,
            platform: dependencies.platform ?? process.platform,
            arch: dependencies.arch ?? process.arch,
            fs: dependencies.fs ?? fs,
            run: dependencies.run,
            ffmpegPath: dependencies.ffmpegPath,
            disabled: failed,
            now: current
        }).then(encoder => {
            cached = encoder;
            const retries = [...failed.values()].filter(until => until > current);
            cachedRetryAt = encoder.hardware || !retries.length ? 0 : Math.min(...retries);
            return encoder;
        }).finally(() => {
            pending = undefined;
        });
        return pending;
    }

    function markFailed(encoder) {
        const name = encoderName(encoder);
        if (!isHardwareEncoder(name)) return;
        failed.set(name, now() + cooldownMs);
        if (cached?.name === name) {
            cached = undefined;
            cachedRetryAt = 0;
        }
    }

    function reset() {
        cached = undefined;
        cachedRetryAt = 0;
        pending = undefined;
        failed.clear();
    }

    return { select, markFailed, reset, info: () => cached };
}

const defaultManager = createVideoEncoderManager();

module.exports = {
    candidateEncoders,
    validationArgs,
    findVaapiDevice,
    detectVideoEncoder,
    createVideoEncoderManager,
    selectVideoEncoder: () => defaultManager.select(),
    markVideoEncoderFailed: encoder => defaultManager.markFailed(encoder),
    resetVideoEncoderState: () => defaultManager.reset(),
    selectedVideoEncoderInfo: () => defaultManager.info()
};
