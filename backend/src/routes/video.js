const express = require('express');
const router = express.Router();
const authMiddleware = require('../middleware/session');
const { canAccessCategory, requireCategory, setMediaCookie } = require('../utils/accessPolicy');
const controller = require('../controllers/video');
const thumbnailController = require('../controllers/thumbnail');
const VideoRating = require('../models/videoRating');
const { createHash } = require('node:crypto');

async function ratingTitle(req, res, next) {
    const { category, title } = req.query;
    if (typeof category !== 'string' || typeof title !== 'string' || !category || !title) return res.sendStatus(400);
    try {
        const catalog = await controller.getVideos();
        if (!Object.hasOwn(catalog, category) || !Object.hasOwn(catalog[category], title)) return res.sendStatus(404);
        req.ratingKey = createHash('sha256').update(JSON.stringify([category, title])).digest('hex');
        next();
    } catch (error) { next(error); }
}
router.get('/rating', authMiddleware, requireCategory, ratingTitle, async (req, res, next) => {
    try {
        const row = await VideoRating.findOne({ where: { accountId: req.user.id, titleKey: req.ratingKey } });
        res.set('Cache-Control', 'private, no-store').json({ score: row?.score ?? null });
    } catch (error) { next(error); }
});
router.put('/rating', authMiddleware, requireCategory, ratingTitle, async (req, res, next) => {
    const score = req.body?.score;
    if (!Number.isInteger(score) || score < 1 || score > 10) return res.sendStatus(400);
    try {
        await VideoRating.upsert({ accountId: req.user.id, titleKey: req.ratingKey, score });
        res.sendStatus(204);
    } catch (error) { next(error); }
});

/**
 * @swagger
 * tags:
 *   name: Videos
 *   description: API para obtener información de videos del servidor multimedia
 */

/**
 * @swagger
 * /video/videos:
 *   get:
 *     summary: Obtiene el catálogo completo de videos
 *     tags: [Videos]
 *     security:
 *       - bearerAuth: []
 *     description: >
 *       Devuelve la estructura de categorías y subcategorías con los archivos
 *       de video y thumbnails disponibles. Requiere autenticación.
 *     responses:
 *       200:
 *         description: Catálogo de videos
 *       401:
 *         description: No autenticado
 */
router.get('/videos', authMiddleware, async (req, res) => {
  try {
    const videos = await controller.getVideos();
    setMediaCookie(req, res);
    res.set('Cache-Control', 'no-store').json(Object.fromEntries(
      Object.entries(videos).filter(([category]) => canAccessCategory(req, category))
    ));
  } catch (error) {
    console.error('Error al obtener videos:', error);
    res.status(500).json({ error: 'Error al obtener el catálogo de videos.' });
  }
});

/**
 * @swagger
 * /video/thumbnail:
 *   get:
 *     summary: Obtiene una redirección a la portada de un título externo
 *     tags: [Videos]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: category
 *         schema:
 *           type: string
 *         required: true
 *       - in: query
 *         name: title
 *         schema:
 *           type: string
 *         required: true
 *     responses:
 *       302:
 *         description: Redirección a la imagen original
 *       404:
 *         description: No se encontró la imagen
 */
router.get('/thumbnail', authMiddleware.mediaSession, requireCategory, thumbnailController.getThumbnail);

/**
 * @swagger
 * /video/info:
 *   get:
 *     summary: Obtiene la metadata extendida de un título
 *     tags: [Videos]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: category
 *         schema:
 *           type: string
 *         required: true
 *       - in: query
 *         name: title
 *         schema:
 *           type: string
 *         required: true
 *     responses:
 *       200:
 *         description: Objeto con la información de la película/serie
 */
router.get('/info', authMiddleware, requireCategory, thumbnailController.getInfo);

const requireAdmin = (req, res, next) => req.user?.role === 'admin' ? next() : res.sendStatus(403);
router.get('/review', authMiddleware, requireAdmin, thumbnailController.getReview);
router.get('/editor', authMiddleware, requireAdmin, thumbnailController.getEditor);
router.get('/editor/anime', authMiddleware, requireAdmin, thumbnailController.searchEditorAnime);
router.put('/editor', authMiddleware, requireAdmin, thumbnailController.saveEditor);

module.exports = router;
