const router = require('express').Router();
const { rateLimit } = require('express-rate-limit');
const { Op } = require('sequelize');
const session = require('../middleware/session');
const admin = require('../middleware/rol')(['admin']);
const settings = require('../utils/malSettings');
const mal = require('../utils/mal');
const { translateSynopsis } = require('../utils/animeTranslation');
const localModel = require('../utils/localModel');
const animeChat = require('../utils/animeChat');
const Connection = require('../models/malConnection');
const AnimeDismissal = require('../models/animeDismissal');

router.use(session, (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
});

const limit = rateLimit({
    windowMs: 60_000,
    limit: 30,
    keyGenerator: req => String(req.user.id),
    message: { message: 'Demasiadas consultas a MyAnimeList. Inténtalo en un minuto.' }
});

function providerError(res, error) {
    if (error.status === 429) {
        if (/^\d+$/.test(error.retryAfter)) res.set('Retry-After', error.retryAfter);
        return res.status(429).json({ message: 'MyAnimeList ha limitado las consultas. Inténtalo más tarde.' });
    }
    if (error.status === 401) return res.status(409).json({ message: 'MyAnimeList rechazó la sesión. Desvincula y vuelve a vincular la cuenta.' });
    if (error.status === 404) return res.status(404).json({ message: 'MyAnimeList no encontró ese anime.' });
    if (error.status === 400) return res.status(422).json({ message: 'MyAnimeList rechazó los datos enviados.' });
    return res.status(502).json({ message: 'No se pudo completar la consulta a MyAnimeList.' });
}

function offsetFrom(value) {
    if (value === undefined) return 0;
    if (typeof value !== 'string' || !/^\d{1,5}$/.test(value)) return null;
    return Number(value);
}

function adminSettings() {
    const config = settings.read();
    return { clientConfigured: Boolean(config.id), secretConfigured: Boolean(config.secret), redirectUri: config.redirect || '' };
}

function parseSettings(body) {
    const { clientId = '', clientSecret = '', redirectUri, removeSecret = false } = body || {};
    const valid = value => typeof value === 'string' && value.length <= 256 && (!value.trim() || /^[-._~a-z0-9]+$/i.test(value.trim()));
    const redirect = settings.redirectUri(redirectUri);
    if (!valid(clientId) || !valid(clientSecret) || !redirect || typeof removeSecret !== 'boolean' ||
        (removeSecret && clientSecret.trim())) return null;
    const current = settings.read();
    const id = clientId.trim() || current.id;
    if (!id) return null;
    const secret = removeSecret ? undefined : clientSecret.trim() || (id === current.id ? current.secret : undefined);
    return { id, secret, redirect };
}

function settingsError(res, error) {
    if (error.status === 401 || error.status === 403) {
        return res.status(422).json({ message: 'MyAnimeList rechazó el Client ID.' });
    }
    return providerError(res, error);
}

router.get('/settings', admin, (_req, res, next) => {
    try { res.json(adminSettings()); }
    catch (error) { next(error); }
});

router.post('/settings/test', admin, limit, async (req, res) => {
    try {
        const config = parseSettings(req.body);
        if (!config) return res.status(400).json({ message: 'Revisa el Client ID y la URL de retorno.' });
        await mal.verifyClient(config.id);
        res.sendStatus(204);
    } catch (error) { settingsError(res, error); }
});

let updating = false;
router.put('/settings', admin, limit, async (req, res) => {
    if (updating) return res.status(409).json({ message: 'Ya se está guardando la configuración de MyAnimeList.' });
    updating = true;
    try {
        const config = parseSettings(req.body);
        if (!config) return res.status(400).json({ message: 'Revisa el Client ID y la URL de retorno.' });
        const current = settings.read();
        await mal.verifyClient(config.id);
        await settings.write(config);
        res.json({ ...adminSettings(), reconnect: Boolean(current.id && current.id !== config.id) });
    } catch (error) { settingsError(res, error); }
    finally { updating = false; }
});

router.get('/status', async (req, res, next) => {
    try {
        const config = mal.oauthConfig();
        const username = config ? await mal.connectedUsername(config, req.user.id) : undefined;
        res.json({ searchAvailable: Boolean(mal.clientId()), redirectUri: config?.redirect, username });
    } catch (error) { next(error); }
});

