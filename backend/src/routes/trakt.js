const router = require('express').Router();
const { rateLimit } = require('express-rate-limit');
const { Op } = require('sequelize');
const session = require('../middleware/session');
const { searchTitles, discoverTitles, discoverAllTitles, loadPoster, mediaPoster, mapTitle, TraktError } = require('../utils/trakt');
const { statistics } = require('../utils/traktStatistics');
const oauth = require('../utils/traktOAuth');
const Connection = require('../models/traktConnection');
const TraktView = require('../models/traktView');
const TraktDismissal = require('../models/traktDismissal');
const { sequelize } = require('../config/mysql');
const { parseExploreFilters, parseViewConfig, normalizeViewName, matchesFilters, sortItems, paginate,
    pickWeighted, nativeFilters, createLimiter, MAX_VIEWS } = require('../utils/traktExplore');

router.get('/poster/:key', async (req, res) => {
    if (!/^[a-f0-9]{64}$/.test(req.params.key)) return res.sendStatus(404);
    try {
        const image = await loadPoster(req.params.key);
        if (!image) return res.sendStatus(404);
        res.set('Cache-Control', 'public, max-age=86400').type('image/webp').send(image);
    } catch {
        res.sendStatus(502);
    }
});

router.use(session, (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
});

router.get('/search', rateLimit({
    windowMs: 60_000,
    limit: 10,
    keyGenerator: req => String(req.user.id),
    message: { message: 'Demasiadas búsquedas de Trakt. Inténtalo en un minuto.' }
}), async (req, res) => {
    const { type, query } = req.query;
    if (!['movie', 'show'].includes(type) || typeof query !== 'string' || !query.trim() || query.length > 200) {
        return res.status(400).json({ message: 'Indica un título y el tipo movie o show.' });
    }
    const clientId = process.env.TRAKT_CLIENT_ID?.trim();
    if (!clientId) return res.status(503).json({ message: 'Trakt aún no está configurado.' });

    try {
        res.json(await searchTitles({ type, query: query.trim(), clientId }));
    } catch (error) {
        if (error.status === 429) {
            if (/^\d+$/.test(error.retryAfter)) res.set('Retry-After', error.retryAfter);
            return res.status(429).json({ message: 'Trakt ha limitado las búsquedas. Inténtalo más tarde.' });
        }
        res.status(502).json({ message: 'No se pudo consultar Trakt.' });
    }
});

router.get('/status', async (req, res, next) => {
    try {
        const config = oauth.config();
        const available = Boolean(config);
        const connected = available && Boolean(await Connection.findByPk(req.user.id, { attributes: ['accountId'] }));
        res.json({ available, connected });
    } catch (error) { next(error); }
});

const writes = rateLimit({
    windowMs: 60_000,
    limit: 20,
    keyGenerator: req => String(req.user.id),
    message: { message: 'Demasiadas solicitudes a Trakt. Inténtalo en un minuto.' }
});

const exploreLimit = rateLimit({
    windowMs: 60_000,
    limit: 40,
    keyGenerator: req => String(req.user.id),
    message: { message: 'Demasiadas consultas a Trakt. Inténtalo en un minuto.' }
});

function providerError(res, error, fallback = 'No se pudo completar la consulta a Trakt.') {
    if (error?.status === 429) {
        if (/^\d+$/.test(String(error.retryAfter || ''))) res.set('Retry-After', String(error.retryAfter));
        return res.status(429).json({ message: 'Trakt ha limitado las solicitudes. Inténtalo más tarde.' });
    }
    if (error?.status === 401) {
        return res.status(409).json({ message: 'Trakt rechazó la sesión. Desvincula y vuelve a vincular tu cuenta.' });
    }
    if (error?.status === 404) return res.status(404).json({ message: 'Trakt no encontró ese título.' });
    if (error?.status === 400 || error?.status === 422) {
        return res.status(422).json({ message: 'Trakt rechazó los datos enviados.' });
    }
    return res.status(502).json({ message: fallback });
}

router.post('/authorize', writes, async (req, res) => {
    const config = oauth.config();
    if (!config) return res.status(503).json({ message: 'La vinculación con Trakt aún no está configurada.' });
    try {
        res.json(await oauth.startDevice(config, req.sessionToken));
    } catch {
        res.status(502).json({ message: 'No se pudo obtener el código de Trakt.' });
    }
});

router.post('/connection', writes, async (req, res) => {
    const config = oauth.config();
    if (!config) return res.status(503).json({ message: 'La vinculación con Trakt aún no está configurada.' });
    try {
        res.json({ status: await oauth.pollDevice(config, req.sessionToken, req.user.id) });
    } catch {
        res.status(502).json({ message: 'No se pudo comprobar la autorización de Trakt.' });
    }
});

