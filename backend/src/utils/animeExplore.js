const SEASONS = ['winter', 'spring', 'summer', 'fall'];
const FORMATS = ['tv', 'movie', 'ova', 'ona', 'special', 'tv_special'];
const STATUSES = ['watching', 'completed', 'on_hold', 'dropped', 'plan_to_watch'];
const LIST_VALUES = ['', 'unseen', 'unlisted', ...STATUSES];
const SOURCES = ['other', 'original', 'manga', '4_koma_manga', 'light_novel', 'novel', 'anime',
    'web_manga', 'digital_manga', 'music', 'game', 'card_game', 'visual_novel', 'manhwa', 'manhua', 'unknown'];
const RATINGS = ['g', 'pg', 'pg_13', 'r', 'r_plus', 'rx'];
const SORTS = ['popular', 'score', 'score_asc', 'newest', 'oldest', 'episodes', 'episodes_asc',
    'duration', 'duration_asc', 'title', 'random'];
const MAX_YEARS = 10;
const MAX_VIEWS = 30;
const MAX_EXCLUDE_IDS = 500;

function optionalInt(value, min, max, fallback = 0) {
    if (value === undefined || value === null || value === '') return fallback;
    return Number.isInteger(value) && value >= min && value <= max ? value : null;
}

function optionalScore(value, fallback = 0) {
    if (value === undefined || value === null || value === '') return fallback;
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 10
        ? Math.round(value * 100) / 100 : null;
}

function validFormats(value, fallback) {
    const list = value === undefined ? fallback : value;
    if (!Array.isArray(list) || list.length > 6 || !list.every(item => FORMATS.includes(item))) return null;
    return [...new Set(list)];
}

function validTags(value) {
    const list = value === undefined ? [] : value;
    return Array.isArray(list) && list.length <= 100 &&
        list.every(id => Number.isInteger(id) && id > 0 && id <= 999) ? [...new Set(list)] : null;
}

function parseExploreFilters(body, currentYear = new Date().getFullYear()) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
    const { from, to, match = 'all', studio = '', airing = '', list = '', library = false,
        hideDismissed = true, season = '', source = '', rating = '', q = '', draw = false, weighted = false,
        allPending = false, allListed = false, sort = 'popular', previousId = 0 } = body;
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1917 || to < from ||
        to > currentYear + 2 || to - from >= MAX_YEARS) return null;
    if (typeof q !== 'string' || q.trim().length > 100) return null;
    const include = validTags(body.include);
    const exclude = validTags(body.exclude);
    const formats = validFormats(body.formats, []);
    const excludeFormats = validFormats(body.excludeFormats, []);
    if (!include || !exclude || !formats || !excludeFormats || !['all', 'any'].includes(match) ||
        typeof studio !== 'string' || studio.length > 100 ||
        !['', 'finished_airing', 'currently_airing', 'not_yet_aired'].includes(airing) ||
        !LIST_VALUES.includes(list) || typeof library !== 'boolean' || typeof hideDismissed !== 'boolean' ||
        !['', ...SEASONS].includes(season) || !['', ...SOURCES].includes(source) ||
        !['', ...RATINGS].includes(rating) || typeof draw !== 'boolean' || typeof weighted !== 'boolean' ||
        typeof allPending !== 'boolean' || typeof allListed !== 'boolean' ||
        !SORTS.includes(sort) || !Number.isSafeInteger(previousId) || previousId < 0) return null;
    const minEpisodes = optionalInt(body.minEpisodes, 0, 9999);
    const maxEpisodes = optionalInt(body.maxEpisodes, 0, 9999);
    const maxMinutes = optionalInt(body.maxMinutes, 0, 60000);
    const minScore = optionalScore(body.minScore);
    const maxScore = optionalScore(body.maxScore);
    const minMembers = optionalInt(body.minMembers, 0, 100_000_000);
    const maxMembers = optionalInt(body.maxMembers, 0, 100_000_000);
    const limit = optionalInt(body.limit, 0, 500);
    const offset = optionalInt(body.offset, 0, 1_000_000);
    const seed = optionalInt(body.seed, 0, 2_147_483_647);
    if ([minEpisodes, maxEpisodes, maxMinutes, minScore, maxScore, minMembers, maxMembers, limit, offset, seed]
        .some(value => value === null)) return null;
    if (maxEpisodes > 0 && minEpisodes > maxEpisodes) return null;
    if (maxScore > 0 && minScore > maxScore) return null;
    if (maxMembers > 0 && minMembers > maxMembers) return null;
    if (allPending && (!draw || list !== 'plan_to_watch')) return null;
    if (allListed && (!draw || !STATUSES.includes(list))) return null;
    const excludeIds = body.excludeIds === undefined ? [] : body.excludeIds;
    if (!Array.isArray(excludeIds) || excludeIds.length > MAX_EXCLUDE_IDS ||
        !excludeIds.every(id => Number.isInteger(id) && id > 0 && id <= 0xffffffff)) return null;
    return {
        from, to, include, exclude, match, formats, excludeFormats, studio: studio.trim(),
        minEpisodes, maxEpisodes, maxMinutes, minScore, maxScore, minMembers, maxMembers,
        airing, season, source, rating, list, library, hideDismissed, q: q.trim(),
        sort, draw, weighted, allPending, allListed: allListed || allPending,
        previousId, excludeIds: [...new Set(excludeIds)], limit, offset, seed
    };
}