router.post('/authorize', limit, (req, res, next) => {
    try {
        const config = mal.oauthConfig();
        if (!config) return res.status(503).json({ message: 'La vinculación con MyAnimeList aún no está configurada.' });
        res.json({ url: mal.authorize(config, req.sessionToken) });
    } catch (error) { next(error); }
});

router.post('/connection', limit, async (req, res) => {
    try {
        const config = mal.oauthConfig();
        if (!config) return res.status(503).json({ message: 'La vinculación con MyAnimeList aún no está configurada.' });
        const { code, state } = req.body || {};
        const verifier = typeof code === 'string' && code.length > 0 && code.length <= 2048 &&
            typeof state === 'string' && state.length === 43 && mal.consumeAuthorization(config, req.sessionToken, state);
        if (!verifier) return res.status(400).json({ message: 'La solicitud de vinculación no es válida o ha caducado.' });
        const username = await mal.connect(config, req.user.id, code, verifier);
        if (!username) return res.status(400).json({ message: 'MyAnimeList rechazó el código. Vuelve a iniciar la vinculación.' });
        res.json({ username });
    } catch (error) { providerError(res, error); }
});

router.delete('/connection', limit, async (req, res, next) => {
    try {
        await Connection.destroy({ where: { accountId: req.user.id } });
        res.sendStatus(204);
    } catch (error) { next(error); }
});

router.get('/franchise/:id', limit, async (req, res) => {
    const id = Number(req.params.id);
    if (!/^\d+$/.test(req.params.id) || !Number.isSafeInteger(id) || id < 1) return res.sendStatus(400);
    try {
        if (!mal.clientId()) return res.status(503).json({ message: 'Configura MyAnimeList en Administración.' });
        const config = mal.oauthConfig();
        const token = config && await mal.accessToken(config, req.user.id);
        const franchise = await mal.franchise(id, token);
        const { recommendationLibrary } = require('../controllers/thumbnail');
        const { canAccessCategory } = require('../utils/accessPolicy');
        const matches = await recommendationLibrary(franchise.items, category => canAccessCategory(req, category));
        res.json({ ...franchise, items: franchise.items.map(item => ({ ...item, ...matches.get(item.id) })) });
    } catch (error) { providerError(res, error); }
});

router.get('/details/:id', limit, async (req, res) => {
    const id = Number(req.params.id);
    if (!/^\d+$/.test(req.params.id) || !Number.isSafeInteger(id) || id < 1) return res.sendStatus(400);
    try {
        if (!mal.clientId()) return res.status(503).json({ message: 'Configura MyAnimeList en Administración.' });
        const anime = await mal.catalogDetail(id);
        if (!anime) return res.sendStatus(404);
        res.json(anime);
    } catch (error) { providerError(res, error); }
});

const translations = new Map();
router.get('/details/:id/synopsis-es', limit, async (req, res) => {
    const id = Number(req.params.id);
    if (!/^\d+$/.test(req.params.id) || !Number.isSafeInteger(id) || id < 1) return res.sendStatus(400);
    try {
        if (!translations.has(id)) {
            if (translations.size >= 100) translations.delete(translations.keys().next().value);
            translations.set(id, (async () => {
                const anime = await mal.catalogDetail(id);
                if (!anime?.synopsis) return null;
                return translateSynopsis(anime.synopsis);
            })());
        }
        const pending = translations.get(id);
        try {
            const synopsis = await pending;
            if (!synopsis) return res.sendStatus(404);
            res.json({ synopsis });
        } catch (error) {
            if (translations.get(id) === pending) translations.delete(id);
            throw error;
        }
    } catch {
        res.status(502).json({ message: 'La traducción no está disponible en este momento.' });
    }
});

const explorationSeasons = ['winter', 'spring', 'summer', 'fall'];
const explorationCache = new Map();

function explorationSeason(year, season) {
    const key = year + ':' + season;
    const cached = explorationCache.get(key);
    if (cached?.expires > Date.now()) return cached.result;
    if (explorationCache.size >= 48) explorationCache.delete(explorationCache.keys().next().value);
    const result = mal.discover({ kind: 'season', year, season });
    explorationCache.set(key, { result, expires: Date.now() + 15 * 60_000 });
    void result.catch(() => {
        if (explorationCache.get(key)?.result === result) explorationCache.delete(key);
    });
    return result;
}

