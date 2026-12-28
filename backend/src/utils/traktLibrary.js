const TYPES = { peliculas: 'movie', series: 'show' };

function displayName(rawTitle) {
    return rawTitle.replace(/\.(?:mkv|mp4|avi|webm|mov|m4v|ts|wmv|mpg)$/i, '')
        .replace(/\[[^\]]+\]|\{[^}]+\}/g, ' ')
        .replace(/(?:[\s._-]+)(?:\d{3,4}p|4k|web[ .-]?dl|blu[ .-]?ray|b[dr]rip|x26[45]|hevc)\b.*$/i, '')
        .replace(/_/g, ' ').replace(/(?<=\w)\.(?=\w)/g, ' ').replace(/\s+/g, ' ').replace(/[-–. ]+$/, '').trim()
        || rawTitle;
}

function normalizeTitle(value) {
    return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
        .replace(/[^\p{Letter}\p{Number}]+/gu, ' ').replace(/\s+/g, ' ').trim();
}

function libraryIdentity(rawTitle, type) {
    let label = displayName(rawTitle);
    let releaseYear = Number(label.match(/\((\d{4})\)\s*$/)?.[1]) || null;
    if (!releaseYear) {
        const tagged = String(rawTitle).match(
            /[._\s-]+((?:19|20)\d{2})(?=[._\s-]+(?:720p|1080p|2160p|4k|web|bluray|bdrip|x26[45]|hevc))/i)?.[1];
        if (tagged) {
            releaseYear = Number(tagged);
            label = label.replace(new RegExp('[._\\s-]+' + tagged + '$'), '').trim();
        }
    }
    if (type === 'show') label = label.replace(/\s+(?:temporada|season|s)\s*\d{1,2}$/i, '').trim();
    const title = releaseYear ? label.replace(/\s*\(\d{4}\)\s*$/, '').trim() : label;
    return { key: normalizeTitle(title), year: releaseYear };
}

function categoryType(category) {
    const normalized = typeof category === 'string' ? category.normalize('NFC').toLowerCase() : '';
    return TYPES[normalized] || null;
}

function buildTraktLibrary(catalog, canAccess = () => true) {
    const index = new Map();
    for (const [category, entries] of Object.entries(catalog || {})) {
        const type = categoryType(category);
        if (!type || !canAccess(category) || !entries || typeof entries !== 'object') continue;
        for (const title of Object.keys(entries)) {
            const identity = libraryIdentity(title, type);
            if (!identity.key) continue;
            const key = type + ':' + identity.key;
            const list = index.get(key) || [];
            list.push({ category, type, title, ...identity });
            index.set(key, list);
        }
    }
    return index;
}

function findLocalMatch(index, item) {
    if (!item || !['movie', 'show'].includes(item.type) || typeof item.title !== 'string') return undefined;
    const key = item.type + ':' + normalizeTitle(String(item.title || ''));
    const candidates = (index.get(key) || []).filter(candidate =>
        !candidate.year || !item.year || candidate.year === item.year);
    if (candidates.length !== 1) return undefined;
    const [{ category, title }] = candidates;
    return { category, title };
}

async function matchTraktLibrary(items, canAccess = () => true, catalog) {
    const matches = new Map();
    if (!items?.length) return matches;
    const resolved = catalog || await require('../controllers/video').getVideos();
    const index = buildTraktLibrary(resolved, canAccess);
    for (const item of items) {
        const local = findLocalMatch(index, item);
        if (local) matches.set(item.id, local);
    }
    return matches;
}

module.exports = { displayName, normalizeTitle, libraryIdentity, buildTraktLibrary, findLocalMatch, matchTraktLibrary };
