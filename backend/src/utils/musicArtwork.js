const disk = require('./metadataCache');

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const headers = { 'User-Agent': 'Nehli/1.0 (https://github.com/ManuelJSD/Nehli)' };
const normalize = value => String(value || '').normalize('NFC').trim().toLowerCase();
let requests = Promise.resolve();
let lastRequest = 0;

function validChoice(kind, id) {
    return ['release', 'release-group'].includes(kind) && typeof id === 'string' && uuid.test(id);
}

function search(artist, title, track = false) {
    const request = requests.then(async () => {
        await new Promise(resolve => setTimeout(resolve, Math.max(0, lastRequest + 1100 - Date.now())));
        lastRequest = Date.now();
        const quote = value => '"' + value.replace(/[\\"]/g, '\\$&') + '"';
        const entity = track ? 'recording' : 'release-group';
        const query = new URLSearchParams({ query: (track ? 'recording' : 'releasegroup') + ':' + quote(title) + ' AND artist:' + quote(artist), fmt: 'json', limit: '8' });
        const response = await fetch('https://musicbrainz.org/ws/2/' + entity + '?' + query,
            { headers, redirect: 'error', signal: AbortSignal.timeout(6000) });
        if (!response.ok) throw new Error('No se pudo consultar MusicBrainz.');
        const rows = (await response.json())[track ? 'recordings' : 'release-groups'];
        if (!Array.isArray(rows)) throw new Error('Respuesta de MusicBrainz no válida.');
        return rows.flatMap(row => {
            const credit = (row['artist-credit'] || []).map(item => (item.name || item.artist?.name || '') + (item.joinphrase || '')).join('');
            const releases = track ? (row.releases || []).slice(0, 3) : [row];
            return releases.flatMap(release => {
                const group = track ? release['release-group']?.id : release.id;
                const kind = group ? 'release-group' : 'release';
                const id = group || release.id;
                if (!validChoice(kind, id)) return [];
                return [{ id, kind, title: String(release.title || row.title || '').slice(0, 200),
                    artist: credit.slice(0, 200), match: normalize(row.title) === normalize(title) && normalize(credit) === normalize(artist) }];
            });
        }).filter((entry, index, entries) => entries.findIndex(item => item.id === entry.id) === index).slice(0, 8);
    });
    requests = request.catch(() => {});
    return request;
}

function cover(kind, id) {
    if (!validChoice(kind, id)) return;
    return disk.load('cover', 'music:archive:' + kind + ':' + id, Infinity, async () => {
        let url = new URL('https://coverartarchive.org/' + kind + '/' + id + '/front-500');
        const signal = AbortSignal.timeout(7000);
        for (let hop = 0; hop < 4; hop++) {
            const response = await fetch(url, { headers, signal, redirect: 'manual' });
            if (response.status === 404) { await response.body?.cancel(); return; }
            if (response.status >= 300 && response.status < 400) {
                const location = response.headers.get('location');
                await response.body?.cancel();
                if (!location) return;
                url = new URL(location, url);
                if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port ||
                    !/^(?:coverartarchive\.org|(?:[a-z0-9-]+\.)*archive\.org)$/.test(url.hostname)) return;
                url.protocol = 'https:';
                continue;
            }
            if (!response.ok || !response.body) {
                await response.body?.cancel();
                throw new Error('No se pudo descargar la portada.');
            }
            const chunks = [];
            let size = 0;
            for await (const chunk of response.body) {
                size += chunk.length;
                if (size > disk.maxBytes) return;
                chunks.push(chunk);
            }
            const data = Buffer.concat(chunks, size);
            if (imageType(data)) return data;
            return;
        }
    });
}

function imageType(bytes) {
    if (bytes?.[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
    if (bytes?.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png';
    if (bytes?.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
}

module.exports = { search, cover, imageType, validChoice };
