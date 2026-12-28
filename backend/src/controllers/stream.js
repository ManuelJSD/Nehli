const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const diagnostics = require('../utils/playbackDiagnostics');
const { directPlayback, canUseUnfilteredHls, segmentCut } = require('../utils/streamPlaybackPlan');
const segmentCache = require('../utils/segmentCache');
const metadataCache = require('../utils/metadataCache');
const { normalizeAssEscapes } = require('../utils/subtitleText');
const preparation = require('../utils/videoPreparation');
const {
    isHardwareEncoder,
    scaleExpression,
    encoderInputArgs,
    encoderFilterSuffix,
    hardwareOutputArgs,
    preparationVideoEncoders
} = require('../utils/videoEncoding');
const videoEncoder = require('../utils/videoEncoder');
const { mp4Keyframes } = require('../utils/mp4Keyframes');
const { markersFor } = require('../utils/openingAnalysis');
const { duringVideoConversion } = require('../utils/serverHealth');
const { canAccessCategory } = require('../utils/accessPolicy');

const videoFolder = path.resolve(process.env.VIDEO_FOLDER || './videos');
const segmentLength = 6;
const probeCache = new Map();
const subtitleCache = new Map();
const maxSubtitleCacheEntries = 64;
const maxSubtitleCacheBytes = 16 * 1024 * 1024;
let subtitleCacheBytes = 0;
const imageSubtitles = new Set(['hdmv_pgs_subtitle', 'dvd_subtitle', 'dvb_subtitle', 'xsub']);

function httpError(status, message) {
    return Object.assign(new Error(message), { status });
}

function parseIndex(value, label) {
    if (value === undefined) return undefined;
    if (typeof value !== 'string' || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
        throw httpError(400, label + ' no válido');
    }
    return Number(value);
}

async function findVideo(encodedPath) {
    if (typeof encodedPath !== 'string' || !encodedPath) {
        throw httpError(400, 'Falta el path del video');
    }

    const relativePath = Buffer.from(encodedPath, 'base64').toString('utf8');
    if (!relativePath || relativePath.includes('\0') || path.isAbsolute(relativePath)) {
        throw httpError(403, 'Ruta no permitida');
    }
    const filename = path.resolve(videoFolder, relativePath);
    if (!isInside(videoFolder, filename)) throw httpError(403, 'Ruta no permitida');

    try {
        const realFolder = await fs.realpath(videoFolder);
        const realFilename = await fs.realpath(filename);
        if (!isInside(realFolder, realFilename)) throw httpError(403, 'Ruta no permitida');
        const stat = await fs.stat(realFilename);
        if (!stat.isFile()) throw httpError(404, 'Video no encontrado');
        const categories = [realFilename, filename].map((value, index) =>
            path.relative(index === 0 ? realFolder : videoFolder, value).split(path.sep)[0]);
        return { filename: realFilename, categories, version: stat.mtimeMs + ':' + stat.size };
    } catch (error) {
        if (error.code === 'ENOENT' || error.code === 'ENOTDIR') throw httpError(404, 'Video no encontrado');
        throw error;
    }
}

