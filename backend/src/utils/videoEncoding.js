const os = require('node:os');

function preparationVideoEncoders(copyVideo, options = {}) {
    if (copyVideo) return { cpu: ['-c:v', 'copy'] };
    const platform = options.platform ?? process.platform;
    const arch = options.arch ?? process.arch;
    const env = options.env ?? process.env;
    const cores = options.cores ?? (os.availableParallelism?.() || os.cpus().length);
    const raspberryCompatible = platform === 'linux' && ['arm', 'arm64'].includes(arch);
    const threads = raspberryCompatible ? Math.max(1, Math.min(4, cores)) : 2;
    const cpu = ['-filter_threads', '1',
        '-vf', "scale=w='min(1920,iw)':h='min(1080,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
        '-c:v', 'libx264', '-threads:v', String(threads), '-preset', 'ultrafast', '-crf', '22', '-bf', '0',
        '-force_key_frames', 'expr:gte(t,n_forced*2)', '-pix_fmt', 'yuv420p'];
    const hardware = raspberryCompatible && env.VIDEO_PREPARATION_ENCODER !== 'cpu'
        ? ['-filter_threads', '1',
            '-vf', "scale=w='min(1920,iw)':h='min(1080,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
            '-c:v', 'h264_v4l2m2m', '-b:v', '8M', '-g', '50', '-pix_fmt', 'yuv420p']
        : undefined;
    return { cpu, hardware };
}

module.exports = { preparationVideoEncoders };