router.delete('/connection', writes, async (req, res, next) => {
    try {
        oauth.clearAuthorization(req.sessionToken);
        await Connection.destroy({ where: { accountId: req.user.id } });
        res.sendStatus(204);
    } catch (error) { next(error); }
});

function positiveInteger(value) { return Number.isSafeInteger(value) && value > 0; }

async function traktRequest(config, token, path, body, method) {
    const response = await fetch('https://api.trakt.tv' + path, {
        headers: {
            'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'Nehli/1.0',
            'trakt-api-version': '2', 'trakt-api-key': config.clientId,
            ...(token && { Authorization: `Bearer ${token}` })
        },
        redirect: 'error', signal: AbortSignal.timeout(5000),
        method: method || (body ? 'POST' : 'GET'),
        ...(body && { body: JSON.stringify(body) })
    });
    if (!response.ok) {
        try { await response.body?.cancel?.(); } catch { /* Sin cuerpo que cancelar. */ }
        throw Object.assign(new Error('Falló la solicitud a Trakt.'), {
            status: response.status, retryAfter: response.headers.get('retry-after')
        });
    }
    return response;
}

function discoveryFilters(query, type) {
    const { genre, status, from, to, score, minutes } = query;
    const validInteger = (value, min, max) => value === undefined ||
        (typeof value === 'string' && /^\d{1,5}$/.test(value) && +value >= min && +value <= max);
    if ((genre !== undefined && (typeof genre !== 'string' || !/^[a-z0-9-]{1,60}$/.test(genre))) ||
        (status !== undefined && (type !== 'show' || !['returning series', 'ended', 'canceled', 'in production'].includes(status))) ||
        !validInteger(from, 1870, 9999) || !validInteger(to, 1870, 9999) || (from && to && +from > +to) ||
        !validInteger(minutes, 1, 10000) || !validInteger(score, 0, 100)) return;
    return {
        ...(genre && { genres: genre }),
        ...(status && { status }),
        ...((from || to) && { years: (from || '1870') + '-' + (to || '9999') }),
        ...(minutes && { runtimes: '1-' + minutes }),
        ...(score && { ratings: score + '-100' })
    };
}

router.get('/discover', writes, async (req, res) => {
    const { type, chart, page = '1', query = '', all } = req.query;
    const filters = discoveryFilters(req.query, type);
    if (!filters || (all !== undefined && all !== '1') || typeof query !== 'string' || query.length > 120 || !['movie', 'show'].includes(type) || !['popular', 'trending'].includes(chart) ||
        typeof page !== 'string' || !/^\d{1,6}$/.test(page) || !positiveInteger(+page)) return res.sendStatus(400);
    const clientId = process.env.TRAKT_CLIENT_ID?.trim();
    if (!clientId) return res.status(503).json({ message: 'Trakt aún no está configurado.' });
    try {
        const options = { type, chart, clientId, query: query.trim(), filters };
        const result = all === '1' ? await discoverAllTitles(options) : await discoverTitles({ ...options, page: +page });
        res.json(result);
    } catch (error) {
        if (error.status === 429) {
            if (/^\d+$/.test(error.retryAfter)) res.set('Retry-After', error.retryAfter);
            return res.status(429).json({ message: 'Trakt ha limitado las solicitudes. Inténtalo más tarde.' });
        }
        res.status(502).json({ message: 'No se pudo cargar el catálogo de Trakt.' });
    }
});

router.get('/statistics', writes, async (req, res) => {
    const { timezone = 'UTC' } = req.query;
    let formatter;
    try {
        if (typeof timezone !== 'string' || timezone.length > 100) return res.sendStatus(400);
        formatter = new Intl.DateTimeFormat('en', { timeZone: timezone, year: 'numeric', month: '2-digit' });
    } catch { return res.sendStatus(400); }
    const config = oauth.config();
    if (!config) return res.status(503).json({ message: 'Trakt aún no está configurado.' });
    try {
        const token = await oauth.accessToken(config, req.user.id);
        if (!token) return res.status(409).json({ message: 'Vincula tu cuenta de Trakt para ver tus estadísticas.' });
        res.json(await statistics(path => traktRequest(config, token, path), formatter));
    } catch (error) {
        if (error.status === 401) return res.status(409).json({ message: 'Desvincula y vuelve a vincular tu cuenta de Trakt.' });
        if (error.status === 429) return res.status(429).json({ message: 'Trakt ha limitado las solicitudes. Inténtalo más tarde.' });
        res.status(502).json({ message: 'No se pudieron consultar tus estadísticas de Trakt.' });
    }
});

