const KINDS = ['movie', 'show'];
const CHARTS = ['popular', 'trending'];
const GENRES = [
    'action', 'adventure', 'animation', 'biography', 'comedy', 'crime', 'documentary', 'drama',
    'family', 'fantasy', 'film-noir', 'game-show', 'history', 'home-and-garden', 'horror', 'music',
    'musical', 'mystery', 'news', 'reality', 'romance', 'science-fiction', 'short', 'sport',
    'talk-show', 'thriller', 'war', 'western'
];
const STATUSES = ['returning series', 'planned', 'in production', 'ended', 'canceled', 'upcoming'];
const SORTS = [
    'popular', 'score', 'score_asc', 'newest', 'oldest', 'runtime', 'runtime_asc', 'votes', 'title', 'random'
];
const LISTS = ['', 'watchlist', 'watched', 'unwatched'];
const MAX_VIEWS = 30;
const MAX_EXCLUDE_IDS = 500;
const MAX_QUERY = 120;
const MAX_GENRES = 40;

function optionalInt(value, min, max, fallback = 0) {
    if (value === undefined || value === null || value === '') return fallback;
    return Number.isInteger(value) && value >= min && value <= max ? value : null;
}

function optionalScore(value, fallback = 0) {
    if (value === undefined || value === null || value === '') return fallback;
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 10
        ? Math.round(value * 100) / 100 : null;
}

function optionalYear(value, min, max) {
    if (value === undefined || value === null || value === '' || value === 0) return 0;
    return Number.isInteger(value) && value >= min && value <= max ? value : null;
}

function validGenres(value) {
    const list = value === undefined ? [] : value;
    return Array.isArray(list) && list.length <= MAX_GENRES &&
        list.every(genre => typeof genre === 'string' && GENRES.includes(genre)) ? [...new Set(list)] : null;
}

function unwrapBody(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
    if (body.filters !== undefined) {
        if (!body.filters || typeof body.filters !== 'object' || Array.isArray(body.filters)) return null;
        const merged = { ...body.filters };
        for (const key of ['limit', 'offset', 'seed', 'draw', 'weighted', 'previousId', 'excludeIds']) {
            if (body[key] !== undefined) merged[key] = body[key];
        }
        return { ...merged, kind: body.kind, chart: body.chart, query: body.query };
    }
    return body;
}

function parseExploreFilters(body, currentYear = new Date().getFullYear()) {
    const source = unwrapBody(body);
    if (!source) return null;
    const {
        kind, chart = 'popular', query = '', include, exclude, match = 'all', from, to,
        minScore, maxScore, minVotes, maxVotes, minRuntime, maxRuntime,
        status = '', certification = '', language = '', country = '', network = '',
        list = '', library = false, hideDismissed = true, draw = false, weighted = false,
        sort = 'popular', previousId = 0
    } = source;
    if (!KINDS.includes(kind) || !CHARTS.includes(chart) ||
        typeof query !== 'string' || query.length > MAX_QUERY) return null;
    const cleanQuery = query.trim();
    const includeGenres = validGenres(include);
    const excludeGenres = validGenres(exclude);
    if (!includeGenres || !excludeGenres || !['all', 'any'].includes(match) ||
        !LISTS.includes(list) || typeof library !== 'boolean' || typeof hideDismissed !== 'boolean' ||
        typeof draw !== 'boolean' || typeof weighted !== 'boolean' || !SORTS.includes(sort) ||
        !Number.isSafeInteger(previousId) || previousId < 0) return null;

    const cleanFrom = optionalYear(from, 1870, currentYear + 5);
    const cleanTo = optionalYear(to, 1870, currentYear + 5);
    if (cleanFrom === null || cleanTo === null || (cleanFrom > 0 && cleanTo > 0 && cleanFrom > cleanTo)) return null;

    const cleanStatus = status === undefined ? '' : status;
    if (typeof cleanStatus !== 'string' || !['', ...STATUSES].includes(cleanStatus) ||
        (kind !== 'show' && cleanStatus !== '')) return null;

    const cleanCertification = typeof certification === 'string' ? certification.trim() : null;
    const cleanLanguage = typeof language === 'string' ? language.trim().toLowerCase() : null;
    const cleanCountry = typeof country === 'string' ? country.trim().toLowerCase() : null;
    const cleanNetwork = typeof network === 'string' ? network.trim() : null;
    if (cleanCertification === null || cleanCertification.length > 20 || !/^[A-Za-z0-9 +/.-]*$/.test(cleanCertification) ||
        cleanLanguage === null || (cleanLanguage !== '' && !/^[a-z]{2}$/.test(cleanLanguage)) ||
        cleanCountry === null || (cleanCountry !== '' && !/^[a-z]{2}$/.test(cleanCountry)) ||
        cleanNetwork === null || cleanNetwork.length > 80) return null;

    const cleanMinScore = optionalScore(minScore);
    const cleanMaxScore = optionalScore(maxScore);
    const cleanMinVotes = optionalInt(minVotes, 0, 100_000_000);
    const cleanMaxVotes = optionalInt(maxVotes, 0, 100_000_000);
    const cleanMinRuntime = optionalInt(minRuntime, 0, 10000);
    const cleanMaxRuntime = optionalInt(maxRuntime, 0, 10000);
    const limit = optionalInt(source.limit, 0, 100);
    const offset = optionalInt(source.offset, 0, 1_000_000);
    const seed = optionalInt(source.seed, 0, 2_147_483_647);
    if ([cleanMinScore, cleanMaxScore, cleanMinVotes, cleanMaxVotes, cleanMinRuntime, cleanMaxRuntime,
        limit, offset, seed].some(value => value === null)) return null;
    if (cleanMaxScore > 0 && cleanMinScore > cleanMaxScore) return null;
    if (cleanMaxVotes > 0 && cleanMinVotes > cleanMaxVotes) return null;
    if (cleanMaxRuntime > 0 && cleanMinRuntime > cleanMaxRuntime) return null;

    const excludeIds = source.excludeIds === undefined ? [] : source.excludeIds;
    if (!Array.isArray(excludeIds) || excludeIds.length > MAX_EXCLUDE_IDS ||
        !excludeIds.every(id => Number.isInteger(id) && id > 0 && id <= 0xffffffff)) return null;

    return {
        kind, chart, query: cleanQuery, include: includeGenres, exclude: excludeGenres, match,
        from: cleanFrom, to: cleanTo,
        minScore: cleanMinScore, maxScore: cleanMaxScore,
        minVotes: cleanMinVotes, maxVotes: cleanMaxVotes,
        minRuntime: cleanMinRuntime, maxRuntime: cleanMaxRuntime,
        status: cleanStatus, certification: cleanCertification,
        language: cleanLanguage, country: cleanCountry, network: cleanNetwork,
        list, library, hideDismissed, sort, draw, weighted, previousId,
        excludeIds: [...new Set(excludeIds)], limit, offset, seed
    };
}