router.post('/explore', limit, async (req, res) => {
    const { from, to, include = [], exclude = [], match = 'all', formats = [], studio = '',
        maxEpisodes = 0, maxMinutes = 0, airing = '', list = '', library = false,
        minScore = 0, sort = 'popular', draw = false, previousId = 0, allPending = false } = req.body || {};
    const validTags = values => Array.isArray(values) && values.length <= 100 &&
        values.every(id => Number.isInteger(id) && id > 0 && id <= 999);
    const validNumber = (value, max) => Number.isInteger(value) && value >= 0 && value <= max;
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1917 || to < from ||
        to > new Date().getFullYear() + 2 || to - from > 9 || !validTags(include) || !validTags(exclude) ||
        !['all', 'any'].includes(match) || !Array.isArray(formats) || formats.length > 6 ||
        !formats.every(value => ['tv', 'movie', 'ova', 'ona', 'special', 'tv_special'].includes(value)) ||
        typeof studio !== 'string' || studio.length > 100 || !validNumber(maxEpisodes, 9999) ||
        !validNumber(maxMinutes, 60000) || !validNumber(minScore, 10) ||
        !['', 'finished_airing', 'currently_airing', 'not_yet_aired'].includes(airing) ||
        !(list === '' || list === 'unseen' || list === 'unlisted' || mal.statuses.has(list)) ||
        typeof library !== 'boolean' || typeof draw !== 'boolean' || !validNumber(previousId, Number.MAX_SAFE_INTEGER) ||
        typeof allPending !== 'boolean' || (allPending && (!draw || list !== 'plan_to_watch')) ||
        !['popular', 'score', 'score_asc', 'newest'].includes(sort)) {
        return res.status(400).json({ message: 'Comprueba los filtros. Puedes seleccionar hasta diez años por búsqueda.' });
    }
    try {
        if (!mal.clientId()) return res.status(503).json({ message: 'Configura MyAnimeList en Administración para explorar anime.' });
        let tracked;
        {
            const config = mal.oauthConfig();
            const token = config && await mal.accessToken(config, req.user.id);
            if (list && !token) return res.status(409).json({ message: 'Vincula tu cuenta de MyAnimeList en Seguimiento para usar el filtro de lista.' });
            if (token) tracked = await mal.userAnimeList(token).catch(error => {
                if (list) throw error;
            });
        }
        const titles = new Map();
        if (allPending) {
            for (const [id, item] of tracked) titles.set(id, item);
        }
        for (let year = from; !allPending && year <= to; year++) {
            const seasons = await Promise.all(explorationSeasons.map(season => explorationSeason(year, season)));
            for (const { items } of seasons) {
                for (const item of items) if (!titles.has(item.id)) titles.set(item.id, item);
            }
        }
        const studioQuery = studio.trim().toLowerCase();
        let items = [...titles.values()].filter(item => {
            const status = tracked?.get(item.id)?.tracking?.status;
            const listMatches = !list || (list === 'unseen' ? status !== 'completed' :
                list === 'unlisted' ? !status : status === list);
            return listMatches &&
                (!include.length || (match === 'all' ? include.every(id => item.genreIds.includes(id)) :
                    include.some(id => item.genreIds.includes(id)))) &&
                !exclude.some(id => item.genreIds.includes(id)) &&
                (!formats.length || formats.includes(item.format)) &&
                (!studioQuery || item.studios.some(name => name.toLowerCase().includes(studioQuery))) &&
                (!airing || item.airingStatus === airing) &&
                (!minScore || (item.mean ?? 0) >= minScore) &&
                (!maxEpisodes || (item.episodes > 0 && item.episodes <= maxEpisodes)) &&
                (!maxMinutes || (item.episodes > 0 && item.episodeDuration > 0 &&
                    item.episodes * item.episodeDuration <= maxMinutes * 60));
        });
        if (items.length) {
            const { recommendationLibrary } = require('../controllers/thumbnail');
            const { canAccessCategory } = require('../utils/accessPolicy');
            items = items.map(item => ({ ...item, tracking: tracked?.get(item.id)?.tracking ?? null }));
            const matches = await recommendationLibrary(items, category => canAccessCategory(req, category));
            if (library) items = items.filter(item => matches.has(item.id));
            items = items.map(item => ({ ...item, ...matches.get(item.id) }));
        }
        if (draw) {
            const candidates = items.filter(item => item.id !== previousId);
            const pool = candidates.length ? candidates : items;
            const item = pool[Math.floor(Math.random() * pool.length)];
            return res.json({ items: item ? [item] : [], count: items.length });
        }
        items.sort((a, b) => (sort === 'score' ? (b.mean ?? 0) - (a.mean ?? 0) :
            sort === 'score_asc' ? (a.mean ?? 11) - (b.mean ?? 11) :
            sort === 'newest' ? Number(b.year) - Number(a.year) : 0) || b.popularity - a.popularity || a.id - b.id);
        res.json({ items });
    } catch (error) { providerError(res, error); }
});