router.get('/calendar/:type', writes, async (req, res) => {
    const { type } = req.params;
    const { start } = req.query;
    const days = req.query.days === undefined ? 7 : Number(req.query.days);
    const date = typeof start === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(start) ? new Date(start + 'T00:00:00Z') : null;
    if (!['show', 'movie'].includes(type) || !Number.isInteger(days) || days < 1 || days > 31 || !date || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== start) {
        return res.sendStatus(400);
    }

    const config = type === 'show' ? oauth.config() : { clientId: process.env.TRAKT_CLIENT_ID?.trim() };
    if (!config?.clientId) return res.status(503).json({ message: 'Trakt aún no está configurado.' });
    try {
        let token;
        if (type === 'show') {
            token = await oauth.accessToken(config, req.user.id);
            if (!token) return res.status(409).json({ message: 'Vincula tu cuenta de Trakt para ver los próximos episodios de tus series.' });
        }
        // Include the prior UTC date and a one day buffer for timezone filtering.
        if (type === 'show') date.setUTCDate(date.getUTCDate() - 1);
        const path = type === 'show' ? '/calendars/my/shows/' + date.toISOString().slice(0, 10) + '/' + (days + 2) :
            '/calendars/all/movies/' + start + '/' + days;
        const rows = await (await traktRequest(config, token, path)).json();
        const items = new Map();
        for (const row of rows) {
            const title = row[type];
            const id = title?.ids?.trakt;
            if (!positiveInteger(id) || typeof title.title !== 'string') continue;
            const item = { id, title: title.title, year: Number.isInteger(title.year) ? title.year : null };
            if (type === 'show') {
                const episode = row.episode;
                if (!Number.isSafeInteger(episode?.season) || episode.season < 0 || !positiveInteger(episode.number) ||
                    typeof row.first_aired !== 'string' || !Number.isFinite(Date.parse(row.first_aired))) continue;
                const startsAt = new Date(row.first_aired).toISOString();
                items.set(`${id}:${episode.season}:${episode.number}`, {
                    ...item, date: startsAt, episode: { season: episode.season, episode: episode.number,
                        title: typeof episode.title === 'string' ? episode.title : '' }
                });
            } else if (typeof row.released === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.released)) {
                items.set(`${id}:${row.released}`, { ...item, date: row.released });
            }
        }
        res.json({ items: [...items.values()].sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title)) });
    } catch (error) {
        if (error.status === 401 && type === 'show') return res.status(409).json({ message: 'Desvincula y vuelve a vincular tu cuenta de Trakt.' });
        if (error.status === 429) return res.status(429).json({ message: 'Trakt ha limitado las solicitudes. Inténtalo más tarde.' });
        res.status(502).json({ message: 'No se pudo consultar el calendario de Trakt.' });
    }
});

router.get('/tracking/:section', writes, async (req, res) => {
    const { section } = req.params;
    const page = Number(req.query.page ?? 1);
    const lists = {
        shows: '/sync/watched/shows',
        watchlist: '/sync/watchlist/movies',
        movieRatings: '/sync/ratings/movies',
        showRatings: '/sync/ratings/shows'
    };
    if (!Object.hasOwn(lists, section) || !positiveInteger(page)) return res.sendStatus(400);
    const config = oauth.config();
    if (!config) return res.status(503).json({ message: 'Trakt aún no está configurado.' });
    try {
        const token = await oauth.accessToken(config, req.user.id);
        if (!token) return res.status(409).json({ message: 'Vincula tu cuenta de Trakt para continuar.' });
        const type = section === 'shows' || section === 'showRatings' ? 'show' : 'movie';
        const response = await traktRequest(config, token, `${lists[section]}?page=${page}&limit=${section === 'shows' ? 8 : 24}&extended=full`);
        const rows = await response.json();
        const entries = rows.flatMap(row => {
            const title = row[type];
            const id = title?.ids?.trakt;
            if (!positiveInteger(id) || typeof title.title !== 'string') return [];
            return [{
                id, type, title: title.title, year: Number.isInteger(title.year) ? title.year : null,
                rating: positiveInteger(row.rating) && row.rating <= 10 ? row.rating : null,
                poster: mediaPoster(title, type, config.clientId)
            }];
        });
        const withProgress = section === 'shows' ? await Promise.all(entries.map(async entry => {
            try {
                const progress = await (await traktRequest(config, token, `/shows/${entry.id}/progress/watched`)).json();
                if (!positiveInteger(progress.aired) || !Number.isSafeInteger(progress.completed) ||
                    progress.completed < 0 || progress.completed >= progress.aired) return null;
                const next = progress.next_episode;
                const nextEpisode = Number.isSafeInteger(next?.season) && next.season >= 0 && positiveInteger(next.number)
                    ? { season: next.season, episode: next.number, title: typeof next.title === 'string' ? next.title : '' }
                    : null;
                return { ...entry, completed: progress.completed, aired: progress.aired, nextEpisode };
            } catch (error) {
                if (error.status === 404) return null;
                throw error;
            }
        })) : entries;
        const pages = Math.max(1, Number(response.headers.get('x-pagination-page-count')) || 1);
        res.json({ items: withProgress.filter(Boolean), pages });
    } catch (error) {
        if (error.status === 401) return res.status(409).json({ message: 'Desvincula y vuelve a vincular tu cuenta de Trakt.' });
        if (error.status === 429) return res.status(429).json({ message: 'Trakt ha limitado las solicitudes. Inténtalo más tarde.' });
        res.status(502).json({ message: 'No se pudo consultar tu seguimiento de Trakt.' });
    }
});