function viewConfig(filters) {
    return {
        kind: filters.kind,
        chart: filters.chart,
        query: filters.query,
        filters: {
            include: filters.include, exclude: filters.exclude, match: filters.match,
            from: filters.from, to: filters.to,
            minScore: filters.minScore, maxScore: filters.maxScore,
            minVotes: filters.minVotes, maxVotes: filters.maxVotes,
            minRuntime: filters.minRuntime, maxRuntime: filters.maxRuntime,
            status: filters.status, certification: filters.certification,
            language: filters.language, country: filters.country, network: filters.network,
            list: filters.list, library: filters.library, hideDismissed: filters.hideDismissed,
            sort: filters.sort
        }
    };
}

function parseViewConfig(body) {
    const filters = parseExploreFilters(body);
    return filters ? viewConfig(filters) : null;
}

function normalizeViewName(value) {
    if (typeof value !== 'string') return null;
    const name = value.trim();
    if (!name || name.length > 60 || /[\\/\u0000-\u001f]/.test(name)) return null;
    return name;
}

function nativeFilters(filters) {
    const result = {};
    if (filters.include.length) result.genres = filters.include.join(',');
    if (filters.from || filters.to) result.years = (filters.from || 1870) + '-' + (filters.to || 9999);
    if (filters.minScore > 0 || filters.maxScore > 0) {
        const min = filters.minScore > 0 ? Math.ceil(filters.minScore * 10) : 0;
        const max = filters.maxScore > 0 ? Math.floor(filters.maxScore * 10) : 100;
        result.ratings = min + '-' + max;
    }
    if (filters.minRuntime > 0 || filters.maxRuntime > 0) {
        result.runtimes = (filters.minRuntime || 1) + '-' + (filters.maxRuntime || 10000);
    }
    if (filters.kind === 'show' && filters.status) result.status = filters.status;
    if (filters.certification) result.certifications = filters.certification;
    if (filters.language) result.languages = filters.language;
    if (filters.country) result.countries = filters.country;
    if (filters.network) result.networks = filters.network;
    return result;
}

function isDismissed(dismissed, item) {
    if (!dismissed) return false;
    return dismissed.has(item.id) || dismissed.has(item.type + ':' + item.id);
}

