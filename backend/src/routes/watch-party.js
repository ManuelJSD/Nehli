const router = require('express').Router();
const { randomUUID } = require('node:crypto');
const session = require('../middleware/session');
const { findVideo } = require('../controllers/stream');
const { canAccessCategory } = require('../utils/accessPolicy');

const rooms = new Map();
const lifetime = 90_000;
router.use(session, (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
});

function snapshot(body) {
    const { position, paused, rate } = body || {};
    if (!Number.isFinite(position) || position < 0 || position > 86400 ||
        typeof paused !== 'boolean' || !Number.isFinite(rate) || rate < .25 || rate > 4) return;
    return { position, paused, rate, updated: Date.now() };
}

router.post('/', async (req, res, next) => {
    const state = snapshot(req.body);
    const episode = req.body?.path;
    if (!state || typeof episode !== 'string') return res.sendStatus(400);
    try {
        const video = await findVideo(episode);
        if (video.categories.some(category => !canAccessCategory(req, category))) return res.sendStatus(403);
        for (const [id, room] of rooms) {
            if (Date.now() - room.state.updated > lifetime || room.host === req.user.id) rooms.delete(id);
        }
        if (rooms.size >= 100) return res.sendStatus(503);
        const id = randomUUID();
        rooms.set(id, { host: req.user.id, episode, categories: video.categories, state });
        res.status(201).json({ id });
    } catch (error) {
        if (error.status) return res.sendStatus(error.status);
        next(error);
    }
});

router.use('/:id', (req, res, next) => {
    const room = rooms.get(req.params.id);
    if (!room || Date.now() - room.state.updated > lifetime) return res.sendStatus(404);
    if (room.categories.some(category => !canAccessCategory(req, category))) return res.sendStatus(403);
    req.watchRoom = room;
    next();
});

router.get('/:id', (req, res) => {
    const { episode, state } = req.watchRoom;
    if (req.query.path !== episode) return res.sendStatus(409);
    const position = state.position + (state.paused ? 0 : (Date.now() - state.updated) / 1000 * state.rate);
    res.json({ position, paused: state.paused, rate: state.rate });
});

router.put('/:id', (req, res) => {
    const room = req.watchRoom;
    if (room.host !== req.user.id) return res.sendStatus(403);
    if (req.body?.path !== room.episode) return res.sendStatus(409);
    const state = snapshot(req.body);
    if (!state) return res.sendStatus(400);
    room.state = state;
    res.sendStatus(204);
});

router.delete('/:id', (req, res) => {
    if (req.watchRoom.host !== req.user.id) return res.sendStatus(403);
    rooms.delete(req.params.id);
    res.sendStatus(204);
});

module.exports = router;