router.get('/discover', limit, async (req, res) => {
    const { kind = 'popular', year, season, genre, page = '1' } = req.query;
    if (!['popular', 'season', 'genre'].includes(kind) ||
        (kind === 'season' && (!['winter', 'spring', 'summer', 'fall'].includes(season) ||
            typeof year !== 'string' || !/^\d{4}$/.test(year) || +year < 1917 || +year > new Date().getFullYear() + 2)) ||
        (kind === 'popular' && (typeof page !== 'string' || !/^\d{1,6}$/.test(page) || +page < 1)) ||
        (kind === 'genre' && (typeof genre !== 'string' || !/^\d{1,3}$/.test(genre) || +genre < 1 ||
            typeof page !== 'string' || !/^\d{1,2}$/.test(page) || +page < 1 || +page > 21))) {
        return res.status(400).json({ message: 'Comprueba los filtros de anime.' });
    }
    try {
        if (!mal.clientId()) return res.status(503).json({ message: 'Configura MyAnimeList en Administración para explorar anime.' });
        res.json(await mal.discover({ kind, year: +year, season, genre: +genre, page: +page }));
    } catch (error) { providerError(res, error); }
});

router.get('/search', limit, async (req, res) => {
    const { q } = req.query;
    const offset = offsetFrom(req.query.offset);
    if (typeof q !== 'string' || q.length > 100 || q.trim().length < 2 || offset === null) return res.sendStatus(400);
    try {
        if (!mal.clientId()) return res.status(503).json({ message: 'La búsqueda de MyAnimeList aún no está configurada.' });
        const config = mal.oauthConfig();
        const token = config && await mal.accessToken(config, req.user.id);
        try {
            res.json(await mal.search(q.trim(), offset, token));
        } catch (error) {
            if (!token || error.status !== 401) throw error;
            res.json(await mal.search(q.trim(), offset));
        }
    } catch (error) { providerError(res, error); }
});

async function withToken(req, res, run) {
    try {
        const config = mal.oauthConfig();
        if (!config) return res.status(503).json({ message: 'La vinculación con MyAnimeList aún no está configurada.' });
        const token = await mal.accessToken(config, req.user.id);
        if (!token) return res.status(409).json({ message: 'Vincula tu cuenta de MyAnimeList para continuar.' });
        res.json(await run(token));
    } catch (error) { providerError(res, error); }
}

router.get('/completed-ids', limit, (req, res) => withToken(req, res, async token => {
    const list = await mal.userAnimeList(token);
    return [...list.values()].filter(item => item.tracking?.status === 'completed').map(item => item.id);
}));