function matchesFilters(item, filters, { personal, dismissed, ignoreYears = false } = {}) {
    if (filters.hideDismissed && isDismissed(dismissed, item)) return false;
    if (filters.kind && item.type && item.type !== filters.kind) return false;
    if (!ignoreYears && (filters.from > 0 || filters.to > 0)) {
        const year = Number(item.year);
        if (Number.isInteger(year) && year > 0 &&
            ((filters.from > 0 && year < filters.from) || (filters.to > 0 && year > filters.to))) return false;
    }
    if (filters.list) {
        const watched = Boolean(personal?.watched?.has(item.id));
        const inWatchlist = Boolean(personal?.inWatchlist?.has(item.id));
        if (filters.list === 'watchlist' && !inWatchlist) return false;
        if (filters.list === 'watched' && !watched) return false;
        if (filters.list === 'unwatched' && watched) return false;
    }
    const genres = Array.isArray(item.genres) ? item.genres : [];
    if (filters.include.length && (filters.match === 'all'
        ? !filters.include.every(genre => genres.includes(genre))
        : !filters.include.some(genre => genres.includes(genre)))) return false;
    if (filters.exclude.some(genre => genres.includes(genre))) return false;
    if (filters.status && item.status !== filters.status) return false;
    const score = Number.isFinite(item.rating) ? item.rating : null;
    if (filters.minScore > 0 && (score ?? 0) < filters.minScore) return false;
    if (filters.maxScore > 0 && (score === null || score > filters.maxScore)) return false;
    const votes = Number.isFinite(item.votes) ? item.votes : 0;
    if (filters.minVotes > 0 && votes < filters.minVotes) return false;
    if (filters.maxVotes > 0 && votes > filters.maxVotes) return false;
    const runtime = Number.isInteger(item.runtime) && item.runtime > 0 ? item.runtime : 0;
    if (filters.minRuntime > 0 && (runtime === 0 || runtime < filters.minRuntime)) return false;
    if (filters.maxRuntime > 0 && (runtime === 0 || runtime > filters.maxRuntime)) return false;
    const matchesText = (value, expected) => typeof value === 'string' && value.toLowerCase() === expected.toLowerCase();
    if (filters.certification && !matchesText(item.certification, filters.certification)) return false;
    if (filters.language && !matchesText(item.language, filters.language)) return false;
    if (filters.country && !matchesText(item.country, filters.country)) return false;
    if (filters.network && !(typeof item.network === 'string' &&
        item.network.toLowerCase().includes(filters.network.toLowerCase()))) return false;
    return true;
}

function seededRandom(seed) {
    let state = (seed || 1) >>> 0;
    return () => {
        state = (state + 0x6D2B79F5) >>> 0;
        let value = state;
        value = Math.imul(value ^ (value >>> 15), value | 1);
        value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
        return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
}

function sortItems(items, sort = 'popular', seed = 0) {
    const sorted = [...items];
    const max = Number.MAX_SAFE_INTEGER;
    const rank = item => Number.isFinite(item.rank) && item.rank > 0 ? item.rank : max;
    const positive = value => Number.isFinite(value) && value > 0 ? value : 0;
    const year = item => Number(item.year) > 0 ? Number(item.year) : max;
    if (sort === 'random') {
        const random = seededRandom(seed);
        for (let index = sorted.length - 1; index > 0; index--) {
            const pick = Math.floor(random() * (index + 1));
            [sorted[index], sorted[pick]] = [sorted[pick], sorted[index]];
        }
        return sorted;
    }
    return sorted.sort((a, b) => {
        let result = 0;
        switch (sort) {
            case 'score': result = (b.rating ?? 0) - (a.rating ?? 0); break;
            case 'score_asc': result = (a.rating ?? 11) - (b.rating ?? 11); break;
            case 'newest': result = (Number(b.year) || 0) - (Number(a.year) || 0); break;
            case 'oldest': result = year(a) - year(b); break;
            case 'runtime': result = positive(b.runtime) - positive(a.runtime); break;
            case 'runtime_asc': result = (a.runtime > 0 ? a.runtime : max) - (b.runtime > 0 ? b.runtime : max); break;
            case 'votes': result = positive(b.votes) - positive(a.votes); break;
            case 'title': result = String(a.title || '').localeCompare(String(b.title || ''), 'es', { sensitivity: 'base' }); break;
            case 'popular': result = rank(a) - rank(b); break;
            default: result = 0;
        }
        if (result !== 0 && Number.isFinite(result)) return result;
        const fallback = rank(a) - rank(b);
        if (fallback) return fallback;
        return a.id - b.id;
    });
}

function paginate(items, limit = 0, offset = 0) {
    const total = items.length;
    if (!limit) return { items: offset ? items.slice(offset) : items, total, more: false };
    const page = items.slice(offset, offset + limit);
    return { items: page, total, more: offset + page.length < total };
}

function pickWeighted(items, weighted = false, random = Math.random) {
    if (!items.length) return undefined;
    if (!weighted) return items[Math.floor(random() * items.length)];
    const weights = items.map(item => {
        const score = Number.isFinite(item.rating) ? item.rating : Number.isFinite(item.mean) ? item.mean : 5;
        return Math.max(0.05, score - 4) ** 2;
    });
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    let roll = random() * total;
    for (let index = 0; index < items.length; index++) {
        roll -= weights[index];
        if (roll <= 0) return items[index];
    }
    return items[items.length - 1];
}

function createLimiter(concurrency = 4) {
    let active = 0;
    const queue = [];
    const next = () => {
        while (active < concurrency && queue.length) {
            const { task, resolve, reject } = queue.shift();
            active++;
            Promise.resolve().then(task).then(resolve, reject).finally(() => { active--; next(); });
        }
    };
    return task => new Promise((resolve, reject) => { queue.push({ task, resolve, reject }); next(); });
}

module.exports = {
    KINDS, CHARTS, GENRES, STATUSES, SORTS, LISTS, MAX_VIEWS, MAX_EXCLUDE_IDS, MAX_QUERY,
    parseExploreFilters, viewConfig, parseViewConfig, normalizeViewName, nativeFilters,
    matchesFilters, sortItems, paginate, pickWeighted, createLimiter
};
