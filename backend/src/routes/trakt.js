const router = require('express').Router();
const { rateLimit } = require('express-rate-limit');
const session = require('../middleware/session');
const { searchTitles, discoverTitles, discoverAllTitles, loadPoster, mediaPoster } = require('../utils/trakt');
const { statistics } = require('../utils/traktStatistics');
const oauth = require('../utils/traktOAuth');
const Connection = require('../models/traktConnection');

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

async function traktRequest(config, token, path, body) {
    const response = await fetch('https://api.trakt.tv' + path, {
        headers: {
            'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'Nehli/1.0',
            'trakt-api-version': '2', 'trakt-api-key': config.clientId,
            ...(token && { Authorization: `Bearer ${token}` })
        },
        redirect: 'error', signal: AbortSignal.timeout(5000),
        ...(body && { method: 'POST', body: JSON.stringify(body) })
    });
    if (!response.ok) throw Object.assign(new Error('Falló la solicitud a Trakt.'), { status: response.status });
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
    const date = typeof start === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(start) ? new Date(start + 'T00:00:00Z') : null;
    if (!['show', 'movie'].includes(type) || !date || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== start) {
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
        // Include both adjacent UTC dates so clients can filter the seven days in their own time zone.
        date.setUTCDate(date.getUTCDate() - 1);
        const path = type === 'show' ? '/calendars/my/shows/' + date.toISOString().slice(0, 10) + '/9' :
            '/calendars/all/movies/' + start + '/7';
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

module.exports = router;