router.get('/list', limit, (req, res) => {
    const { status, sort = 'list_updated_at', finished, format, minutes, episodes, genre, minScore, library } = req.query;
    const offset = offsetFrom(req.query.offset);
    if ((status !== undefined && !mal.statuses.has(status)) || offset === null ||
        !['list_updated_at', 'list_score', 'remaining', 'mal_score'].includes(sort) ||
        (status !== 'plan_to_watch' && [format, minutes, episodes, genre, minScore, library].some(value => value !== undefined)) ||
        (format !== undefined && (typeof format !== 'string' || format.length > 50 ||
            !format.split(',').every(value => ['tv', 'movie', 'ova', 'ona', 'special', 'tv_special'].includes(value)))) ||
        (minutes !== undefined && !['90', '120', '180'].includes(minutes)) ||
        (episodes !== undefined && episodes !== '13') ||
        (genre !== undefined && (typeof genre !== 'string' || genre.length > 120 || !/^[1-9]\d{0,2}(?:,[1-9]\d{0,2})*$/.test(genre))) ||
        (minScore !== undefined && !['6', '7', '8', '9'].includes(minScore)) ||
        (library !== undefined && library !== 'true') ||
        (finished !== undefined && (finished !== 'true' || status !== 'plan_to_watch'))) return res.sendStatus(400);
    return withToken(req, res, async token => {
        const { recommendationLibrary } = require('../controllers/thumbnail');
        const { canAccessCategory } = require('../utils/accessPolicy');
        let matches;
        const match = async items => {
            matches = await recommendationLibrary(items, category => canAccessCategory(req, category));
            return matches;
        };
        const page = await mal.list(status, offset, token, sort, finished === 'true', {
            formats: format?.split(','), minutes: Number(minutes) || 0, episodes: Number(episodes) || 0,
            genres: genre?.split(',').map(Number), minScore: Number(minScore) || 0,
            ...(library && { libraryMatches: match })
        });
        const local = matches || await match(page.items);
        return { ...page, items: page.items.map(item => ({ ...item, ...local.get(item.id) })) };
    });
});

const progressWrites = new Map();
function writeProgress(account, anime, run) {
    const key = account + ':' + anime;
    const previous = progressWrites.get(key) || Promise.resolve();
    const current = previous.catch(() => {}).then(run);
    progressWrites.set(key, current);
    return current.finally(() => {
        if (progressWrites.get(key) === current) progressWrites.delete(key);
    });
}

async function playbackProgress(req, res, save = false) {
    const { category, title, path } = (save ? req.body : req.query) || {};
    if ([category, title, path].some(value => typeof value !== 'string' || !value || value.length > 4096)) return res.sendStatus(400);
    const { canAccessCategory } = require('../utils/accessPolicy');
    const { playbackMalEpisode } = require('../controllers/thumbnail');
    if (!canAccessCategory(req, category)) return res.sendStatus(403);
    return withToken(req, res, async token => {
        const episode = await playbackMalEpisode(category, title, path);
        if (!episode) return null;
        if (!save && req.query.details === '1') return mal.episodeDetails(episode, token);
        return save ? writeProgress(req.user.id, episode.id, () => mal.episodeProgress(episode, token, true))
            : mal.episodeProgress(episode, token);
    });
}

router.get('/playback', limit, (req, res) => playbackProgress(req, res));
router.post('/playback', limit, (req, res) => playbackProgress(req, res, true));

router.get('/calendar', limit, (req, res) => withToken(req, res, async token => {
    const { calendarEpisodes } = require('../controllers/thumbnail');
    const { canAccessCategory } = require('../utils/accessPolicy');
    const entries = await mal.calendar(token);
    const local = await calendarEpisodes(entries, category => canAccessCategory(req, category));
    return entries.map(item => ({ ...item, localEpisode: local.get(item.id) }));
}));

router.get('/suggestions', limit, (req, res) => {
    const offset = offsetFrom(req.query.offset);
    if (offset === null) return res.sendStatus(400);
    return withToken(req, res, token => mal.suggestions(offset, token));
});

async function recommendationsFor(req, token) {
    const { recommendationLibrary } = require('../controllers/thumbnail');
    const { canAccessCategory } = require('../utils/accessPolicy');
    const [result, dismissals] = await Promise.all([
        mal.forYou(token),
        AnimeDismissal.findAll({ where: { accountId: req.user.id }, attributes: ['animeId'], raw: true })
    ]);
    const dismissed = new Set(dismissals.map(row => row.animeId));
    const sequels = result.sequels.filter(item => !dismissed.has(item.id));
    const recommendations = result.recommendations.filter(item => !dismissed.has(item.id));
    const local = await recommendationLibrary([...sequels, ...recommendations], category => canAccessCategory(req, category));
    const addLibraryMatch = item => ({ ...item, inLibrary: false, ...local.get(item.id) });
    return { sequels: sequels.map(addLibraryMatch), recommendations: recommendations.map(addLibraryMatch), incomplete: result.incomplete };
}