router.get('/completion/:id', writes, async (req, res) => {
    const id = Number(req.params.id);
    if (!positiveInteger(id)) return res.sendStatus(400);
    const clientId = process.env.TRAKT_CLIENT_ID?.trim();
    if (!clientId) return res.sendStatus(503);
    try {
        const [show, last] = await Promise.all([
            traktRequest({ clientId }, null, '/shows/' + id + '?extended=full').then(response => response.json()),
            traktRequest({ clientId }, null, '/shows/' + id + '/last_episode').then(response => response.json())
        ]);
        res.json({
            ended: ['ended', 'canceled'].includes(String(show.status).toLowerCase()),
            season: Number.isSafeInteger(last.season) ? last.season : null,
            episode: Number.isSafeInteger(last.number) ? last.number : null
        });
    } catch (error) {
        res.sendStatus([404, 429].includes(error.status) ? error.status : 502);
    }
});

router.get('/episode/:id/:season/:episode', writes, async (req, res) => {
    const [id, season, episode] = ['id', 'season', 'episode'].map(key => {
        const value = req.params[key];
        return /^\d+$/.test(value) ? Number(value) : NaN;
    });
    if (!positiveInteger(id) || !Number.isSafeInteger(season) || season < 0 || !positiveInteger(episode)) {
        return res.sendStatus(400);
    }
    const clientId = process.env.TRAKT_CLIENT_ID?.trim();
    if (!clientId) return res.sendStatus(503);
    try {
        const response = await traktRequest({ clientId }, null, `/shows/${id}/seasons/${season}/episodes/${episode}?extended=full`);
        const detail = await response.json();
        res.json({
            title: typeof detail.title === 'string' ? detail.title : '',
            overview: typeof detail.overview === 'string' ? detail.overview : ''
        });
    } catch (error) {
        res.sendStatus([404, 429].includes(error.status) ? error.status : 502);
    }
});

router.get('/personal/:type/:id', writes, async (req, res) => {
    const { type } = req.params;
    const id = Number(req.params.id);
    if (!['show', 'movie'].includes(type) || !positiveInteger(id)) return res.sendStatus(400);
    const config = oauth.config();
    if (!config) return res.sendStatus(503);
    try {
        const token = await oauth.accessToken(config, req.user.id);
        if (!token) return res.status(409).json({ message: 'Vincula tu cuenta de Trakt para continuar.' });
        const call = (path) => traktRequest(config, token, path);
        const watching = (type === 'show'
            ? call(`/shows/${id}/progress/watched?hidden=true&specials=true&count_specials=true`)
            : call(`/sync/history/movies/${id}?limit=1`)).then(response => response.json());
        const rating = async () => {
            let page = 1;
            let pages;
            do {
                const response = await call(`/sync/ratings/${type}s?page=${page}&limit=100`);
                const entries = await response.json();
                const match = entries.find(entry => entry[type]?.ids?.trakt === id);
                if (match) return match.rating;
                pages = Number(response.headers.get('x-pagination-page-count'));
            } while (++page <= pages);
            return null;
        };
        const [progress, score] = await Promise.all([watching, req.query.progressOnly === '1' ? null : rating()]);
        if (type === 'movie') return res.json({ rating: score, watched: progress.length > 0, episodes: [] });
        const episodes = (progress.seasons || []).flatMap(season => (season.episodes || [])
            .filter(episode => episode.completed)
            .map(episode => ({ season: season.number, episode: episode.number })));
        res.json({ rating: score, episodes, completed: progress.completed, aired: progress.aired });
    } catch (error) {
        if (error.status === 401) return res.status(409).json({ message: 'Desvincula y vuelve a vincular tu cuenta de Trakt.' });
        if (error.status === 429) return res.status(429).json({ message: 'Trakt ha limitado las solicitudes. Inténtalo más tarde.' });
        res.status(502).json({ message: 'No se pudo consultar tu progreso en Trakt.' });
    }
});

