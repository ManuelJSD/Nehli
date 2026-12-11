const MAX_RESULTS = 10;
const discoveryCache = new Map();
const discoveryLimit = 24;
const discoveryTtl = 5 * 60_000;

class TraktError extends Error {
    constructor(status, retryAfter) {
        super('La API de Trakt no está disponible.');
        this.status = status;
        this.retryAfter = retryAfter;
    }
}

async function searchTitles({ type, query, clientId }) {
    async function search(exact) {
        const url = new URL(`/search/${type}${exact ? '/exact' : ''}`, 'https://api.trakt.tv');
        url.search = new URLSearchParams({ query, limit: String(MAX_RESULTS), extended: 'full' });
        const response = await fetch(url, {
            headers: { Accept: 'application/json', 'User-Agent': 'Nehli/1.0', 'trakt-api-key': clientId, 'trakt-api-version': '2' },
            redirect: 'error',
            signal: AbortSignal.timeout(5000)
        });
        if (!response.ok) throw new TraktError(response.status, response.headers.get('retry-after'));
        const results = await response.json();
        if (!Array.isArray(results)) throw new TraktError(502);
        return results;
    }

    const matches = new Map();
    function add(results) {
        for (const result of results) {
            const item = result?.[type];
            const id = item?.ids?.trakt;
            if (!Number.isSafeInteger(id) || id <= 0 || typeof item.title !== 'string' || matches.has(id)) continue;
            matches.set(id, { id, type, title: item.title, year: Number.isInteger(item.year) ? item.year : null,
                overview: typeof item.overview === 'string' ? item.overview : '',
                rating: Number.isFinite(item.rating) && item.rating > 0 ? item.rating : null,
                runtime: Number.isInteger(item.runtime) && item.runtime > 0 ? item.runtime : null
            });
            if (matches.size >= MAX_RESULTS) break;
        }
    }

    add(await search(true));
    if (matches.size < MAX_RESULTS) add(await search(false));
    return [...matches.values()];
}

function posterUrl(value) {
    if (typeof value !== 'string' || !value) return null;
    try {
        const url = new URL(value.startsWith('https://') ? value : 'https://' + value);
        if (url.protocol === 'https:' && !url.username && !url.password && !url.port &&
            url.hostname.endsWith('.trakt.tv') && url.pathname.startsWith('/images/')) return url.href;
    } catch { /* Leave the poster empty when Trakt does not supply a valid image. */ }
    return null;
}

function discoverTitles({ type, chart, page, clientId }) {
    const key = JSON.stringify([type, chart, page, clientId]);
    const cached = discoveryCache.get(key);
    if (cached && cached.expires > Date.now()) return cached.request;
    const request = (async () => {
        const url = new URL(`/${type}s/${chart}`, 'https://api.trakt.tv');
        url.search = new URLSearchParams({ page: String(page), limit: String(discoveryLimit), extended: 'full' });
        const response = await fetch(url, {
            headers: { Accept: 'application/json', 'User-Agent': 'Nehli/1.0', 'trakt-api-key': clientId, 'trakt-api-version': '2' },
            redirect: 'error',
            signal: AbortSignal.timeout(6000)
        });
        if (!response.ok) throw new TraktError(response.status, response.headers.get('retry-after'));
        const rows = await response.json();
        if (!Array.isArray(rows)) throw new TraktError(502);
        const items = new Map();
        for (const row of rows) {
            const title = chart === 'trending' ? row?.[type] : row;
            const id = title?.ids?.trakt;
            if (!Number.isSafeInteger(id) || id < 1 || typeof title.title !== 'string' || items.has(id)) continue;
            items.set(id, {
                id, type, title: title.title, year: Number.isInteger(title.year) ? title.year : null,
                overview: typeof title.overview === 'string' ? title.overview : '',
                rating: Number.isFinite(title.rating) && title.rating > 0 ? title.rating : null,
                runtime: Number.isInteger(title.runtime) && title.runtime > 0 ? title.runtime : null,
                poster: posterUrl(title.images?.poster?.[0])
            });
        }
        const pageCount = Number(response.headers.get('x-pagination-page-count'));
        const more = Number.isSafeInteger(pageCount) && pageCount > 0 ? page < pageCount : rows.length === discoveryLimit;
        return { items: [...items.values()], more };
    })().catch(error => {
        if (discoveryCache.get(key)?.request === request) discoveryCache.delete(key);
        throw error;
    });
    discoveryCache.delete(key);
    discoveryCache.set(key, { request, expires: Date.now() + discoveryTtl });
    if (discoveryCache.size > 48) discoveryCache.delete(discoveryCache.keys().next().value);
    return request;
}

module.exports = { searchTitles, discoverTitles };
