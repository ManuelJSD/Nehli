const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const { youtubeMaxMinutes, youtubeImportFailure } = require('./youtubeImportFailure');
const { isYoutubeId } = require('./youtubeAudio');

const run = promisify(execFile);
const maxBytes = 100 * 1024 * 1024;
const timeout = 15 * 60_000;
const maxConcurrent = 2;
let active = 0;

function failure(status, message) {
    return Object.assign(new Error(message), { status });
}

function youtubeDownloadFilename(stdout, id) {
    let title;
    try { title = JSON.parse(String(stdout || '').trim().split(/\r?\n/).reverse().find(line => line.trim().startsWith('"')) || ''); }
    catch { /* Fall back to the video ID. */ }
    if (typeof title !== 'string') return 'YouTube-' + id + '.mp3';
    const clean = title.replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ')
        .replace(/^[. ]+|[. ]+$/g, '');
    let prefix = '';
    for (const char of clean) {
        if (Buffer.byteLength(prefix + char) > 220) break;
        prefix += char;
    }
    return prefix.trim() ? prefix.trim() + ' [' + id + '].mp3' : 'YouTube-' + id + '.mp3';
}

function youtubeDownloadArgs(id, directory) {
    const args = [
        '--ignore-config', '--no-playlist', '--socket-timeout', '20', '--retries', '3',
        '--js-runtimes', 'node:' + process.execPath,
        '--max-filesize', String(maxBytes), '--no-simulate',
        '--print', 'pre_process:NEHLI_INFO:%(duration)s:%(live_status)s',
        '--match-filter', '!is_live & duration <= ' + youtubeMaxMinutes * 60, '-f', 'bestaudio[protocol=https]',
        '--extract-audio', '--audio-format', 'mp3', '--embed-thumbnail',
        '--embed-metadata', '--no-embed-chapters', '--no-embed-info-json',
        '--print', 'after_move:%(title)j',
        '--output', path.join(directory, 'track.%(ext)s')
    ];
    if (process.env.FFMPEG_PATH) args.push('--ffmpeg-location', process.env.FFMPEG_PATH);
    args.push('--', 'https://www.youtube.com/watch?v=' + id);
    return args;
}

async function fetchYoutubeMp3(id, options = {}) {
    if (!isYoutubeId(id)) throw failure(400, 'El identificador de YouTube no es válido.');
    const execute = options.run || run;
    const tempRoot = options.tempRoot || os.tmpdir();
    const staging = await fs.mkdtemp(path.join(tempRoot, 'nehli-youtube-'));
    try {
        let stdout, stderr;
        try {
            ({ stdout, stderr } = await execute(process.env.YT_DLP_PATH || 'yt-dlp', youtubeDownloadArgs(id, staging), {
                windowsHide: true, timeout, maxBuffer: 256 * 1024, signal: options.signal
            }));
        } catch (err) {
            if (options.signal?.aborted) throw failure(499, 'Descarga cancelada.');
            const [status, message] = youtubeImportFailure(err);
            throw failure(status, message);
        }
        options.signal?.throwIfAborted();
        const file = path.join(staging, 'track.mp3');
        const output = await fs.lstat(file).catch(err => {
            if (err.code === 'ENOENT') throw failure(...youtubeImportFailure({ stdout, stderr }));
            throw err;
        });
        if (!output.isFile() || !output.size) throw failure(422, 'La descarga no produjo un archivo de audio.');
        if (output.size > maxBytes) throw failure(413, 'El archivo de audio de YouTube supera 100 MiB.');
        return {
            file,
            filename: youtubeDownloadFilename(stdout, id),
            cleanup: () => fs.rm(staging, { recursive: true, force: true })
        };
    } catch (err) {
        await fs.rm(staging, { recursive: true, force: true }).catch(() => {});
        throw err;
    }
}

async function downloadYoutubeAudio(req, res, next) {
    const id = req.params.id;
    if (!isYoutubeId(id)) return res.status(400).json({ error: 'El identificador de YouTube no es válido.' });
    if (active >= maxConcurrent) {
        return res.status(503).json({ error: 'Hay otras descargas en curso. Inténtalo en unos segundos.' });
    }
    active++;
    const controller = new AbortController();
    const cancel = () => controller.abort();
    res.once('close', cancel);
    let result;
    try {
        result = await fetchYoutubeMp3(id, { signal: controller.signal });
        if (res.destroyed || controller.signal.aborted) return;
        await new Promise((resolve, reject) => {
            res.download(result.file, result.filename, { cacheControl: false }, error => {
                if (error && !res.destroyed) reject(error);
                else resolve();
            });
        });
    } catch (err) {
        if (res.destroyed || res.headersSent) return;
        if (err.status) return res.status(err.status).json({ error: err.message });
        if (err.name === 'AbortError') return;
        next(err);
    } finally {
        res.off('close', cancel);
        if (result) await result.cleanup().catch(() => {});
        active--;
    }
}

module.exports = { isYoutubeId, youtubeDownloadFilename, youtubeDownloadArgs, fetchYoutubeMp3, downloadYoutubeAudio };