function normalizeViewName(value) {
    if (typeof value !== 'string') return null;
    const name = value.trim();
    if (!name || name.length > 60 || /[\\/\u0000-\u001f]/.test(name)) return null;
    return name;
}

function matchesFilters(item, filters, { trackedStatus, dismissed, ignoreYears = false } = {}) {
    if (filters.hideDismissed && dismissed?.has(item.id)) return false;
    if (!ignoreYears) {
        const year = Number(item.year);
        if (Number.isInteger(year) && year > 0 && (year < filters.from || year > filters.to)) return false;
    }
    const status = trackedStatus;
    const listMatches = !filters.list || (filters.list === 'unseen' ? status !== 'completed' :
        filters.list === 'unlisted' ? !status : status === filters.list);
    if (!listMatches) return false;
    const genreIds = Array.isArray(item.genreIds) ? item.genreIds : [];
    if (filters.include.length && (filters.match === 'all'
        ? !filters.include.every(id => genreIds.includes(id))
        : !filters.include.some(id => genreIds.includes(id)))) return false;
    if (filters.exclude.some(id => genreIds.includes(id))) return false;
    if (filters.formats.length && !filters.formats.includes(item.format)) return false;
    if (filters.excludeFormats.length && filters.excludeFormats.includes(item.format)) return false;
    const studioQuery = filters.studio.trim().toLowerCase();
    if (studioQuery && !(Array.isArray(item.studios) && item.studios.some(name => typeof name === 'string' && name.toLowerCase().includes(studioQuery)))) return false;
    if (filters.airing && item.airingStatus !== filters.airing) return false;
    if (filters.season && item.season !== filters.season) return false;
    if (filters.source && item.source !== filters.source) return false;
    if (filters.rating && item.rating !== filters.rating) return false;
    const mean = Number.isFinite(item.mean) ? item.mean : null;
    if (filters.minScore > 0 && (mean ?? 0) < filters.minScore) return false;
    if (filters.maxScore > 0 && (mean === null || mean > filters.maxScore)) return false;
    const episodes = Number.isInteger(item.episodes) && item.episodes > 0 ? item.episodes : 0;
    if (filters.minEpisodes > 0 && (episodes === 0 || episodes < filters.minEpisodes)) return false;
    if (filters.maxEpisodes > 0 && (episodes === 0 || episodes > filters.maxEpisodes)) return false;
    if (filters.maxMinutes > 0) {
        if (episodes === 0 || !(item.episodeDuration > 0) || episodes * item.episodeDuration > filters.maxMinutes * 60) return false;
    }
    const members = Number.isFinite(item.members) ? item.members : (Number(item.popularity) || 0);
    if (filters.minMembers > 0 && members < filters.minMembers) return false;
    // Un recuento ausente (0) no debe vaciar el filtro «hasta X miembros».
    if (filters.maxMembers > 0 && members > filters.maxMembers) return false;
    return true;
}

function durationSeconds(item) {
    const episodes = Number.isInteger(item.episodes) && item.episodes > 0 ? item.episodes : 0;
    return episodes && item.episodeDuration > 0 ? episodes * item.episodeDuration : 0;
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
    const year = item => Number(item.year) > 0 ? Number(item.year) : max;
    const total = item => durationSeconds(item) || max;
    const byId = (a, b) => a.id - b.id;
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
            case 'score': result = (b.mean ?? 0) - (a.mean ?? 0); break;
            case 'score_asc': result = (a.mean ?? 11) - (b.mean ?? 11); break;
            case 'newest': result = (Number(b.year) || 0) - (Number(a.year) || 0); break;
            case 'oldest': result = year(a) - year(b); break;
            case 'episodes': result = (b.episodes || 0) - (a.episodes || 0); break;
            case 'episodes_asc': result = (a.episodes > 0 ? a.episodes : max) - (b.episodes > 0 ? b.episodes : max); break;
            case 'duration': result = durationSeconds(b) - durationSeconds(a); break;
            case 'duration_asc': result = total(a) - total(b); break;
            case 'title': result = String(a.title || '').localeCompare(String(b.title || ''), 'es', { sensitivity: 'base' }); break;
            case 'popular': result = (Number(b.popularity) || 0) - (Number(a.popularity) || 0); break;
            default: result = 0;
        }
        if (result !== 0 && Number.isFinite(result)) return result;
        if (sort === 'popular') return byId(a, b);
        if (sort === 'score' || sort === 'score_asc' || sort === 'newest' || sort === 'episodes' || sort === 'duration') {
            const fallback = (Number(b.popularity) || 0) - (Number(a.popularity) || 0);
            if (fallback) return fallback;
        }
        return byId(a, b);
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
        const mean = Number.isFinite(item.mean) ? item.mean : 5;
        return Math.max(0.05, mean - 4) ** 2;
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
    SEASONS, FORMATS, STATUSES, LIST_VALUES, SOURCES, RATINGS, SORTS, MAX_YEARS, MAX_VIEWS,
    parseExploreFilters, normalizeViewName, matchesFilters, sortItems, paginate, pickWeighted, createLimiter
};
