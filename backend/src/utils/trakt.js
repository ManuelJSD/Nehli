const { createHash } = require('node:crypto');
const metadataCache = require('./metadataCache');
const { createLimiter } = require('./traktExplore');

const MAX_RESULTS = 10;
const discoveryCache = new Map();
const posters = new Map();
const discoveryLimit = 24;
const discoveryTtl = 5 * 60_000;
const requestLimit = createLimiter(4);

class TraktError extends Error {
    constructor(status, retryAfter) {
        super('La API de Trakt no está disponible.');
        this.status = status;
        this.retryAfter = retryAfter;
    }
}

function optionalString(value, maxLength = 120) {
    return typeof value === 'string' && value.trim() && value.length <= maxLength ? value.trim() : null;
}

function optionalDate(value) {
    return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) && value.length <= 40 ? value : null;
}

function mediaPoster(title, type, clientId) {
    for (const candidate of Array.isArray(title.images?.poster) ? title.images.poster : []) {
        const key = registerPoster(candidate);
        if (key) return key;
    }
    if (!clientId) return null;
    const id = title.ids?.trakt;
    if (!['movie', 'show'].includes(type) || !Number.isSafeInteger(id) || id < 1) return null;
    const key = createHash('sha256').update('trakt-title:' + type + ':' + id).digest('hex');
    return posterSource(key, { clientId, type, id });
}

function mapTitle(title, type, { clientId, rank } = {}) {
    const id = title?.ids?.trakt;
    if (!Number.isSafeInteger(id) || id < 1 || typeof title.title !== 'string') return null;
    return {
        id, type, title: title.title,
        year: Number.isInteger(title.year) ? title.year : null,
        overview: typeof title.overview === 'string' ? title.overview : '',
        rating: Number.isFinite(title.rating) && title.rating > 0 ? title.rating : null,
        votes: Number.isFinite(title.votes) && title.votes >= 0 ? title.votes : null,
        runtime: Number.isInteger(title.runtime) && title.runtime > 0 ? title.runtime : null,
        genres: Array.isArray(title.genres) ? [...new Set(title.genres.filter(genre => typeof genre === 'string'))] : [],
        status: typeof title.status === 'string' ? title.status : null,
        certification: optionalString(title.certification, 40),
        language: optionalString(title.language, 20),
        country: optionalString(title.country, 20),
        network: optionalString(title.network, 120),
        released: optionalDate(title.released),
        firstAired: optionalDate(title.first_aired),
        poster: mediaPoster(title, type, clientId),
        ...(Number.isFinite(rank) && rank > 0 && { rank })
    };
}

async function traktFetch(url, clientId, timeout = 6000) {
    return requestLimit(() => fetch(url, {
        headers: { Accept: 'application/json', 'User-Agent': 'Nehli/1.0', 'trakt-api-key': clientId, 'trakt-api-version': '2' },
        redirect: 'error',
        signal: AbortSignal.timeout(timeout)
    }));
}

async function searchTitles({ type, query, clientId }) {
    async function search(exact) {
        const url = new URL(`/search/${type}${exact ? '/exact' : ''}`, 'https://api.trakt.tv');
        url.search = new URLSearchParams({ query, limit: String(MAX_RESULTS), extended: 'full' });
        const response = await traktFetch(url, clientId, 5000);
        if (!response.ok) throw new TraktError(response.status, response.headers.get('retry-after'));
        const results = await response.json();
        if (!Array.isArray(results)) throw new TraktError(502);
        return results;
    }

    const matches = new Map();
    function add(results) {
        for (const result of results) {
            const item = result?.[type];
            const mapped = mapTitle(item, type, { clientId });
            if (!mapped || matches.has(mapped.id)) continue;
            matches.set(mapped.id, mapped);
            if (matches.size >= MAX_RESULTS) break;
        }
    }

    add(await search(true));
    if (matches.size < MAX_RESULTS) add(await search(false));
    return [...matches.values()];
}

function posterSource(key, source) {
    posters.delete(key);
    posters.set(key, source);
    if (posters.size > 2000) posters.delete(posters.keys().next().value);
    return key;
}

function registerPoster(value) {
    if (typeof value !== 'string' || !value) return null;
    try {
        const url = new URL(value.startsWith('https://') ? value : 'https://' + value);
        if (url.protocol === 'https:' && !url.username && !url.password && !url.port &&
            /^(?:media|walter-r\d+)\.trakt\.tv$/.test(url.hostname) &&
            (/^\/images\/(?:movies|shows)\/[\d/]+\/posters\/[\w/.-]+\.webp$/.test(url.pathname) ||
             /^\/(?:movies|shows)\/\d+\/[a-z]+\/poster\.webp$/.test(url.pathname))) {
            const key = createHash('sha256').update(url.href).digest('hex');
            return posterSource(key, url.href);
        }
    } catch { /* Leave the poster empty when Trakt does not supply a valid image. */ }
    return null;
}