function isInside(folder, filename) {
    const relative = path.relative(folder, filename);
    return relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

function runMediaTool(command, args, { res, passthrough = false, timeout, signal } = {}) {
    const executable = process.env[command.toUpperCase() + '_PATH'] || command;
    return new Promise((resolve, reject) => {
        const child = spawn(executable, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
        const chunks = [];
        let stderr = '';
        let bytes = 0;
        const cancel = () => child.kill();
        const timer = timeout && setTimeout(cancel, timeout).unref();
        res?.once('close', cancel);
        signal?.addEventListener('abort', cancel, { once: true });
        if (res?.destroyed || signal?.aborted) cancel();

        child.stderr.on('data', data => {
            stderr = (stderr + data.toString()).slice(-4000);
        });
        if (passthrough) {
            child.stdout.pipe(res, { end: false });
        } else {
            child.stdout.on('data', data => {
                bytes += data.length;
                if (bytes > 32 * 1024 * 1024) {
                    cancel();
                    reject(httpError(422, 'La salida multimedia supera el tamaño admitido'));
                } else {
                    chunks.push(data);
                }
            });
        }

        child.once('error', error => {
            res?.off('close', cancel);
            reject(httpError(503, 'No se pudo ejecutar ' + command + ': ' + error.message));
        });
        child.once('close', code => {
            clearTimeout(timer);
            signal?.removeEventListener('abort', cancel);
            res?.off('close', cancel);
            if (code === 0 && (passthrough || bytes > 0)) {
                resolve(Buffer.concat(chunks));
            } else {
                reject(httpError(422, stderr.trim() || 'No se pudo procesar el archivo multimedia'));
            }
        });
    });
}

async function probeVideo({ filename, version }) {
    const previous = probeCache.get(filename);
    if (previous?.version === version) return previous.result;

    const result = runMediaTool('ffprobe', ['-v', 'error', '-protocol_whitelist', 'file', '-show_format', '-show_streams', '-show_chapters', '-of', 'json', filename], { timeout: 60000 })
        .then(buffer => {
            const probe = JSON.parse(buffer.toString('utf8'));
            const video = probe.streams.find(stream => stream.codec_type === 'video' && !stream.disposition?.attached_pic);
            if (!video) throw httpError(422, 'El archivo no contiene una pista de video');

            const audioStreams = probe.streams.filter(stream => stream.codec_type === 'audio');
            const subtitleStreams = probe.streams.filter(stream => stream.codec_type === 'subtitle');
            const audios = audioStreams.map((stream, index) => trackMetadata(stream, index, 'Audio'));
            const subtitles = subtitleStreams.map((stream, index) => ({
                ...trackMetadata(stream, index, 'Subtítulo'),
                image: imageSubtitles.has(stream.codec_name)
            }));
            const duration = getDuration(video, probe.format);
            const chapters = (probe.chapters || []).map((chapter, index) => ({
                start: Number(chapter.start_time),
                end: Number(chapter.end_time) > Number(chapter.start_time) ? Number(chapter.end_time) : undefined,
                title: String(chapter.tags?.title || chapter.tags?.TITLE || 'Capítulo ' + (index + 1)).slice(0, 240)
            })).filter(chapter => Number.isFinite(chapter.start) && chapter.start >= 0 &&
                (!duration || chapter.start < duration)).sort((a, b) => a.start - b.start);
            const directPlay = ['.mp4', '.m4v'].includes(path.extname(filename).toLowerCase()) &&
                probe.format?.format_name?.split(',').includes('mp4') &&
                isCompatibleVideo(video) &&
                !probe.streams.some(stream => stream.codec_type === 'video' && stream !== video) &&
                audioStreams.length <= 1 && audioStreams.every(stream => stream.codec_name === 'aac' && stream.profile === 'LC');

            return {
                video, streams: probe.streams, audioStreams, subtitleStreams, audios, subtitles, duration, directPlay, chapters,
                container: probe.format?.format_name,
                startTime: Number(probe.format?.start_time) || 0,
                bitmapTimelines: new Map()
            };
        })
        .catch(error => {
            if (probeCache.get(filename)?.result === result) probeCache.delete(filename);
            throw error;
        });

    probeCache.delete(filename);
    if (probeCache.size >= 64) probeCache.delete(probeCache.keys().next().value);
    probeCache.set(filename, { version, result });
    return result;
}

function getDuration(video, format) {
    const streamDuration = Number(video.duration);
    if (Number.isFinite(streamDuration) && streamDuration > 0) return streamDuration;

    let containerDuration = Number(format?.duration);
    if (format?.format_name === 'matroska,webm') {
        // Matroska timestamps can start above zero, while FFmpeg playback starts at zero.
        const tag = Object.entries(video.tags || {}).find(([key]) => key.toUpperCase() === 'DURATION')?.[1];
        const match = tag?.match(/^(\d+):(\d+):(\d+(?:\.\d+)?)$/);
        if (match) {
            const [, hours, minutes, seconds] = match.map(Number);
            containerDuration = hours * 3600 + minutes * 60 + seconds;
        }
        containerDuration -= Math.max(0, Number(format.start_time) || 0);
    }
    return Number.isFinite(containerDuration) && containerDuration > 0 ? containerDuration : 0;
}

function trackMetadata(stream, index, fallback) {
    return {
        index,
        language: stream.tags?.language || 'und',
        codec: stream.codec_name,
        title: stream.tags?.title || fallback + ' ' + (index + 1),
        default: stream.disposition?.default === 1
    };
}

function pickTracks(media, query) {
    const audio = parseIndex(query.audio, 'Índice de audio');
    const subtitle = parseIndex(query.subtitle, 'Índice de subtítulo');
    if (audio !== undefined && !media.audioStreams[audio]) throw httpError(404, 'Pista de audio no encontrada');
    if (subtitle !== undefined && !media.subtitles[subtitle]?.image) {
        throw httpError(404, 'Pista de subtítulo de imagen no encontrada');
    }

    const defaultAudio = media.audios.find(track => track.default)?.index ?? 0;
    return {
        audio: media.audioStreams[audio ?? defaultAudio],
        subtitle: media.subtitleStreams[subtitle]
    };
}

async function bitmapInputStart(file, media, subtitle, start) {
    if (!subtitle) return start;
    if (start <= 15) return 0;

    // A bitmap can stay on screen across segment boundaries until a clear event.
    // Index subtitle frames once so long cues don't require a fixed seek window.
    const index = subtitle.index;
    if (!media.bitmapTimelines.has(index)) {
        const timeline = runMediaTool('ffprobe', [
            '-v', 'error', '-protocol_whitelist', 'file', '-select_streams', String(index), '-show_frames',
            '-show_entries', 'frame=pts_time,start_display_time,end_display_time,num_rects', '-of', 'json', file.filename
        ]).then(buffer => {
            const { frames = [] } = JSON.parse(buffer.toString('utf8'));
            return frames.flatMap(frame => {
                const timestamp = Number(frame.pts_time) - media.startTime;
                if (!Number.isFinite(timestamp)) return [];
                const startTime = timestamp + frame.start_display_time / 1000;
                const endTime = frame.end_display_time === 0xffffffff
                    ? Infinity : timestamp + frame.end_display_time / 1000;
                return [{ timestamp, startTime, endTime, visible: frame.num_rects > 0 }];
            }).sort((a, b) => a.startTime - b.startTime);
        }).catch(error => {
            media.bitmapTimelines.delete(index);
            console.warn('No se pudo indexar el subtítulo de imagen:', error.message);
            return undefined;
        });
        media.bitmapTimelines.set(index, timeline);
    }

    const frames = await media.bitmapTimelines.get(index);
    if (!frames) return start - 15;
    for (let index = frames.length - 1; index >= 0; index--) {
        const frame = frames[index];
        if (frame.startTime <= start) {
            return frame.visible && frame.endTime > start ? Math.max(0, frame.timestamp - 1) : start;
        }
    }
    return start;
}

const standardQuality = { width: 1920, height: 1080, rate: '12M', buffer: '24M', audio: '160k' };
const reducedQualities = new Map([
    ['720p', { width: 1280, height: 720, rate: '2500k', buffer: '5M', audio: '128k' }],
    ['480p', { width: 854, height: 480, rate: '1300k', buffer: '2600k', audio: '96k' }]
]);

function pickQuality(value) {
    if (value === undefined) return standardQuality;
    if (!reducedQualities.has(value)) throw httpError(400, 'Calidad de vídeo no válida');
    return reducedQualities.get(value);
}

function transcodeArgs(filename, video, tracks, inputStart, start, duration, quality, encoder) {
    const scale = scaleExpression(quality.width, quality.height);
    const suffix = encoderFilterSuffix(encoder);
    const videoFilter = suffix ? `${scale},${suffix}` : scale;
    const args = [
        '-hide_banner', '-loglevel', 'error',
        ...encoderInputArgs(encoder),
        ...(inputStart > 0 ? ['-ss', String(inputStart)] : []),
        '-protocol_whitelist', 'file', '-i', filename,
        ...(start > inputStart ? ['-ss', String(start - inputStart)] : []),
        ...(duration === undefined ? [] : ['-t', String(duration)]),
    ];

    if (tracks.subtitle) {
        const fitSubtitle = video.width && video.height
            ? '[0:' + tracks.subtitle.index + ']scale=' + video.width + ':' + video.height + '[subtitle];'
            : '';
        const subtitleInput = fitSubtitle ? '[subtitle]' : '[0:' + tracks.subtitle.index + ']';
        args.push('-filter_complex_threads', '2', '-filter_complex',
            fitSubtitle + '[0:' + video.index + ']' + subtitleInput + 'overlay=eof_action=pass,' + videoFilter + '[video]',
            '-map', '[video]');
    } else {
        args.push('-map', '0:' + video.index, '-filter_threads', '2', '-vf', videoFilter);
    }

    if (tracks.audio) {
        args.push('-map', '0:' + tracks.audio.index, '-c:a', 'aac', '-ac', '2', '-ar', '48000', '-b:a', quality.audio,
            '-af', 'aresample=async=1:first_pts=0,apad', '-shortest');
    }
    const videoArgs = isHardwareEncoder(encoder)
        ? hardwareOutputArgs(encoder, { quality })
        : ['-c:v', 'libx264', '-threads:v', '2', '-preset', 'ultrafast', '-crf', '22', '-maxrate', quality.rate,
            '-bufsize', quality.buffer, '-pix_fmt', 'yuv420p'];
    return args.concat(videoArgs);
}

function mediaHandler(handler) {
    return async (req, res, next) => {
        try {
            const file = await findVideo(req.query.path);
            if (file.categories.some(category => !canAccessCategory(req, category))) {
                throw httpError(403, 'Tu cuenta no tiene acceso a esta categoría.');
            }
            const media = await probeVideo(file);
            if (!res.destroyed) await handler(req, res, file, media, next);
        } catch (error) {
            if (res.destroyed) return;
            if (res.headersSent) return res.destroy(error);
            if (!error.status) console.error('Error procesando el video:', error);
            res.removeHeader('Content-Type');
            res.status(error.status || 500).json({ error: error.status ? error.message : 'Error procesando el video' });
        }
    };
}

function externalSubtitleTrack(index) {
    return { index, title: 'Subtítulos externos', language: 'und', codec: 'webvtt', default: false, image: false };
}

const saveExternalSubtitle = mediaHandler(async (req, res, file, media) => {
    const text = typeof req.body?.text === 'string' ? req.body.text.replace(/^\uFEFF/, '') : '';
    if (Buffer.byteLength(text) > 1024 * 1024 || !/^WEBVTT(?:[ \t][^\r\n]*)?\r?\n/.test(text) ||
        !/\d:\d{2}\.\d{3}\s+-->\s+/.test(text) || text.includes('\0')) {
        throw httpError(400, 'Selecciona un archivo WebVTT válido de hasta 1 MiB.');
    }
    const target = file.filename + '.nehli.vtt';
    const temporary = target + '.' + randomUUID() + '.tmp';
    try {
        await fs.writeFile(temporary, text, { flag: 'wx' });
        await fs.rename(temporary, target);
    } finally { await fs.rm(temporary, { force: true }).catch(() => {}); }
    res.json(externalSubtitleTrack(media.subtitles.length));
});

const getVideoMetadata = mediaHandler(async (req, res, file, { audios, subtitles, directPlay, duration, chapters, video }) => {
    const qualities = [...reducedQualities].filter(([, quality]) => video.width > quality.width || video.height > quality.height)
        .map(([name]) => name);
    const prepared = !directPlay && await preparation.prepared(file);
    const sidecar = await fs.lstat(file.filename + '.nehli.vtt').catch(error => {
        if (error.code !== 'ENOENT') throw error;
    });
    const tracks = sidecar?.isFile() ? [...subtitles, externalSubtitleTrack(subtitles.length)] : subtitles;
    const { opening, ending } = await markersFor(file).catch(() => ({}));
    res.json({ audios, subtitles: tracks, directPlay: directPlay || (Boolean(prepared) && audios.length <= 1), prepared: Boolean(prepared), duration, chapters, qualities, opening, ending });
});

function isCompatibleVideo(video) {
    return video.codec_name === 'h264' && video.pix_fmt === 'yuv420p';
}

async function preparationInput(encodedPath) {
    const file = await findVideo(encodedPath);
    const media = await probeVideo(file);
    // Multiple audio tracks use HLS, so copying also requires safe segment boundaries.
    const copyVideo = isCompatibleVideo(media.video) &&
        (media.audioStreams.length <= 1 || Boolean(await remuxPlan(file, media)));
    const encoder = copyVideo ? undefined : await videoEncoder.selectVideoEncoder();
    const encoders = preparationVideoEncoders(copyVideo, { encoder });
    const flags = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-progress', 'pipe:1',
        '-threads', '1', '-protocol_whitelist', 'file'];
    const input = ['-i', file.filename, '-map', '0:' + media.video.index, '-map', '0:a?'];
    const audio = ['-c:a', 'aac', '-ac', '2', '-b:a', '128k', '-movflags', '+faststart'];
    return {
        file, media,
        args: [...flags, ...input, ...encoders.cpu, ...audio],
        hardwareArgs: encoders.hardware
            ? [...flags, ...encoders.inputArgs, ...input, ...encoders.hardware, ...audio]
            : undefined
    };
}

const getVideoDuration = mediaHandler((req, res, file, { duration }) => res.json({ duration }));

let previewRunning = false;
const getPreview = mediaHandler(async (req, res, file, media) => {
    const time = parseIndex(req.query.time, 'Tiempo de previsualización');
    if (time === undefined || !media.duration || time >= media.duration) {
        throw httpError(400, 'Tiempo de previsualización no válido');
    }
    const start = Math.floor(time / 10) * 10;
    const key = JSON.stringify(['seek-preview', file.filename, file.version, start]);
    const frame = await metadataCache.load('jpg', key, 7 * 24 * 60 * 60_000, async () => {
        if (previewRunning || res.destroyed) return;
        previewRunning = true;
        try {
            return await runMediaTool('ffmpeg', [
                '-hide_banner', '-loglevel', 'error', '-threads', '1', '-ss', String(start),
                '-protocol_whitelist', 'file', '-i', file.filename, '-map', '0:' + media.video.index,
                '-an', '-sn', '-filter_threads', '1', '-vf', "scale=w='min(240,iw)':h=-2",
                '-frames:v', '1', '-threads', '1', '-q:v', '4', '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1'
            ], { timeout: 5000 });
        } finally {
            previewRunning = false;
        }
    });
    if (!res.destroyed) {
        if (frame) res.type('image/jpeg').send(frame);
        else res.status(204).end();
    }
});

function trimSubtitleCache(additionalEntries = 0) {
    for (const [key, entry] of subtitleCache) {
        if (subtitleCache.size + additionalEntries <= maxSubtitleCacheEntries &&
            subtitleCacheBytes <= maxSubtitleCacheBytes) return;
        // Keep an in-flight extraction available to other requests for the same track.
        if (entry.bytes === undefined) continue;
        subtitleCache.delete(key);
        subtitleCacheBytes -= entry.bytes;
    }
}

function loadSubtitle(file, streamIndex, res, preview, codec) {
    const fullKey = JSON.stringify([file.filename, file.version, streamIndex, false]);
    const full = preview && subtitleCache.get(fullKey);
    if (full && full.bytes !== undefined) return full.output;

    const key = JSON.stringify([file.filename, file.version, streamIndex, preview]);
    const cached = subtitleCache.get(key);
    if (cached) {
        subtitleCache.delete(key);
        subtitleCache.set(key, cached);
        return cached.output;
    }

    trimSubtitleCache(1);
    const entry = subtitleCache.size < maxSubtitleCacheEntries ? {} : undefined;
    const output = runMediaTool('ffmpeg', [
        '-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'file', '-i', file.filename,
        ...(preview ? ['-t', '120'] : []),
        '-map', '0:' + streamIndex, '-c:s', 'webvtt', '-f', 'webvtt', 'pipe:1'
    ], entry ? {} : { res }).then(buffer => {
        if (codec === 'ass' || codec === 'ssa') {
            buffer = Buffer.from(normalizeAssEscapes(buffer.toString('utf8')), 'utf8');
        }
        const cueTiming = /^(?:\d{2,}:)?\d{2}:\d{2}\.\d{3}[ \t]+-->[ \t]+(?:\d{2,}:)?\d{2}:\d{2}\.\d{3}(?:[ \t].*)?\r?$/m;
        if (!preview && !cueTiming.test(buffer.toString('utf8'))) {
            throw httpError(422, 'La pista no contiene subtítulos de texto');
        }
        if (entry) {
            if (buffer.length <= maxSubtitleCacheBytes) {
                entry.bytes = buffer.length;
                subtitleCacheBytes += entry.bytes;
                trimSubtitleCache();
            } else {
                subtitleCache.delete(key);
            }
        }
        return buffer;
    }).catch(error => {
        if (entry) subtitleCache.delete(key);
        throw error;
    });

    if (entry) {
        entry.output = output;
        subtitleCache.set(key, entry);
    }
    return output;
}


const getSubtitle = mediaHandler(async (req, res, file, media) => {
    const index = parseIndex(req.query.trackIndex, 'Índice de subtítulo');
    if (index === undefined) throw httpError(400, 'Falta el índice de subtítulo');
    if (index === media.subtitles.length) {
        const filename = file.filename + '.nehli.vtt';
        const entry = await fs.lstat(filename).catch(error => {
            if (error.code !== 'ENOENT') throw error;
        });
        if (!entry?.isFile() || entry.size > 1024 * 1024) throw httpError(404, 'Pista de subtítulo no encontrada');
        return res.type('text/vtt; charset=utf-8').send(await fs.readFile(filename));
    }
    const track = media.subtitles[index];
    if (!track) throw httpError(404, 'Pista de subtítulo no encontrada');
    if (track.image) throw httpError(415, 'Esta pista se reproduce sobre la imagen');

    const stream = media.subtitleStreams[index];
    const output = await loadSubtitle(file, stream.index, res, req.query.preview === '1', stream.codec_name);
    if (!res.destroyed) res.type('text/vtt; charset=utf-8').send(output);
});

function remuxPlan(file, media, prepared = false) {
    const { video, container, duration, startTime } = media;
    if (!isCompatibleVideo(video) || video.has_b_frames !== 0 ||
        (!prepared && video.field_order !== 'progressive') || video.width > 1920 || video.height > 1080 ||
        !container?.split(',').some(name => name === 'matroska' || name === 'mp4')) return;

    // Use full keyframe boundaries. Cutting stream copy at an arbitrary time can repeat
    // the previous GOP and shift both subtitles and seeking.
    media.remuxPlan ??= (prepared && container.split(',').includes('mp4') && Math.abs(startTime) < 0.001
        ? mp4Keyframes(file.filename).then(times => Buffer.from((times || []).map(time => time.toFixed(6) + ',K_').join('\n')))
        : runMediaTool('ffprobe', [
        '-v', 'error', '-protocol_whitelist', 'file', '-select_streams', String(video.index),
        '-show_entries', 'packet=pts_time,flags', '-of', 'csv=p=0', file.filename
    ], { timeout: 4000 })).then(output => {
        const starts = [0];
        let first;
        for (const line of output.toString('utf8').split('\n')) {
            const [timestamp, flags] = line.split(',');
            if (!flags?.startsWith('K')) continue;
            const time = Math.round((Number(timestamp) - startTime) * 1e6) / 1e6;
            if (!Number.isFinite(time)) return;
            first ??= time;
            if (time >= starts.at(-1) + segmentLength && time < duration) starts.push(time);
        }
        if (first === undefined || Math.abs(first) > 0.05) return;
        const cuts = starts.map((start, index) => ({ start, duration: (starts[index + 1] ?? duration) - start }));
        if (cuts.some(cut => cut.duration > segmentLength * 2)) return;
        return cuts;
    }).catch(() => undefined);
    return media.remuxPlan;
}

function remuxSegment(file, media, tracks, start, duration, signal, prepared) {
    // Seek before the boundary, then discard until its exact source timestamp.
    const args = ['-hide_banner', '-loglevel', 'error', '-copyts'];
    if (start > 0) args.push('-ss', String(Math.max(0, start - 0.1)));
    args.push('-protocol_whitelist', 'file', '-i', file.filename,
        '-ss', (start + media.startTime).toFixed(6), '-t', duration.toFixed(6),
        '-map', '0:' + media.video.index, '-c:v', 'copy');
    if (tracks.audio) {
        args.push('-map', '0:' + tracks.audio.index,
            ...(prepared ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-ac', '2', '-ar', '48000', '-b:a', '160k']));
    }
    return runMediaTool('ffmpeg', args.concat('-f', 'mpegts', 'pipe:1'), { timeout: 45000, signal });
}

const getPlaylist = mediaHandler(async (req, res, file, media) => {
    const quality = pickQuality(req.query.quality);
    const originalTracks = pickTracks(media, req.query);
    const prepared = canUseUnfilteredHls(quality === standardQuality, originalTracks.subtitle) && await preparation.prepared(file);
    const selectedAudio = originalTracks.audio && media.audioStreams.indexOf(originalTracks.audio);
    if (prepared) {
        file = prepared;
        media = await probeVideo(prepared);
    }
    const tracks = prepared ? pickTracks(media, { audio: selectedAudio?.toString() }) : originalTracks;
    if (!media.duration) throw httpError(422, 'No se pudo determinar la duración del video');

    const cuts = canUseUnfilteredHls(quality === standardQuality, tracks.subtitle) && await remuxPlan(file, media, Boolean(prepared));
    const target = cuts ? Math.ceil(cuts.reduce((max, cut) => Math.max(max, cut.duration), 0)) : segmentLength;
    const lines = [
        '#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-PLAYLIST-TYPE:VOD',
        '#EXT-X-TARGETDURATION:' + target, '#EXT-X-MEDIA-SEQUENCE:0',
        '#EXT-X-INDEPENDENT-SEGMENTS'
    ];
    const query = new URLSearchParams({ path: req.query.path });
    if (req.user?.role === 'admin' && /^[a-f0-9]{32}$/.test(req.query.diagnostic || '')) query.set('diagnostic', req.query.diagnostic);
    for (const key of ['audio', 'subtitle', 'quality']) {
        if (req.query[key] !== undefined) query.set(key, req.query[key]);
    }
    if (prepared) {
        query.set('prepared', file.version);
        if (selectedAudio !== undefined) query.set('audio', String(selectedAudio));
    }
    if (cuts) query.set('remux', file.version);
    const count = cuts ? cuts.length : Math.ceil(media.duration / segmentLength);
    for (let segment = 0; segment < count; segment++) {
        const length = segmentCut(segment, media.duration, segmentLength, cuts || undefined).duration;
        // FFmpeg starts a new transport-stream timeline for each independently seekable segment.
        if (segment > 0) lines.push('#EXT-X-DISCONTINUITY');
        query.set('segment', String(segment));
        lines.push('#EXTINF:' + length.toFixed(6) + ',', 'segment?' + query.toString());
    }
    res.type('application/vnd.apple.mpegurl').send(lines.concat('#EXT-X-ENDLIST', '').join('\n'));
});

const getSegment = mediaHandler(async (req, res, file, media) => {
    const segment = parseIndex(req.query.segment, 'Índice de segmento');
    if (segment === undefined) throw httpError(400, 'Falta el índice de segmento');
    const quality = pickQuality(req.query.quality);
    if (req.query.prepared !== undefined) {
        const prepared = canUseUnfilteredHls(quality === standardQuality, req.query.subtitle !== undefined) && await preparation.prepared(file);
        if (!prepared || prepared.version !== req.query.prepared) {
            throw httpError(409, 'El vídeo preparado cambió. Vuelve a cargar la lista.');
        }
        file = prepared;
        media = await probeVideo(prepared);
    }
    const tracks = pickTracks(media, req.query);
    let cuts;
    if (req.query.remux !== undefined) {
        if (req.query.remux !== file.version) throw httpError(409, 'El vídeo cambió. Vuelve a cargar la lista');
        cuts = canUseUnfilteredHls(quality === standardQuality, tracks.subtitle) && await remuxPlan(file, media, req.query.prepared !== undefined);
        if (!cuts) throw httpError(409, 'Vuelve a cargar la lista de reproducción');
    }
    const cut = segmentCut(segment, media.duration, segmentLength, cuts);
    if (!cut) throw httpError(404, 'Segmento no encontrado');

    const { start, duration } = cut;
    const key = JSON.stringify([...(req.query.prepared && req.query.remux ? ['prepared-idr-v1'] : []), file.filename, file.version, tracks.audio?.index, tracks.subtitle?.index, start, duration,
        req.query.remux !== undefined, ...(quality === standardQuality ? [] : [req.query.quality])]);
    const started = performance.now();
    let mode;
    let cache;
    const output = await segmentCache.load(key, res, async signal => {
        mode = 'transcode';
        if (req.query.remux !== undefined) {
            try {
                const bytes = await remuxSegment(file, media, tracks, start, duration, signal, req.query.prepared !== undefined);
                mode = 'remux';
                return bytes;
            } catch {
                signal.throwIfAborted();
                // The source may have an incompatible stream or an unusable seek index.
            }
        }
        const inputStart = await bitmapInputStart(file, media, tracks.subtitle, start);
        const transcode = async encoder => {
            const args = transcodeArgs(file.filename, media.video, tracks, inputStart, start, duration, quality, encoder);
            return duringVideoConversion(() => runMediaTool('ffmpeg', args.concat('-f', 'mpegts', 'pipe:1'),
                { timeout: 90000, signal }));
        };
        const encoder = await videoEncoder.selectVideoEncoder();
        if (encoder.hardware) {
            try {
                return await transcode(encoder);
            } catch (error) {
                signal.throwIfAborted();
                if (res.destroyed) throw error;
                console.error(`Transcodificación con ${encoder.name} fallida; se reintenta con CPU.`);
                videoEncoder.markVideoEncoderFailed(encoder);
                return await transcode({ name: 'libx264', hardware: false });
            }
        }
        return await transcode({ name: 'libx264', hardware: false });
    }, result => { cache = result; });
    if (!res.destroyed) {
        diagnostics.record(req, mode || 'segment', started, cache);
        res.type('video/mp2t').send(output);
    }
});

const streamVideo = mediaHandler(async (req, res, file, media, next) => {
    const started = performance.now();
    const start = req.query.start === undefined ? 0 : Number(req.query.start);
    if (Array.isArray(req.query.start) || !Number.isFinite(start) || start < 0) {
        throw httpError(400, 'Tiempo de inicio no válido');
    }
    const tracks = pickTracks(media, req.query);
    const quality = pickQuality(req.query.quality);
    const direct = directPlayback(media, start, tracks.subtitle, quality === standardQuality);
    const prepared = direct === 'prepared' && await preparation.prepared(file);
    if (direct === 'original' || prepared) {
        diagnostics.record(req, 'direct', started);
        res.type('video/mp4').sendFile(prepared ? prepared.filename : file.filename, error => {
            if (error && !res.destroyed) next(error);
        });
        return;
    }

    const inputStart = await bitmapInputStart(file, media, tracks.subtitle, start);
    const stream = async encoder => {
        const args = transcodeArgs(file.filename, media.video, tracks, inputStart, start, undefined, quality, encoder);
        return duringVideoConversion(() => runMediaTool('ffmpeg', args.concat('-movflags', 'frag_keyframe+empty_moov+default_base_moof',
            '-f', 'mp4', 'pipe:1'), { res, passthrough: true }));
    };
    const encoder = await videoEncoder.selectVideoEncoder();
    diagnostics.record(req, 'transcode', started);
    res.type('video/mp4');
    try {
        await stream(encoder);
    } catch (error) {
        if (!encoder.hardware || res.headersSent || res.destroyed) throw error;
        console.error(`Transcodificación con ${encoder.name} fallida; se reintenta con CPU.`);
        videoEncoder.markVideoEncoderFailed(encoder);
        await stream({ name: 'libx264', hardware: false });
    }
    if (!res.destroyed) res.end();
});

module.exports = { streamVideo, getVideoMetadata, getSubtitle, saveExternalSubtitle, getVideoDuration, getPreview, getPlaylist, getSegment, preparationInput, findVideo, probeVideo };
