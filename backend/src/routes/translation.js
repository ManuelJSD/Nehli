const router = require('express').Router();
const { createHash } = require('node:crypto');
const { rateLimit } = require('express-rate-limit');
const session = require('../middleware/session');
const { translateSynopsis } = require('../utils/animeTranslation');

const translations = new Map();
router.post('/synopsis', session, rateLimit({
    windowMs: 60_000,
    limit: 24,
    keyGenerator: req => String(req.user.id)
}), async (req, res) => {
    const { text } = req.body || {};
    if (typeof text !== 'string' || !text.trim() || text.length > 8000) return res.sendStatus(400);
    const key = createHash('sha256').update(text.trim()).digest('hex');
    let translation = translations.get(key);
    if (!translation) {
        if (translations.size >= 150) translations.delete(translations.keys().next().value);
        translation = translateSynopsis(text.trim());
        translations.set(key, translation);
    }
    try {
        res.set('Cache-Control', 'private, no-store').json({ synopsis: await translation });
    } catch {
        if (translations.get(key) === translation) translations.delete(key);
        res.sendStatus(502);
    }
});

module.exports = router;
