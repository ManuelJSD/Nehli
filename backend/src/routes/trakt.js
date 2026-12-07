const router = require('express').Router();
const { rateLimit } = require('express-rate-limit');
const session = require('../middleware/session');
const { searchTitles } = require('../utils/trakt');
const oauth = require('../utils/traktOAuth');
const Connection = require('../models/traktConnection');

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
        const headers = {
            'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'Nehli/1.0', 'trakt-api-version': '2',
            'trakt-api-key': config.clientId, Authorization: `Bearer ${token}`
        };
        async function call(path, body) {
            const response = await fetch('https://api.trakt.tv' + path, {
                headers, redirect: 'error', signal: AbortSignal.timeout(5000),
                ...(body && { method: 'POST', body: JSON.stringify(body) })
            });
            if (!response.ok) {
                const error = new Error('Falló la solicitud a Trakt.');
                error.status = response.status;
                throw error;
            }
            return response.json();
        }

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