router.post('/sync/:action', writes, async (req, res) => {
    const { action } = req.params;
    const { id, type, rating, season, episode } = req.body || {};
    if (!positiveInteger(id) || !['movie', 'show'].includes(type) ||
        !['history', 'ratings'].includes(action) ||
        (action === 'ratings' && (!positiveInteger(rating) || rating > 10)) ||
        (action === 'history' && type === 'show' && (!Number.isSafeInteger(season) || season < 0 || !positiveInteger(episode)))) {
        return res.status(400).json({ message: 'Revisa el título, la puntuación o el número de episodio.' });
    }

    const config = oauth.config();
    if (!config) return res.status(503).json({ message: 'La vinculación con Trakt aún no está configurada.' });
    try {
        const token = await oauth.accessToken(config, req.user.id);
        if (!token) return res.status(409).json({ message: 'Vincula tu cuenta de Trakt para continuar.' });
        const call = async (path, body) => (await traktRequest(config, token, path, body)).json();

        let collection = type === 'movie' ? 'movies' : 'shows';
        let traktId = id;
        if (action === 'history') {
            if (type === 'show') {
                const match = await call(`/shows/${id}/seasons/${season}/episodes/${episode}`);
                traktId = match?.ids?.trakt;
                if (!positiveInteger(traktId)) return res.status(422).json({ message: 'Trakt no encontró ese episodio.' });
                collection = 'episodes';
            }
            const history = await call(`/sync/history/${collection}/${traktId}?limit=1`);
            if (history.length) return res.sendStatus(204);
        }

        const item = { ids: { trakt: traktId }, ...(action === 'ratings' && { rating }) };
        const result = await call('/sync/' + action, { [collection]: [item] });
        if (result?.not_found?.[collection]?.length) {
            return res.status(422).json({ message: 'Trakt no encontró ese título.' });
        }
        res.sendStatus(204);
    } catch (error) {
        if (error.status === 404) return res.status(422).json({ message: 'Trakt no encontró ese título o episodio.' });
        if (error.status === 429) return res.status(429).json({ message: 'Trakt ha limitado las solicitudes. Inténtalo más tarde.' });
        if (error.status === 401) return res.status(409).json({ message: 'Desvincula y vuelve a vincular tu cuenta de Trakt.' });
        res.status(502).json({ message: 'No se pudo guardar el cambio en Trakt.' });
    }
});

async function syncIds(config, token, basePath, type) {
    const ids = new Set();
    let page = 1;
    while (page <= 20) {
        const response = await traktRequest(config, token, `${basePath}?page=${page}&limit=100`);
        const rows = await response.json();
        if (!Array.isArray(rows)) throw new TraktError(502);
        for (const row of rows) {
            const id = row?.[type]?.ids?.trakt ?? row?.ids?.trakt;
            if (positiveInteger(id)) ids.add(id);
        }
        const pages = Number(response.headers.get('x-pagination-page-count'));
        if (!(Number.isSafeInteger(pages) && pages > page) || page >= 20) break;
        page++;
    }
    return ids;
}

async function personalSets(config, token, kind) {
    const plural = kind === 'movie' ? 'movies' : 'shows';
    const [inWatchlist, watched] = await Promise.all([
        syncIds(config, token, '/sync/watchlist/' + plural, kind),
        syncIds(config, token, '/sync/watched/' + plural, kind)
    ]);
    return { inWatchlist, watched };
}