async function loadPoster(key) {
    return metadataCache.load('cover', 'trakt-poster:' + key, 7 * 24 * 60 * 60_000, async () => {
        const source = posters.get(key);
        let url = source;
        if (source && typeof source === 'object') {
            const response = await traktFetch('https://api.trakt.tv/' + source.type + 's/' + source.id + '?extended=full',
                source.clientId, 6000);
            if (!response.ok) {
                await response.body?.cancel();
                return;
            }
            url = posters.get(mediaPoster(await response.json(), source.type, source.clientId));
        }
        if (!url) return;
        const response = await fetch(url, {
            headers: { 'User-Agent': 'Nehli/1.0', Accept: 'image/webp' },
            redirect: 'error', signal: AbortSignal.timeout(6000)
        });
        if (!response.ok || !response.body) {
            await response.body?.cancel();
            return;
        }
        const chunks = [];
        let length = 0;
        for await (const chunk of response.body) {
            length += chunk.length;
            if (length > metadataCache.maxBytes) return;
            chunks.push(chunk);
        }
        const data = Buffer.concat(chunks, length);
        if (data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') return data;
    });
}

function discoverTitles({ type, chart, page, clientId, query = '', filters = {}, limit = discoveryLimit }) {
    const key = JSON.stringify([type, query || chart, Boolean(query), page, clientId, filters, limit]);
    const cached = discoveryCache.get(key);
    if (cached && cached.expires > Date.now()) return cached.request;
    const request = (async () => {
        const url = new URL(query ? `/search/${type}` : `/${type}s/${chart}`, 'https://api.trakt.tv');
        url.search = new URLSearchParams({ page: String(page), limit: String(limit), extended: 'full', ...filters, ...(query && { query }) });
        const response = await traktFetch(url, clientId);
        if (!response.ok) throw new TraktError(response.status, response.headers.get('retry-after'));
        const rows = await response.json();
        if (!Array.isArray(rows)) throw new TraktError(502);
        const items = new Map();
        let rank = (page - 1) * limit;
        for (const row of rows) {
            rank++;
            const title = query ? row?.[type] : (row?.[type] ?? row);
            const mapped = mapTitle(title, type, { clientId, rank });
            if (!mapped || items.has(mapped.id)) continue;
            items.set(mapped.id, mapped);
        }
        const pageCount = Number(response.headers.get('x-pagination-page-count'));
        const more = Number.isSafeInteger(pageCount) && pageCount > 0 ? page < pageCount : rows.length === limit;
        const total = Number(response.headers.get('x-pagination-item-count'));
        return { items: [...items.values()], more, total: total > 0 ? total : undefined };
    })().catch(error => {
        if (discoveryCache.get(key)?.request === request) discoveryCache.delete(key);
        throw error;
    });
    discoveryCache.delete(key);
    discoveryCache.set(key, { request, expires: Date.now() + discoveryTtl });
    if (discoveryCache.size > 96) discoveryCache.delete(discoveryCache.keys().next().value);
    return request;
}

async function discoverAllTitles(options = {}) {
    const maxPages = Math.min(Math.max(1, Number(options.maxPages) || 10), 20);
    const items = new Map();
    let total;
    let page = 1;
    let truncated = false;
    let failure = false;
    while (page <= maxPages) {
        let batch;
        try {
            batch = await discoverTitles({ ...options, page, limit: 100 });
        } catch (error) {
            if (!items.size) throw error;
            failure = true;
            break;
        }
        if (batch.total !== undefined) total = batch.total;
        for (const item of batch.items) if (!items.has(item.id)) items.set(item.id, item);
        if (!batch.more) break;
        if (!batch.items.length || page === maxPages) {
            truncated = true;
            break;
        }
        page++;
    }
    const partial = truncated || failure;
    const warning = truncated
        ? 'Trakt tiene más resultados de los que se pueden reunir con estos filtros. Se muestran resultados parciales; añade filtros para acotar la búsqueda.'
        : failure
            ? 'No se pudieron cargar todas las páginas de Trakt. Los resultados pueden estar incompletos.'
            : '';
    return { items: [...items.values()], more: false, total, partial, warning };
}

module.exports = {
    searchTitles, discoverTitles, discoverAllTitles, loadPoster, mediaPoster, mapTitle, TraktError
};
