const router = require('express').Router();
const session = require('../middleware/session');
const admin = require('../middleware/rol')(['admin']);
const log = require('../utils/activityLog');
const storage = require('../utils/activityStorage');

router.get('/', session, admin, async (req, res, next) => {
    const { category, level, before } = req.query;
    if ((category !== undefined && !['nehli', 'disk', 'admin', 'pm2', 'system'].includes(category)) ||
        (level !== undefined && !['info', 'warning', 'error'].includes(level)) ||
        (before !== undefined && (typeof before !== 'string' || !/^[0-9a-f-]{36}$/.test(before)))) {
        return res.sendStatus(400);
    }
    try {
        const volumes = storage.current().length ? storage.current() : await storage.sample();
        res.set('Cache-Control', 'private, no-store').json({ ...await log.list({ category, level, before }), volumes });
    } catch (error) { next(error); }
});

router.delete('/', session, admin, async (req, res, next) => {
    try {
        const removed = await log.clear();
        log.record('admin', 'info', 'Se limpió el registro de actividad.', {
            actor: String(req.user.username ?? '').slice(0, 100), actorId: Number(req.user.id)
        });
        res.json({ removed });
    } catch (error) { next(error); }
});

module.exports = router;
