const timeTag = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const offsetTag = /^\[offset:([+-]?\d+)\]\s*$/i;

function parseTimestamp(minutes, seconds, fraction) {
    const centis = fraction ? Number((fraction + '000').slice(0, 3)) / 1000 : 0;
    return Number(minutes) * 60 + Number(seconds) + centis;
}

function parseLrc(text) {
    const raw = String(text || '').replace(/^\uFEFF/, '');
    const entries = [];
    let offset = 0;
    for (const rawLine of raw.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        const offsetMatch = offsetTag.exec(line);
        if (offsetMatch) { offset = Number(offsetMatch[1]) / 1000; continue; }
        const times = [];
        let match;
        let lastIndex = 0;
        timeTag.lastIndex = 0;
        while ((match = timeTag.exec(line))) {
            if (match.index !== lastIndex && line.slice(lastIndex, match.index).trim()) break;
            times.push(parseTimestamp(match[1], match[2], match[3]));
            lastIndex = timeTag.lastIndex;
        }
        if (times.length) {
            const content = line.slice(lastIndex).replace(/\s+/g, ' ').trim();
            for (const time of times) entries.push({ time: Math.max(0, time + offset), text: content });
        } else if (!/^\[[a-z#]+:[^\]]*\]$/i.test(line)) {
            entries.push({ time: null, text: line });
        }
    }
    const timed = entries.some(entry => entry.time !== null);
    if (timed) {
        entries.sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity));
        return { synced: true, lines: entries };
    }
    return { synced: false, lines: entries };
}

function lyricsResult(syncedLyrics, plainLyrics) {
    if (typeof syncedLyrics === 'string' && syncedLyrics.trim()) return parseLrc(syncedLyrics);
    if (typeof plainLyrics === 'string' && plainLyrics.trim()) {
        const lines = plainLyrics.split(/\r?\n/).map(text => ({ time: null, text: text.trim() })).filter(line => line.text);
        return { synced: false, lines };
    }
    return undefined;
}

function lrclibUrl(base, path, params) {
    const url = new URL(base.replace(/\/$/, '') + path);
    for (const [key, value] of Object.entries(params)) {
        if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
    }
    return url;
}

async function lookupLrclib({ title, artist, album, duration }, options = {}) {
    const fetchImpl = options.fetch || fetch;
    const base = options.base || process.env.LRCLIB_URL || 'https://lrclib.net';
    const timeout = options.timeout ?? 6000;
    const headers = { 'User-Agent': 'Nehli/1.0 (https://github.com/ManuelJSD/Nehli)', Accept: 'application/json' };
    const cleanTitle = String(title || '').trim().slice(0, 200);
    if (!cleanTitle) return undefined;
    const cleanArtist = String(artist || '').trim().slice(0, 200);
    const cleanAlbum = String(album || '').trim().slice(0, 200);
    const seconds = Number.isFinite(Number(duration)) && Number(duration) > 0 ? Math.round(Number(duration)) : undefined;
    const request = async url => {
        const response = await fetchImpl(url, { headers, redirect: 'error', signal: AbortSignal.timeout(timeout) });
        if (response.status === 404) return undefined;
        if (!response.ok) throw new Error('LRCLIB respondió ' + response.status + '.');
        return response.json();
    };
    const exactParams = { track_name: cleanTitle, artist_name: cleanArtist, album_name: cleanAlbum, duration: seconds };
    try {
        const exact = await request(lrclibUrl(base, '/api/get', exactParams));
        if (exact) {
            const parsed = lyricsResult(exact.syncedLyrics, exact.plainLyrics);
            if (parsed) return { source: 'lrclib', ...parsed };
        }
    } catch (error) {
        if (!/404/.test(String(error.message))) throw error;
    }
    const results = await request(lrclibUrl(base, '/api/search', { track_name: cleanTitle, artist_name: cleanArtist }));
    const candidates = Array.isArray(results) ? results : [];
    const score = candidate => {
        const titleMatch = String(candidate.trackName || '').toLocaleLowerCase('es').trim() === cleanTitle.toLocaleLowerCase('es');
        const artistMatch = !cleanArtist || String(candidate.artistName || '').toLocaleLowerCase('es').includes(cleanArtist.toLocaleLowerCase('es'));
        const durationMatch = seconds && Number.isFinite(Number(candidate.duration)) &&
            Math.abs(Number(candidate.duration) - seconds) <= 4;
        return (titleMatch ? 4 : 0) + (artistMatch ? 2 : 0) + (durationMatch ? 2 : 0) + (candidate.syncedLyrics ? 1 : 0);
    };
    for (const candidate of [...candidates].sort((a, b) => score(b) - score(a)).slice(0, 5)) {
        const parsed = lyricsResult(candidate.syncedLyrics, candidate.plainLyrics);
        if (parsed) return { source: 'lrclib', ...parsed };
    }
    return undefined;
}

module.exports = { parseLrc, lookupLrclib };
