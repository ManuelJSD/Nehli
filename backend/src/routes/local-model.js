const router = require('express').Router();
const { rateLimit } = require('express-rate-limit');
const session = require('../middleware/session');
const admin = require('../middleware/rol')(['admin']);
const model = require('../utils/localModel');

router.use(session, admin, (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
});

const limit = rateLimit({ windowMs: 60_000, limit: 6, keyGenerator: req => String(req.user.id),
    message: { message: 'Demasiadas consultas. Inténtalo en un minuto.' } });
const display = settings => ({
    url: settings?.url || '', model: settings?.model || '', keyConfigured: Boolean(settings?.apiKey)
});

router.get('/', async (_req, res, next) => {
    try { res.json(display(await model.read())); }
    catch (error) { next(error); }
});

let saving = false;
router.put('/', limit, async (req, res, next) => {
    if (saving) return res.status(409).json({ message: 'Ya se está guardando la configuración.' });
    saving = true;
    try {
        const settings = model.parse(req.body, await model.read());
        if (!settings) return res.status(400).json({ message: 'Comprueba la dirección local, el modelo y la clave.' });
        await model.write(settings);
        res.json(display(settings));
    } catch (error) { next(error); }
    finally { saving = false; }
});

let testing = false;
router.post('/test', limit, async (req, res, next) => {
    if (testing) return res.status(409).json({ message: 'Ya hay una prueba de conexión en curso.' });
    testing = true;
    try {
        const settings = model.parse(req.body, await model.read());
        if (!settings) return res.status(400).json({ message: 'Comprueba la dirección local, el modelo y la clave.' });
        const status = await model.test(settings).catch(error => error.name === 'TimeoutError' ? 504 : 502);
        if (status === 204) return res.sendStatus(204);
        const message = status === 401 || status === 403 ? 'El servidor rechazó la clave de acceso.' :
            status === 400 || status === 404 ? 'El servidor rechazó el modelo. Comprueba su nombre y que esté disponible.' :
            status === 504 ? 'El modelo tardó demasiado en responder.' :
            'No se pudo obtener una respuesta del modelo. Comprueba que el servidor esté accesible desde Nehli.';
        res.status(status === 504 ? 504 : 502).json({ message });
    } catch (error) { next(error); }
    finally { testing = false; }
});

module.exports = router;