router.post('/explore', exploreLimit, async (req, res) => {
    const filters = parseExploreFilters(req.body);
    if (!filters) return res.status(400).json({ message: 'Comprueba los filtros de cine y series.' });
    const clientId = process.env.TRAKT_CLIENT_ID?.trim();
    if (!clientId) return res.status(503).json({ message: 'Trakt aún no está configurado.' });
    const { kind, chart, query, list, draw, weighted, previousId, excludeIds, limit, offset, seed } = filters;
    try {
        let config;
        let token;
        if (list) {
            config = oauth.config();
            if (!config) return res.status(503).json({ message: 'La vinculación con Trakt aún no está configurada.' });
            token = await oauth.accessToken(config, req.user.id);
            if (!token) {
                return res.status(409).json({ message: 'Vincula tu cuenta de Trakt en Seguimiento para filtrar por tu watchlist o tus títulos vistos.' });
            }
        }
        const [personal, dismissalRows] = await Promise.all([
            token ? personalSets(config, token, kind) : null,
            filters.hideDismissed
                ? TraktDismissal.findAll({ where: { accountId: req.user.id, type: kind }, attributes: ['traktId'], raw: true })
                : null
        ]);
        const dismissed = new Set((dismissalRows || []).map(row => kind + ':' + row.traktId));
        const collected = await discoverAllTitles({
            type: kind, chart, clientId, query, filters: nativeFilters(filters)
        });
        let items = collected.items.filter(item => matchesFilters(item, filters, { personal, dismissed }));
        if (personal) {
            items = items.map(item => ({
                ...item,
                personal: {
                    watched: personal.watched.has(item.id),
                    inWatchlist: personal.inWatchlist.has(item.id)
                }
            }));
        }
        if (items.length) {
            const { matchTraktLibrary } = require('../utils/traktLibrary');
            const { canAccessCategory } = require('../utils/accessPolicy');
            const local = await matchTraktLibrary(items, category => canAccessCategory(req, category));
            if (filters.library) items = items.filter(item => local.has(item.id));
            items = items.map(item => ({
                ...item,
                inLibrary: local.has(item.id),
                ...(local.has(item.id) && { local: local.get(item.id) })
            }));
        }
        const partial = Boolean(collected.partial);
        const warning = collected.warning || '';
        if (draw) {
            const excluded = new Set(excludeIds);
            let candidates = items.filter(item => item.id !== previousId && !excluded.has(item.id));
            const reset = excludeIds.length > 0 && candidates.length === 0 && items.some(item => excluded.has(item.id));
            if (!candidates.length) candidates = items.filter(item => item.id !== previousId);
            if (!candidates.length) candidates = items;
            const item = pickWeighted(candidates, weighted);
            return res.json({ items: item ? [item] : [], count: items.length, reset, partial, warning });
        }
        const sorted = sortItems(items, filters.sort, seed);
        const page = paginate(sorted, limit, offset);
        res.json({ items: page.items, total: page.total, more: page.more, partial, warning });
    } catch (error) {
        if (error?.status === 401) {
            return res.status(409).json({ message: 'Desvincula y vuelve a vincular tu cuenta de Trakt.' });
        }
        providerError(res, error, 'No se pudo cargar el catálogo de Trakt.');
    }
});

router.get('/related/:type/:id', exploreLimit, async (req, res) => {
    const { type } = req.params;
    const id = Number(req.params.id);
    if (!['movie', 'show'].includes(type) || !/^\d{1,10}$/.test(req.params.id) ||
        !positiveInteger(id) || id > 0xffffffff) return res.sendStatus(400);
    const clientId = process.env.TRAKT_CLIENT_ID?.trim();
    if (!clientId) return res.status(503).json({ message: 'Trakt aún no está configurado.' });
    try {
        const response = await traktRequest({ clientId }, null, `/${type}s/${id}/related?extended=full`);
        const rows = await response.json();
        if (!Array.isArray(rows)) throw new TraktError(502);
        let items = rows.map((row, index) => mapTitle(row?.[type] ?? row, type, { clientId, rank: index + 1 }))
            .filter(Boolean).slice(0, 24);
        const { matchTraktLibrary } = require('../utils/traktLibrary');
        const { canAccessCategory } = require('../utils/accessPolicy');
        const local = await matchTraktLibrary(items, category => canAccessCategory(req, category));
        items = items.map(item => ({
            ...item,
            inLibrary: local.has(item.id),
            ...(local.has(item.id) && { local: local.get(item.id) })
        }));
        res.json({ items });
    } catch (error) {
        providerError(res, error, 'No se pudieron cargar los títulos relacionados de Trakt.');
    }
});

