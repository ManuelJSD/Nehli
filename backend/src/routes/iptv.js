const express = require('express');
const router = express.Router();
const session = require('../middleware/session');
const IptvSource = require('../models/iptvSource');
const { fetchPlaylist, parseM3u, safeSourceUrl, sourceId, sourceName } = require('../utils/iptvM3u');

router.use(session, (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

function publicSource(source) {
    return { id: source.id, name: source.name, updatedAt: source.updatedAt, refreshable: Boolean(source.sourceUrl), channels: source.channels || [] };
}

router.get('/sources', async (req, res, next) => {
    try { res.json({ sources: (await IptvSource.findAll({ where: { accountId: req.user.id }, order: [['name', 'ASC']] })).map(publicSource) }); }
    catch (error) { next(error); }
});

router.post('/sources/url', async (req, res, next) => {
    try {
        const name = sourceName(req.body?.name);
        const url = await safeSourceUrl(req.body?.url);
        if (!name || !url) return res.status(400).json({ message: 'Indica un nombre y una URL HTTP o HTTPS válida.' });
        const id = sourceId();
        const channels = parseM3u(await fetchPlaylist(url), id);
        const source = await IptvSource.create({ id, accountId: req.user.id, name, sourceUrl: url, channels });
        res.status(201).json(publicSource(source));
    } catch (error) {
        res.status(502).json({ message: error.message || 'No se pudo cargar la lista M3U.' });
    }
});

router.post('/sources/file', express.text({ type: ['text/plain', 'application/octet-stream'], limit: '5mb' }), async (req, res, next) => {
    try {
        const name = sourceName(req.query.name);
        if (!name) return res.status(400).json({ message: 'Indica un nombre para la lista.' });
        const id = sourceId();
        const channels = parseM3u(req.body, id);
        const source = await IptvSource.create({ id, accountId: req.user.id, name, sourceUrl: null, channels });
        res.status(201).json(publicSource(source));
    } catch (error) {
        if (error instanceof SyntaxError) return res.status(400).json({ message: 'No se pudo leer el archivo M3U.' });
        res.status(400).json({ message: error.message || 'No se pudo importar el archivo M3U.' });
    }
});

router.post('/sources/:id/refresh', async (req, res, next) => {
    try {
        const source = await IptvSource.findOne({ where: { id: req.params.id, accountId: req.user.id } });
        if (!source) return res.sendStatus(404);
        if (!source.sourceUrl) return res.status(409).json({ message: 'Esta lista se importó desde un archivo y no tiene URL para actualizar.' });
        const channels = parseM3u(await fetchPlaylist(source.sourceUrl), source.id);
        await source.update({ channels });
        res.json(publicSource(source));
    } catch (error) { res.status(502).json({ message: error.message || 'No se pudo actualizar la lista.' }); }
});

router.delete('/sources/:id', async (req, res, next) => {
    try {
        const removed = await IptvSource.destroy({ where: { id: req.params.id, accountId: req.user.id } });
        if (!removed) return res.sendStatus(404);
        res.sendStatus(204);
    } catch (error) { next(error); }
});

module.exports = router;
