const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { Readable } = require('node:stream');
const { youtubeImportFailure } = require('./youtubeImportFailure');

const run = promisify(execFile);
const idPattern = /^[\w-]{11}$/;
const cache = new Map();
const pending = new Map();
const maxCacheEntries = 100;
const maxUrlAge = 2 * 60 * 60_000;
const expiryMargin = 60_000;

function failure(status, message) {
    return Object.assign(new Error(message), { status });
}

function isYoutubeId(id) {
    return typeof id === 'string' && idPattern.test(id);
}

function urlExpiry(url, now) {
    try {
        const expire = Number(new URL(url).searchParams.get('expire'));
        if (Number.isFinite(expire) && expire > 0) return Math.min(expire * 1000 - expiryMargin, now + maxUrlAge);
    } catch { /* Fall back to the default lifetime. */ }
    return now + maxUrlAge;
}

function forgetYoutubeAudio(id) {
    cache.delete(id);
}

async function resolveYoutubeAudio(id, options = {}) {
    if (!isYoutubeId(id)) throw failure(400, 'El identificador de YouTube no es válido.');
    const now = Date.now();
    const cached = cache.get(id);
    if (cached?.expires > now) {
        cache.delete(id);
        cache.set(id, cached);
        return cached.url;
    }
    if (cached) cache.delete(id);
    if (pending.has(id)) return pending.get(id);
    const execute = options.run || run;
    const task = (async () => {
        try {
            const { stdout } = await execute(process.env.YT_DLP_PATH || 'yt-dlp', [
                '--ignore-config', '--no-playlist', '--no-warnings', '--socket-timeout', '8', '--retries', '1',
                '-f', 'bestaudio[ext=m4a]/bestaudio', '-g', '--',
                'https://music.youtube.com/watch?v=' + id
            ], { windowsHide: true, timeout: 15_000, maxBuffer: 256 * 1024 });
            let url;
            for (const line of String(stdout || '').split(/\r?\n/)) {
                try {
                    const candidate = new URL(line.trim());
                    if (candidate.protocol === 'https:' &&
                        (candidate.hostname === 'googlevideo.com' || candidate.hostname.endsWith('.googlevideo.com')) &&
                        candidate.pathname === '/videoplayback') {
                        url = candidate;
                        break;
                    }
                } catch { /* Skip non-URL lines. */ }
            }
            if (!url) throw failure(422, 'YouTube no devolvió un audio reproducible para esta pista.');
            cache.set(id, { url: url.href, expires: urlExpiry(url.href, Date.now()) });
            if (cache.size > maxCacheEntries) cache.delete(cache.keys().next().value);
            return url.href;
        } catch (error) {
            if (error.status) throw error;
            if (error.code === 'ENOENT') throw failure(503, 'yt-dlp no está instalado en el servidor.');
            if (error.killed || error.code === 'ETIMEDOUT') throw failure(504, 'YouTube tardó demasiado en resolver el audio.');
            const [status, message] = youtubeImportFailure({ stdout: error.stdout, stderr: error.stderr });
            throw failure(status, message);
        }
    })().finally(() => pending.delete(id));
    pending.set(id, task);
    return task;
}

function upstreamHeaders(req) {
    const headers = {};
    if (typeof req.headers.range === 'string') headers.Range = req.headers.range;
    if (typeof req.headers['if-range'] === 'string') headers['If-Range'] = req.headers['if-range'];
    return headers;
}

async function fetchAudio(url, req) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    timeout.unref?.();
    try {
        return await fetch(url, { headers: upstreamHeaders(req), signal: controller.signal, redirect: 'follow' });
    } catch {
        throw failure(502, 'No se pudo conectar con el audio de YouTube.');
    } finally {
        clearTimeout(timeout);
    }
}

async function streamYoutubeAudio(req, res) {
    if (!isYoutubeId(req.params.id)) return res.status(400).json({ error: 'El identificador de YouTube no es válido.' });
    const id = req.params.id;
    try {
        let url = await resolveYoutubeAudio(id);
        let upstream = await fetchAudio(url, req);
        if (upstream.status === 403 || upstream.status === 410) {
            await upstream.body?.cancel().catch(() => {});
            forgetYoutubeAudio(id);
            url = await resolveYoutubeAudio(id);
            upstream = await fetchAudio(url, req);
        }
        if (upstream.status !== 200 && upstream.status !== 206) {
            await upstream.body?.cancel().catch(() => {});
            if (upstream.status === 403 || upstream.status === 410) {
                throw failure(422, 'YouTube rechazó el acceso a la pista de audio (HTTP ' + upstream.status + ').');
            }
            throw failure(502, 'No se pudo obtener el audio de YouTube.');
        }
        res.status(upstream.status);
        res.setHeader('Content-Type', upstream.headers.get('content-type') || 'audio/mp4');
        for (const [source, target] of [
            ['content-length', 'Content-Length'], ['content-range', 'Content-Range'], ['accept-ranges', 'Accept-Ranges'],
            ['last-modified', 'Last-Modified'], ['etag', 'ETag']
        ]) {
            const value = upstream.headers.get(source);
            if (value) res.setHeader(target, value);
        }
        res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges, Content-Type');
        res.setHeader('Cache-Control', 'private, no-store');
        if (!upstream.body) return res.end();
        const body = Readable.fromWeb(upstream.body);
        const cancel = () => body.destroy();
        res.once('close', cancel);
        body.once('error', error => {
            res.off('close', cancel);
            if (!res.headersSent) return res.status(502).json({ error: 'No se pudo transmitir el audio de YouTube.' });
            if (!res.destroyed) res.destroy(error);
        });
        body.pipe(res);
    } catch (error) {
        if (res.headersSent) return res.destroy();
        res.status(Number.isInteger(error.status) ? error.status : 503).json({
            error: typeof error.message === 'string' && error.message ? error.message : 'No se pudo reproducir esta pista de YouTube.'
        });
    }
}

module.exports = { isYoutubeId, resolveYoutubeAudio, forgetYoutubeAudio, streamYoutubeAudio };
