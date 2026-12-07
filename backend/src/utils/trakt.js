const MAX_RESULTS = 10;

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

module.exports = { searchTitles };
