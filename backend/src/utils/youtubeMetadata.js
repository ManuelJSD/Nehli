const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execute = promisify(execFile);

const videoId = value => typeof value === 'string' && /^[\w-]{11}$/.test(value);
function youtubeMetadata(track) {
    if (!track || typeof track !== 'object') return { title: '', artist: '', duration: null };
    const title = typeof track.title === 'string' ? track.title.trim().slice(0, 200) : '';
    const artists = Array.isArray(track.artists)
        ? [...new Set(track.artists.filter(value => typeof value === 'string' && value.trim()).map(value => value.trim()))].join(', ') : '';
    const rawArtist = [track.artist, artists, track.uploader, track.channel]
        .find(value => typeof value === 'string' && value.trim()) || '';
    const artist = rawArtist.replace(/\s+- Topic$/i, '').trim().slice(0, 160);
    let duration = Number.isFinite(track.duration) && track.duration > 0 ? Math.round(track.duration) : null;
    if (!duration && typeof track.duration_string === 'string' && /^\d{1,3}(?::\d{2}){1,2}$/.test(track.duration_string)) {
        const seconds = track.duration_string.split(':').reduce((total, part) => total * 60 + Number(part), 0);
        if (seconds > 0) duration = seconds;
    }
    return { title, artist, duration };
}

async function readYoutubeMetadata(id) {
    if (!videoId(id)) throw new Error('Identificador de vídeo no válido.');
    const { stdout } = await execute(process.env.YT_DLP_PATH || 'yt-dlp', [
        '--ignore-config', '--no-playlist', '--skip-download', '--dump-single-json',
        '--no-warnings', '--socket-timeout', '6', '--retries', '0', '--extractor-retries', '0',
        '--', 'https://www.youtube.com/watch?v=' + id
    ], { windowsHide: true, timeout: 30000, maxBuffer: 2 * 1024 * 1024 });
    return youtubeMetadata(JSON.parse(stdout));
}

// Share a bounded pool and cache across searches so the Pi is not asked to resolve every result at once.
function createYoutubeMetadataEnricher({ readMetadata = readYoutubeMetadata, concurrency = 3,
    budgetMs = 60000, now = Date.now } = {}) {
    const cache = new Map();
    const pending = new Map();
    const waiting = [];
    let running = 0;
    function drain() {
        while (running < concurrency && waiting.length) {
            const { id, deadline, resolve } = waiting.shift();
            if (now() >= deadline) { pending.delete(id); resolve(null); continue; }
            running++;
            Promise.resolve().then(() => readMetadata(id)).catch(() => null).then(result => {
                if (result) {
                    const value = youtubeMetadata(result);
                    cache.set(id, { value, expires: now() + (value.artist && value.duration ? 6 * 3600000 : 60000) });
                } else cache.set(id, { value: null, expires: now() + 60000 });
                if (cache.size > 500) cache.delete(cache.keys().next().value);
                resolve(cache.get(id)?.value ?? null);
            }).finally(() => { running--; pending.delete(id); drain(); });
        }
    }
    function lookup(id, deadline) {
        const cached = cache.get(id);
        if (cached?.expires > now()) return Promise.resolve(cached.value);
        if (pending.has(id)) return pending.get(id);
        const request = new Promise(resolve => { waiting.push({ id, deadline, resolve }); });
        pending.set(id, request);
        drain();
        return request;
    }
    return async function enrich(tracks) {
        const deadline = now() + budgetMs;
        return Promise.all(tracks.map(async track => {
            if (!videoId(track.id) || (track.artist && track.duration)) return track;
            const metadata = await lookup(track.id, deadline);
            return metadata ? { ...track, artist: track.artist || metadata.artist, duration: track.duration || metadata.duration } : track;
        }));
    };
}

module.exports = { youtubeMetadata, createYoutubeMetadataEnricher, enrichYoutubeTracks: createYoutubeMetadataEnricher() };
