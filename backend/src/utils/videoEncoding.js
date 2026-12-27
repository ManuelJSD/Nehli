const os = require('node:os');

const hardwareEncoders = ['h264_v4l2m2m', 'h264_vaapi', 'h264_qsv', 'h264_nvenc'];

function encoderName(encoder) {
    return typeof encoder === 'string' ? encoder : encoder?.name;
}

function isHardwareEncoder(encoder) {
    return hardwareEncoders.includes(encoderName(encoder));
}

function scaleExpression(width, height) {
    return `scale=w='min(${width},iw)':h='min(${height},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2`;
}

function encoderDevice(encoder) {
    if (typeof encoder === 'object' && encoder?.device) return encoder.device;
    return '/dev/dri/renderD128';
}

function encoderInputArgs(encoder) {
    const name = encoderName(encoder);
    if (name === 'h264_vaapi') return ['-vaapi_device', encoderDevice(encoder)];
    if (name === 'h264_qsv') return ['-init_hw_device', 'qsv=hw', '-filter_hw_device', 'hw'];
    return [];
}

function encoderFilterSuffix(encoder) {
    const name = encoderName(encoder);
    if (name === 'h264_vaapi') return 'format=nv12,hwupload';
    if (name === 'h264_qsv') return 'format=nv12,hwupload=extra_hw_frames=64';
    return '';
}

function hardwareOutputArgs(encoder, { preparation = false, quality } = {}) {
    const name = encoderName(encoder);
    if (!isHardwareEncoder(name)) return undefined;
    const rate = preparation ? '8M' : quality.rate;
    const buffer = preparation ? '16M' : quality.buffer;
    const gop = ['-g', '50'];
    if (name === 'h264_v4l2m2m') {
        return ['-c:v', 'h264_v4l2m2m', '-b:v', rate, ...gop, '-pix_fmt', 'yuv420p'];
    }
    if (name === 'h264_vaapi') {
        return ['-c:v', 'h264_vaapi', '-b:v', rate, '-maxrate', rate, '-bufsize', buffer, ...gop];
    }
    if (name === 'h264_qsv') {
        return ['-c:v', 'h264_qsv', '-preset', 'veryfast', '-b:v', rate, '-maxrate', rate, '-bufsize', buffer, ...gop];
    }
    return ['-c:v', 'h264_nvenc', '-preset', 'p1', '-tune', 'll', '-b:v', rate, '-maxrate', rate,
        '-bufsize', buffer, '-pix_fmt', 'yuv420p', ...gop];
}

function preparationVideoEncoders(copyVideo, options = {}) {
    if (copyVideo) return { cpu: ['-c:v', 'copy'], inputArgs: [] };
    const platform = options.platform ?? process.platform;
    const arch = options.arch ?? process.arch;
    const cores = options.cores ?? (os.availableParallelism?.() || os.cpus().length);
    const raspberryCompatible = platform === 'linux' && ['arm', 'arm64'].includes(arch);
    const threads = raspberryCompatible ? Math.max(1, Math.min(4, cores)) : 2;
    const scale = scaleExpression(1920, 1080);
    const cpu = ['-filter_threads', '1', '-vf', scale,
        '-c:v', 'libx264', '-threads:v', String(threads), '-preset', 'ultrafast', '-crf', '22', '-bf', '0',
        '-force_key_frames', 'expr:gte(t,n_forced*2)', '-pix_fmt', 'yuv420p'];
    const encoder = options.encoder;
    if (!isHardwareEncoder(encoder)) return { cpu, inputArgs: [] };
    const suffix = encoderFilterSuffix(encoder);
    const hardware = ['-filter_threads', '1', '-vf', suffix ? `${scale},${suffix}` : scale,
        ...hardwareOutputArgs(encoder, { preparation: true })];
    return { cpu, hardware, inputArgs: encoderInputArgs(encoder) };
}

module.exports = {
    hardwareEncoders,
    encoderName,
    isHardwareEncoder,
    scaleExpression,
    encoderInputArgs,
    encoderFilterSuffix,
    hardwareOutputArgs,
    preparationVideoEncoders
};