router.get('/for-you', limit, (req, res) => withToken(req, res, async token => {
    const { sequels, recommendations, incomplete } = await recommendationsFor(req, token);
    return { sequels, recommendations, incomplete };
}));

router.get('/for-you/chat/status', async (_req, res, next) => {
    try { res.json({ available: Boolean(await localModel.read()) }); }
    catch (error) { next(error); }
});

const chatLimit = rateLimit({ windowMs: 60_000, limit: 6, keyGenerator: req => String(req.user.id),
    message: { message: 'Demasiadas consultas al chat. Inténtalo en un minuto.' } });

async function askLocalModel(settings, messages) {
    try { return await localModel.complete(settings, messages, { reasoningEffort: 'none' }); }
    catch (error) {
        if (error.status !== 400 && error.status !== 422) throw error;
        return localModel.complete(settings, messages);
    }
}

async function chatResponse(res, run) {
    try { return await run(); }
    catch (error) {
        const timeout = error.name === 'TimeoutError';
        res.status(timeout ? 504 : 502);
        return { message: timeout ? 'El modelo local tardó demasiado en responder. Prueba con una consulta más breve.' :
            'El modelo local no dio una respuesta válida. Comprueba que esté disponible y vuelve a intentarlo.' };
    }
}

let chatBusy = false;
router.post('/for-you/chat', chatLimit, async (req, res, next) => {
    const input = animeChat.parseChat(req.body);
    if (!input) return res.status(400).json({ message: 'Escribe una consulta de hasta 600 caracteres.' });
    if (chatBusy) return res.status(429).json({ message: 'El modelo local está respondiendo a otra consulta. Inténtalo en unos instantes.' });
    chatBusy = true;
    try {
        const season = animeChat.seasonalStatusQuestion(input.prompts.at(-1));
        if (season) {
            try { return res.json(animeChat.seasonalStatusReply(season, await mal.chatCatalogue(season.year, season.season))); }
            catch { return res.status(502).json({ message: 'No pude verificar el estado de esa temporada en MyAnimeList. Inténtalo de nuevo.' }); }
        }
        const settings = await localModel.read();
        if (!settings) return res.status(503).json({ message: 'El administrador debe configurar un modelo local en Integraciones.' });
        if (!animeChat.wantsRecommendations(input)) {
            return res.json(await chatResponse(res, async () => {
                const id = animeChat.referencedAnime(input);
                const record = id ? await mal.catalogDetail(id).catch(() => undefined) : undefined;
                const detail = record && { titles: record.titles, year: record.year, genres: record.genres, synopsis: record.synopsis?.slice(0, 2000) };
                const content = await askLocalModel(settings, animeChat.generalMessages(input, detail, req.user.username));
                const reply = typeof content === 'string' ? content.replace(/^\s*<think>[\s\S]*?<\/think>/i, '').trim().slice(0, 3600) : '';
                if (!reply) throw new Error('Respuesta vacía.');
                return { items: [], reply };
            }));
        }
        const criteria = animeChat.criteriaForChat(input);
        if (criteria.author) {
            return res.json({ items: [], reply: 'El catálogo de anime de MyAnimeList no ofrece créditos de autor o director para filtrar con fiabilidad. Puedo buscar por estudio, género o año, o responder una pregunta sobre la obra del autor.' });
        }
        await withToken(req, res, async token => {
            const { recommendationLibrary } = require('../controllers/thumbnail');
            const { canAccessCategory } = require('../utils/accessPolicy');
            const [userList, pages, dismissals] = await Promise.all([
                mal.userAnimeList(token),
                criteria.pending ? [] : Promise.all((criteria.years.length ? criteria.years : [undefined]).map(year => mal.chatCatalogue(year))),
                AnimeDismissal.findAll({ where: { accountId: req.user.id }, attributes: ['animeId'], raw: true })
            ]);
            const excluded = new Set([...input.shown, ...dismissals.map(row => row.animeId)]);
            const catalog = criteria.pending ? [...userList.values()] : [...new Map(pages.flat().map(item => [item.id, item])).values()];
            const ranked = animeChat.candidatesForChat(catalog, userList, excluded, criteria);
            const pool = criteria.library ? ranked : ranked.slice(0, 36);
            const local = await recommendationLibrary(pool, category => canAccessCategory(req, category));
            const eligible = pool.filter(item => !criteria.library || local.has(item.id)).slice(0, 36);
            const verified = criteria.firstOnly ? await mal.withoutPrequels(eligible, token) : eligible;
            const candidates = verified.map(item => ({ ...item, inLibrary: false, ...local.get(item.id) }));
            if (!candidates.length) return { items: [], reply: criteria.pending
                ? 'No encontré más títulos en tus pendientes que cumplan esos criterios.'
                : 'No encontré más títulos en el catálogo consultado que cumplan esos criterios.' };
            return chatResponse(res, async () => {
                const profile = animeChat.profileForChat(userList, criteria);
                const content = await askLocalModel(settings, animeChat.messagesForChat(candidates, profile, input.prompts, input.variety, req.user.username));
                return animeChat.chatResult(content, candidates, criteria, profile);
            });
        });
    } catch (error) { next(error); }
    finally { chatBusy = false; }
});

