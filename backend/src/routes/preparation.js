const router = require('express').Router();
const session = require('../middleware/session');
const admin = require('../middleware/rol')(['admin']);
const WatchProgress = require('../models/watchProgress');
const queue = require('../utils/videoPreparation');
const openings = require('../utils/openingAnalysis');
const { canAccessCategory } = require('../utils/accessPolicy');
const { preparationInput, findVideo, probeVideo } = require('../controllers/stream');
const { getVideos } = require('../controllers/video');

queue.start(preparationInput);
openings.start(findVideo, queue.blocked, probeVideo);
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

router.get('/', admin, async (_req, res, next) => {
    try { res.json({ ...await queue.state(), openingJobs: openings.status() }); }
    catch (error) { next(error); }
});
router.get('/location', admin, (_req, res) => res.json(queue.storageLocation()));
router.get('/worker/download', admin, (_req, res, next) => {
    res.download(require('node:path').join(__dirname, '../workers/video-worker.js'), 'video-worker.js', error => {
        if (error) next(error);
    });
});
router.put('/workers/pause', admin, (req, res, next) => {
    try { res.json(queue.pauseNodes(req.body?.paused)); }
    catch (error) { next(error); }
});
router.put('/nodes/:id', admin, (req, res, next) => {
    try { res.json(queue.updateNode(req.params.id, req.body)); }
    catch (error) { next(error); }
});
router.post('/nodes/:id/poll', admin, async (req, res, next) => {
    try { res.json(await queue.pollNode(req.params.id, req.body)); }
    catch (error) { next(error); }
});
router.get('/nodes/:id/jobs/:lease/input', admin, (req, res, next) => {
    try { res.sendFile(queue.remoteInput(req.params.id, req.params.lease), error => { if (error) next(error); }); }
    catch (error) { next(error); }
});
router.put('/nodes/:id/jobs/:lease/output/parts/:part', admin, async (req, res, next) => {
    if (!/^\d{1,8}$/.test(req.params.part)) return res.sendStatus(400);
    try {
        await queue.appendRemote(req.params.id, req.params.lease, Number(req.params.part), req);
        res.sendStatus(204);
    } catch (error) { next(error); }
});
router.post('/nodes/:id/jobs/:lease/output/complete', admin, async (req, res, next) => {
    try {
        await queue.completeRemote(req.params.id, req.params.lease, req.body, probeVideo);
        res.sendStatus(204);
    } catch (error) { next(error); }
});
router.put('/:id/order', admin, (req, res, next) => {
    try { queue.updateOrder(req.params.id, req.body); res.sendStatus(204); }
    catch (error) {
        if (error.status) return res.status(error.status).json({ message: error.message });
        next(error);
    }
});
router.put('/location', admin, (req, res, next) => {
    try { res.json(queue.changeLocation(req.body?.directory)); }
    catch (error) {
        if (error.status) return res.status(error.status).json({ message: error.message });
        next(error);
    }
});

async function watchedPaths(account) {
    const rows = await WatchProgress.findAll({
        where: { account_id: account, completed: true }, attributes: ['episode_path'], raw: true
    });
    return new Set(rows.map(row => row.episode_path));
}

router.get('/copies/watched', admin, async (req, res, next) => {
    try {
        const candidates = await queue.watchedCopies(await watchedPaths(req.user.id), findVideo);
        const entries = candidates.slice(0, 2000);
        res.json({ total: candidates.length, ids: entries.map(entry => entry.id), bytes: entries.reduce((sum, entry) => sum + entry.size, 0) });
    } catch (error) { next(error); }
});

router.post('/copies/watched', admin, async (req, res, next) => {
    const { confirmed, ids } = req.body || {};
    if (confirmed !== true || !Array.isArray(ids) || !ids.length || ids.length > 2000 ||
        ids.some(id => typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id))) return res.sendStatus(400);
    try {
        const entries = await queue.watchedCopies(await watchedPaths(req.user.id), findVideo, new Set(ids));
        const result = await queue.cleanWatched(entries, findVideo);
        const missing = new Set(ids).size - entries.length;
        if (missing > 0) result.reasons.unavailable = (result.reasons.unavailable || 0) + missing;
        res.json({ ...result, remaining: new Set(ids).size - result.removed });
    } catch (error) { next(error); }
});

router.get('/copies', admin, async (_req, res, next) => {
    try { res.json(await queue.copies(findVideo)); }
    catch (error) { next(error); }
});
router.delete('/history', admin, (_req, res, next) => {
    try { res.json({ removed: queue.clearHistory() }); }
    catch (error) { next(error); }
});

router.post('/retry', admin, (_req, res) => {
    const added = queue.retry();
    res.status(added ? 202 : 200).json({ added });
});

router.post('/:id/retry', admin, (req, res) => {
    const added = queue.retry(req.params.id);
    res.status(added ? 202 : 409).json({ added, ...(added ? {} : { message: 'El vídeo ya no figura como fallido.' }) });
});

