const router = require('express').Router();
const session = require('../middleware/session');
const admin = require('../middleware/rol')(['admin']);
const queue = require('../utils/videoPreparation');
const { preparationInput } = require('../controllers/stream');
const { getVideos } = require('../controllers/video');

queue.start(preparationInput);
router.use(session, (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
});

router.post('/playback', (req, res) => {
    const { id, playing, sequence } = req.body || {};
    if (typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id) || typeof playing !== 'boolean' ||
        !Number.isSafeInteger(sequence) || sequence < 1) return res.sendStatus(400);
    queue.playback(req.user.id, id, playing, sequence);
    res.sendStatus(204);
});

router.get('/', admin, (_req, res) => res.json(queue.state()));

router.delete(['/', '/:id'], admin, (req, res) => {
    res.json({ cancelled: queue.cancel(req.params.id) });
});

function files(entry) {
    return [...(entry.videos || []), ...Object.values(entry.folders || {}).flatMap(files)];
}

router.post('/', admin, async (req, res, next) => {
    const { category, title, path } = req.body || {};
    if (typeof category !== 'string' || typeof title !== 'string' || (path !== undefined && typeof path !== 'string')) {
        return res.sendStatus(400);
    }
    try {
        const catalog = await getVideos();
        if (!Object.hasOwn(catalog, category) || !Object.hasOwn(catalog[category], title)) return res.sendStatus(404);
        const entries = files(catalog[category][title]).filter(file => path === undefined || path === file.relPath);
        if (!entries.length) return res.sendStatus(404);
        const unique = new Map(entries.map(file => [file.relPath, { category, title, name: file.name, path: file.relPath }]));
        res.status(202).json({ added: queue.enqueue([...unique.values()]) });
    } catch (error) {
        next(error);
    }
});

module.exports = router;