function dismissalId(value) {
    const id = Number(value);
    return typeof value === 'string' && /^\d{1,10}$/.test(value) && id > 0 && id <= 0xffffffff ? id : null;
}

router.get('/for-you/dismissals', limit, async (req, res, next) => {
    const after = req.query.after === undefined ? 0 : dismissalId(req.query.after);
    if (after === null) return res.sendStatus(400);
    try {
        const pageSize = 12;
        const rows = await AnimeDismissal.findAll({
            where: { accountId: req.user.id, animeId: { [Op.gt]: after } },
            attributes: ['animeId'], order: [['animeId', 'ASC']], limit: pageSize + 1, raw: true
        });
        const page = rows.slice(0, pageSize);
        const items = await Promise.all(page.map(async ({ animeId: id }) => {
            const detail = await mal.catalogDetail(id).catch(() => undefined);
            return { id, title: detail?.titles[0] || 'Anime #' + id, cover: detail?.coverUrl || null };
        }));
        res.json({ items, next: rows.length > pageSize ? page.at(-1).animeId : null });
    } catch (error) { next(error); }
});

async function setDismissal(req, res, next) {
    const animeId = dismissalId(req.params.id);
    if (animeId === null) return res.sendStatus(400);
    const key = { accountId: req.user.id, animeId };
    try {
        if (req.method === 'PUT') await AnimeDismissal.upsert(key);
        else await AnimeDismissal.destroy({ where: key });
        res.sendStatus(204);
    } catch (error) { next(error); }
}

router.put('/for-you/dismissals/:id', limit, setDismissal);
router.delete('/for-you/dismissals/:id', limit, setDismissal);

router.get('/statistics', limit, (req, res) => withToken(req, res, async token => {
    const { calendarEpisodes } = require('../controllers/thumbnail');
    const { canAccessCategory } = require('../utils/accessPolicy');
    const statistics = await mal.statistics(token);
    const local = await calendarEpisodes(statistics.pending, category => canAccessCategory(req, category));
    return { ...statistics, pending: statistics.pending.map(item => ({ ...item, localEpisode: local.get(item.id) })) };
}));

router.patch('/list/:id', limit, (req, res) => {
    const id = Number(req.params.id);
    const { status, score, episodes } = req.body || {};
    if (!/^\d+$/.test(req.params.id) || !Number.isSafeInteger(id) || id < 1 || !mal.statuses.has(status) ||
        !Number.isSafeInteger(score) || score < 0 || score > 10 || !Number.isSafeInteger(episodes) || episodes < 0 || episodes > 10000) {
        return res.status(400).json({ message: 'Comprueba el estado, los episodios vistos y la puntuación.' });
    }
    return withToken(req, res, token => writeProgress(req.user.id, id, () => mal.update(id, { status, score, episodes }, token)));
});

module.exports = router;