router.get('/current-copy', admin, async (req, res, next) => {
    if (typeof req.query.path !== 'string' || !req.query.path) return res.sendStatus(400);
    try { res.json(await queue.currentCopy(req.query.path, findVideo)); }
    catch (error) { next(error); }
});

function replacementRoute(action) {
    return async (req, res, next) => {
        if (action !== 'check' && req.body?.confirmed !== true) return res.sendStatus(400);
        try {
            const result = await queue.replacement(req.params.id, findVideo, probeVideo, action);
            if (action === 'check' || ['replaced', 'restored'].includes(result.state)) return res.json(result);
            res.status(result.state === 'unavailable' ? 404 : 409).json({ ...result, message: result.reason });
        } catch (error) { next(error); }
    };
}
router.get('/copies/:id/replacement', admin, replacementRoute('check'));
router.post('/copies/:id/replacement', admin, replacementRoute('replace'));
router.post('/copies/:id/restore', admin, replacementRoute('restore'));

router.delete('/:id/copy', admin, async (req, res, next) => {
    try {
        const result = await queue.removeCopy(req.params.id, findVideo);
        if (result === 'playing') return res.status(409).json({ message: 'Espera a que termine la reproducción para eliminar la copia.' });
        if (result === 'replaced') return res.status(409).json({ message: 'Restaura el original antes de eliminar esta copia.' });
        if (result === 'unavailable') return res.status(404).json({ message: 'Ya no hay una copia preparada disponible para este vídeo.' });
        res.sendStatus(204);
    } catch (error) { next(error); }
});

router.delete(['/', '/:id'], admin, (req, res) => {
    res.json({ cancelled: queue.cancel(req.params.id) });
});

const analysisKinds = new Set(['opening', 'ending', 'both']);

async function analysisSeasons(input) {
    const { category, title } = input || {};
    if ([category, title].some(value => typeof value !== 'string' || !value || value.length > 4096)) return undefined;
    const catalog = await getVideos();
    if (!Object.hasOwn(catalog, category) || !Object.hasOwn(catalog[category], title)) return undefined;
    return openings.seasons(catalog[category][title]);
}

router.get(['/openings/seasons', '/endings/seasons', '/analysis/seasons'], admin, async (req, res, next) => {
    try {
        const seasons = await analysisSeasons(req.query);
        if (!seasons) return res.sendStatus(404);
        res.json([...seasons].map(([id, episodes]) => ({ id, count: episodes.length })));
    } catch (error) { next(error); }
});

function enqueueAnalysis(defaultKind) {
    return async (req, res, next) => {
        try {
            const kind = req.body?.kind ?? defaultKind;
            if (!analysisKinds.has(kind)) return res.status(400).json({ message: 'Tipo de análisis no válido.' });
            const seasons = await analysisSeasons(req.body);
            const episodes = seasons?.get(req.body?.season);
            if (!episodes || episodes.length < 3 || episodes.length > 200) {
                return res.status(400).json({ message: 'Selecciona un grupo de entre 3 y 200 episodios.' });
            }
            const { category, title, season } = req.body;
            if (!openings.enqueue(category, title, season, episodes, kind)) {
                return res.status(409).json({ message: 'La temporada ya está en análisis o la cola está llena.' });
            }
            res.sendStatus(202);
        } catch (error) { next(error); }
    };
}

router.post('/analysis', admin, enqueueAnalysis('opening'));
router.post('/openings', admin, enqueueAnalysis('opening'));
router.post('/endings', admin, enqueueAnalysis('ending'));

function files(entry) {
    return [...(entry.videos || []), ...Object.values(entry.folders || {}).flatMap(files)];
}

router.put('/auto-next', admin, (req, res, next) => {
    if (typeof req.body?.enabled !== 'boolean') return res.sendStatus(400);
    try { res.json(queue.setAutoNext(req.body.enabled)); }
    catch (error) { next(error); }
});

router.post('/auto-next', async (req, res, next) => {
    if (!queue.storageLocation().autoNext) return res.sendStatus(204);
    const { category, title, current, upcoming } = req.body || {};
    if ([category, title, current, upcoming].some(value => typeof value !== 'string' || !value || value.length > 4096) ||
        current === upcoming) return res.sendStatus(400);
    if (!canAccessCategory(req, category)) return res.sendStatus(403);
    try {
        const catalog = await getVideos();
        if (!Object.hasOwn(catalog, category) || !Object.hasOwn(catalog[category], title)) return res.sendStatus(404);
        const entries = files(catalog[category][title]);
        const episode = entries.find(file => file.relPath === upcoming);
        if (!episode || !entries.some(file => file.relPath === current)) return res.sendStatus(404);
        queue.enqueueNext({ category, title, name: episode.name, path: episode.relPath });
        res.sendStatus(204);
    } catch (error) { next(error); }
});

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
        res.status(202).json({ added: await queue.enqueueVideos([...unique.values()], findVideo) });
    } catch (error) {
        next(error);
    }
});

module.exports = router;