router.get('/for-you', exploreLimit, async (req, res) => {
    const config = oauth.config();
    if (!config) return res.status(503).json({ message: 'Trakt aún no está configurado.' });
    try {
        const token = await oauth.accessToken(config, req.user.id);
        if (!token) return res.status(409).json({ message: 'Vincula tu cuenta de Trakt para ver recomendaciones.' });
        const clientId = process.env.TRAKT_CLIENT_ID?.trim();
        const load = async kind => {
            const plural = kind === 'movie' ? 'movies' : 'shows';
            const response = await traktRequest(config, token, `/recommendations/${plural}?limit=30&extended=full`);
            const rows = await response.json();
            if (!Array.isArray(rows)) throw new TraktError(502);
            return rows.map((row, index) => mapTitle(row?.[kind] ?? row, kind, { clientId, rank: index + 1 }))
                .filter(Boolean);
        };
        const [movieOutcome, showOutcome] = await Promise.allSettled([load('movie'), load('show')]);
        for (const outcome of [movieOutcome, showOutcome]) {
            if (outcome.status === 'rejected' && outcome.reason?.status === 401) throw outcome.reason;
        }
        const failures = [movieOutcome, showOutcome].filter(outcome => outcome.status === 'rejected').length;
        if (failures === 2) throw movieOutcome.reason || showOutcome.reason;
        const dismissals = await TraktDismissal.findAll({
            where: { accountId: req.user.id }, attributes: ['type', 'traktId'], raw: true
        });
        const dismissed = new Set(dismissals.map(row => row.type + ':' + row.traktId));
        const items = [];
        const seen = new Set();
        for (const [kind, outcome] of [['movie', movieOutcome], ['show', showOutcome]]) {
            if (outcome.status !== 'fulfilled') continue;
            for (const item of outcome.value) {
                const key = item.type + ':' + item.id;
                if (seen.has(key) || dismissed.has(key)) continue;
                seen.add(key);
                items.push(item);
            }
        }
        const { matchTraktLibrary } = require('../utils/traktLibrary');
        const { canAccessCategory } = require('../utils/accessPolicy');
        const local = await matchTraktLibrary(items, category => canAccessCategory(req, category));
        res.json({
            items: items.map(item => ({
                ...item,
                inLibrary: local.has(item.id),
                ...(local.has(item.id) && { local: local.get(item.id) })
            })),
            incomplete: failures > 0
        });
    } catch (error) {
        providerError(res, error, 'No se pudieron cargar tus recomendaciones de Trakt.');
    }
});

function traktDismissalId(value) {
    if (typeof value !== 'string' || !/^\d{1,10}$/.test(value)) return null;
    const id = Number(value);
    return id > 0 && id <= 0xffffffff ? id : null;
}

const detailLimit = createLimiter(4);

router.get('/for-you/dismissals', exploreLimit, async (req, res) => {
    const type = req.query.type === undefined ? 'movie' : req.query.type;
    const after = req.query.after === undefined || req.query.after === '' || req.query.after === '0'
        ? 0 : traktDismissalId(req.query.after);
    if (!['movie', 'show'].includes(type) || after === null) return res.sendStatus(400);
    try {
        const pageSize = 12;
        const rows = await TraktDismissal.findAll({
            where: { accountId: req.user.id, type, traktId: { [Op.gt]: after } },
            attributes: ['traktId'], order: [['traktId', 'ASC']], limit: pageSize + 1, raw: true
        });
        const page = rows.slice(0, pageSize);
        const clientId = process.env.TRAKT_CLIENT_ID?.trim();
        const fallback = id => ({
            id, type, title: (type === 'movie' ? 'Película' : 'Serie') + ' #' + id, year: null, poster: null
        });
        const items = await Promise.all(page.map(async ({ traktId: id }) => {
            if (!clientId) return fallback(id);
            try {
                const response = await detailLimit(() =>
                    traktRequest({ clientId }, null, `/${type}s/${id}?extended=full`));
                const mapped = mapTitle(await response.json(), type, { clientId });
                if (mapped) return { id: mapped.id, type, title: mapped.title, year: mapped.year, poster: mapped.poster };
            } catch { /* Se muestra el identificador si Trakt no responde. */ }
            return fallback(id);
        }));
        res.json({ items, next: rows.length > pageSize ? page.at(-1).traktId : null });
    } catch (error) {
        providerError(res, error, 'No se pudieron cargar los títulos descartados.');
    }
});

async function setTraktDismissal(req, res, next) {
    const { type } = req.params;
    const traktId = traktDismissalId(req.params.id);
    if (!['movie', 'show'].includes(type) || traktId === null) return res.sendStatus(400);
    const key = { accountId: req.user.id, type, traktId };
    try {
        if (req.method === 'PUT') await TraktDismissal.upsert(key);
        else await TraktDismissal.destroy({ where: key });
        res.sendStatus(204);
    } catch (error) { next(error); }
}

router.put('/for-you/dismissals/:type/:id', writes, setTraktDismissal);
router.delete('/for-you/dismissals/:type/:id', writes, setTraktDismissal);

async function traktViewsFor(accountId) {
    const rows = await TraktView.findAll({ where: { accountId }, order: [['createdAt', 'ASC'], ['name', 'ASC']] });
    const views = [];
    for (const row of rows) {
        try {
            const config = parseViewConfig(JSON.parse(row.config));
            if (config) views.push({ name: row.name, config, isDefault: Boolean(row.isDefault) });
        } catch { /* Se omiten las vistas dañadas. */ }
    }
    return views;
}

