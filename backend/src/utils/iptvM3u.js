const { createHash, randomUUID } = require('node:crypto');
const { lookup } = require('node:dns/promises');
const net = require('node:net');

const MAX_PLAYLIST_BYTES = 5 * 1024 * 1024;
const MAX_CHANNELS = 5000;
const MAX_TEXT = 240;

function safeUrl(value) {
    if (typeof value !== 'string' || value.length > 4096) return;
    try {
        const url = new URL(value.trim());
        if (!['http:', 'https:'].includes(url.protocol) || !url.hostname) return;
        return url.toString();
    } catch { return; }
}

function privateAddress(address) {
    if (net.isIPv4(address)) {
        const [a, b] = address.split('.').map(Number);
        return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) ||
            (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
            (a === 192 && b === 0) || (a === 192 && b === 2) || (a === 198 && (b === 18 || b === 19 || b === 51)) ||
            (a === 203 && b === 0) || a >= 224;
    }
    const lower = address.toLowerCase();
    if (lower.startsWith('::ffff:')) {
        const mapped = lower.slice(7);
        return net.isIPv4(mapped) ? privateAddress(mapped) : true;
    }
    return net.isIPv6(address) && (lower === '::' || lower === '::1' || lower.startsWith('fc') || lower.startsWith('fd') ||
        lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb') ||
        lower.startsWith('ff') || lower.startsWith('2001:db8:'));
}

async function safeSourceUrl(value) {
    const valueUrl = safeUrl(value);
    if (!valueUrl) return;
    const url = new URL(valueUrl);
    const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')) return;
    const addresses = net.isIP(hostname) ? [{ address: hostname }] : await lookup(hostname, { all: true, verbatim: true }).catch(() => []);
    if (!addresses.length || addresses.some(entry => privateAddress(entry.address))) return;
    return url.toString();
}

function attributes(line) {
    const result = {};
    const source = line.slice(line.indexOf(':') + 1).split(',')[0];
    const pattern = /([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s]+))/g;
    for (const match of source.matchAll(pattern)) result[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? '';
    return result;
}

function parseM3u(input, sourceId) {
    if (typeof input !== 'string' || Buffer.byteLength(input, 'utf8') > MAX_PLAYLIST_BYTES) {
        throw new Error('La lista M3U está vacía o supera los 5 MB.');
    }
    const lines = input.replace(/^\uFEFF/, '').split(/\r?\n/);
    if (!lines.some(line => /^\s*#EXTM3U(?:\s|$)/i.test(line))) throw new Error('El archivo no contiene una lista M3U válida.');
    const channels = [];
    let pending;
    for (const raw of lines) {
        const line = raw.trim();
        if (/^#EXTINF:/i.test(line)) {
            const comma = line.indexOf(',');
            const attrs = attributes(line);
            pending = {
                name: (comma >= 0 ? line.slice(comma + 1).trim() : '') || attrs['tvg-name'] || '',
                group: attrs['group-title'] || 'Sin grupo', logo: safeUrl(attrs['tvg-logo']), tvgId: attrs['tvg-id'] || ''
            };
            continue;
        }
        if (!line || line.startsWith('#') || !pending) continue;
        const url = safeUrl(line);
        if (!url) { pending = undefined; continue; }
        const name = pending.name.trim().slice(0, MAX_TEXT) || 'Canal ' + (channels.length + 1);
        const group = pending.group.trim().slice(0, MAX_TEXT) || 'Sin grupo';
        const id = createHash('sha256').update(sourceId + '\0' + url + '\0' + name).digest('hex').slice(0, 40);
        channels.push({ id, name, group, logo: pending.logo, tvgId: pending.tvgId.slice(0, 200), url });
        pending = undefined;
        if (channels.length > MAX_CHANNELS) throw new Error('La lista supera el máximo de 5000 canales.');
    }
    if (!channels.length) throw new Error('No se encontraron canales HTTP o HTTPS reproducibles.');
    return channels;
}

async function fetchPlaylist(sourceUrl) {
    const url = await safeSourceUrl(sourceUrl);
    if (!url) throw new Error('Indica una URL HTTP o HTTPS válida.');
    const response = await fetch(url, { signal: AbortSignal.timeout(20_000), redirect: 'error', headers: { Accept: 'audio/x-mpegurl, application/vnd.apple.mpegurl, text/plain, */*' } });
    if (!response.ok) throw new Error('La URL de la lista respondió con HTTP ' + response.status + '.');
    const length = Number(response.headers.get('content-length'));
    if (Number.isFinite(length) && length > MAX_PLAYLIST_BYTES) throw new Error('La lista supera los 5 MB.');
    const reader = response.body?.getReader();
    if (!reader) throw new Error('No se pudo leer la lista M3U.');
    const chunks = []; let size = 0;
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > MAX_PLAYLIST_BYTES) { await reader.cancel(); throw new Error('La lista supera los 5 MB.'); }
            chunks.push(Buffer.from(value));
        }
    } finally { reader.releaseLock(); }
    return Buffer.concat(chunks).toString('utf8');
}

function sourceName(value) {
    return typeof value === 'string' ? value.trim().slice(0, 120) : '';
}

function sourceId() { return randomUUID(); }

module.exports = { MAX_PLAYLIST_BYTES, fetchPlaylist, parseM3u, safeUrl, safeSourceUrl, sourceId, sourceName };
