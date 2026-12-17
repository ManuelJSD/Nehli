const { Router, raw } = require('express');
const router = Router();
const { rateLimit } = require('express-rate-limit');
const session = require('../middleware/session');
const admin = require('../middleware/rol')(['admin']);
const deluge = require('../utils/deluge');
const settings = require('../utils/delugeSettings');

router.use(session, admin, (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
});

const limit = rateLimit({ windowMs: 60_000, limit: 30, keyGenerator: req => String(req.user.id),
    message: { message: 'Demasiadas consultas a Deluge. Inténtalo en un minuto.' } });

function handler(action) {
    return async (req, res) => {
        try { await action(req, res); }
        catch (error) {
            res.status(error.status || 500).json({ message: error.status ? error.message : 'No se pudo completar la operación de Deluge.' });
        }
    };
}

function publicSettings(config) {
    return { url: config?.url ?? 'http://127.0.0.1:8112/json', configured: Boolean(config) };
}

async function candidate(body) {
    const { url, password } = body || {};
    const address = deluge.endpoint(url);
    if (!address) throw deluge.fail(400, 'Introduce una dirección HTTP o HTTPS de Deluge Web con una IP privada o local.');
    if (typeof password !== 'string' || password.length > 1024) throw deluge.fail(400, 'Introduce la contraseña de Deluge Web.');
    if (password) return { url: address, password };
    const saved = await settings.read();
    if (saved?.url === address) return saved;
    throw deluge.fail(400, 'Introduce la contraseña para esta dirección de Deluge Web.');
}

async function configured() {
    const config = await settings.read();
    if (!config) throw deluge.fail(409, 'Guarda primero la conexión con Deluge.');
    return config;
}

router.get('/settings', handler(async (_req, res) => res.json(publicSettings(await settings.read()))));
router.post('/test', limit, handler(async (req, res) => {
    await deluge.test(await candidate(req.body));
    res.sendStatus(204);
}));
router.put('/settings', limit, handler(async (req, res) => {
    const config = await candidate(req.body);
    await deluge.test(config);
    await settings.write(config);
    res.json(publicSettings(config));
}));
router.get('/downloads', limit, handler(async (_req, res) => {
    res.json(await deluge.list(await configured()));
}));
router.post('/downloads', limit, handler(async (req, res) => {
    const link = deluge.magnet(req.body?.magnet);
    if (!link) throw deluge.fail(400, 'Introduce un enlace magnet de BitTorrent válido.');
    res.status(201).json({ id: await deluge.add(await configured(), link) });
}));

router.post('/downloads/file', limit, raw({ type: 'application/x-bittorrent', limit: '2mb', inflate: false }),
    handler(async (req, res) => {
        const bytes = req.body;
        // A .torrent is a bencoded dictionary. Deluge validates its metadata.
        if (!Buffer.isBuffer(bytes) || bytes.length < 3 || bytes[0] !== 100 || bytes.at(-1) !== 101) {
            throw deluge.fail(400, 'Selecciona un archivo .torrent válido.');
        }
        res.status(201).json({ id: await deluge.addTorrent(await configured(), bytes) });
    }));

router.patch('/downloads/:id/state', limit, handler(async (req, res) => {
    const { id } = req.params;
    const { paused } = req.body || {};
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(id) || typeof paused !== 'boolean') return res.sendStatus(400);
    await deluge.setPaused(await configured(), id.toLowerCase(), paused);
    res.sendStatus(204);
}));

module.exports = router;