router.get('/views', exploreLimit, async (req, res, next) => {
    try { res.json({ views: await traktViewsFor(req.user.id) }); }
    catch (error) { next(error); }
});

router.put('/views/:name', writes, async (req, res, next) => {
    const name = normalizeViewName(req.params.name);
    const config = parseViewConfig(req.body?.config);
    const makeDefault = req.body?.makeDefault;
    if (!name || !config || (makeDefault !== undefined && typeof makeDefault !== 'boolean')) {
        return res.status(400).json({ message: 'Comprueba el nombre y la configuración de la vista.' });
    }
    try {
        const existing = await TraktView.findOne({ where: { accountId: req.user.id, name } });
        if (!existing) {
            const count = await TraktView.count({ where: { accountId: req.user.id } });
            if (count >= MAX_VIEWS) return res.status(409).json({ message: 'Puedes guardar hasta ' + MAX_VIEWS + ' vistas.' });
        }
        await sequelize.transaction(async transaction => {
            if (makeDefault) await TraktView.update({ isDefault: false }, { where: { accountId: req.user.id }, transaction });
            const stored = JSON.stringify(config);
            if (existing) {
                await existing.update({
                    config: stored,
                    ...(makeDefault !== undefined && { isDefault: Boolean(makeDefault) })
                }, { transaction });
            } else {
                await TraktView.create({
                    accountId: req.user.id, name, config: stored, isDefault: Boolean(makeDefault)
                }, { transaction });
            }
        });
        res.json({ views: await traktViewsFor(req.user.id) });
    } catch (error) { next(error); }
});

router.delete('/views/:name', writes, async (req, res, next) => {
    const name = normalizeViewName(req.params.name);
    if (!name) return res.sendStatus(400);
    try {
        await TraktView.destroy({ where: { accountId: req.user.id, name } });
        res.json({ views: await traktViewsFor(req.user.id) });
    } catch (error) { next(error); }
});

router.post('/views/:name/rename', writes, async (req, res, next) => {
    const from = normalizeViewName(req.params.name);
    const to = normalizeViewName(req.body?.to);
    if (!from || !to) return res.status(400).json({ message: 'Introduce un nombre de hasta 60 caracteres sin barras.' });
    try {
        const row = await TraktView.findOne({ where: { accountId: req.user.id, name: from } });
        if (!row) return res.status(404).json({ message: 'La vista ya no existe.' });
        if (from !== to) {
            if (await TraktView.findOne({ where: { accountId: req.user.id, name: to } })) {
                return res.status(409).json({ message: 'Ya existe una vista con ese nombre.' });
            }
            await TraktView.update({ name: to }, { where: { accountId: req.user.id, name: from } });
        }
        res.json({ views: await traktViewsFor(req.user.id) });
    } catch (error) { next(error); }
});

router.put('/views/:name/default', writes, async (req, res, next) => {
    const name = normalizeViewName(req.params.name);
    if (!name) return res.sendStatus(400);
    try {
        const row = await TraktView.findOne({ where: { accountId: req.user.id, name } });
        if (!row) return res.status(404).json({ message: 'La vista ya no existe.' });
        await sequelize.transaction(async transaction => {
            await TraktView.update({ isDefault: false }, { where: { accountId: req.user.id }, transaction });
            await TraktView.update({ isDefault: true }, { where: { accountId: req.user.id, name }, transaction });
        });
        res.json({ views: await traktViewsFor(req.user.id) });
    } catch (error) { next(error); }
});

async function updateWatchlist(req, res) {
    const { id, type } = req.body || {};
    if (!positiveInteger(id) || id > 0xffffffff || !['movie', 'show'].includes(type)) {
        return res.status(400).json({ message: 'Indica un título válido para tu watchlist.' });
    }
    const config = oauth.config();
    if (!config) return res.status(503).json({ message: 'La vinculación con Trakt aún no está configurada.' });
    try {
        const token = await oauth.accessToken(config, req.user.id);
        if (!token) return res.status(409).json({ message: 'Vincula tu cuenta de Trakt para guardar títulos.' });
        const collection = type === 'movie' ? 'movies' : 'shows';
        const response = await traktRequest(config, token, '/sync/watchlist',
            { [collection]: [{ ids: { trakt: id } }] }, req.method);
        const result = await response.json().catch(() => null);
        if (result?.not_found?.[collection]?.length) {
            return res.status(422).json({ message: 'Trakt no encontró ese título.' });
        }
        res.sendStatus(204);
    } catch (error) {
        providerError(res, error, 'No se pudo actualizar tu watchlist de Trakt.');
    }
}

router.post('/watchlist', writes, updateWatchlist);
router.delete('/watchlist', writes, updateWatchlist);

module.exports = router;
