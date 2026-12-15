const router = require('express').Router();
const { createHash } = require('node:crypto');
const session = require('../middleware/session');
const { canAccessCategory } = require('../utils/accessPolicy');
const Preferences = require('../models/viewingPreference');

router.use(session, (req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
});

router.get('/', async (req, res, next) => {
    try {
        const rows = await Preferences.findAll({ where: { accountId: req.user.id } });
        res.json({
            autoplay: rows.some(row => row.key === 'autoplay'),
            translateSynopsis: rows.some(row => row.key === 'translate-synopsis'),
            watchlist: rows.filter(row => row.category && canAccessCategory(req, row.category))
                .map(({ category, title }) => ({ category, title }))
        });
    } catch (error) { next(error); }
});

for (const key of ['autoplay', 'translate-synopsis']) router.put('/' + key, async (req, res, next) => {
    if (typeof req.body?.enabled !== 'boolean') return res.sendStatus(400);
    const entry = { accountId: req.user.id, key };
    try {
        if (req.body.enabled) await Preferences.upsert(entry);
        else await Preferences.destroy({ where: entry });
        res.sendStatus(204);
    } catch (error) { next(error); }
});

router.put('/watchlist', async (req, res, next) => {
    const { category, title, saved } = req.body || {};
    if (![category, title].every(value => typeof value === 'string' && value.length > 0 && value.length <= 512) ||
        typeof saved !== 'boolean') return res.sendStatus(400);
    if (!canAccessCategory(req, category)) return res.sendStatus(403);
    const key = createHash('sha256').update(JSON.stringify([category, title])).digest('hex');
    const entry = { accountId: req.user.id, key };
    try {
        if (saved) await Preferences.upsert({ ...entry, category, title });
        else await Preferences.destroy({ where: entry });
        res.sendStatus(204);
    } catch (error) { next(error); }
});

module.exports = router;
