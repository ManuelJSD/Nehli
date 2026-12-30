const express = require('express');
const router = express.Router();
const session = require('../middleware/session');
const admin = require('../middleware/rol')(['admin']);
const { canAccessMusic, requireMusic, setMediaCookie } = require('../utils/accessPolicy');
const { notePlayback } = require('../utils/metadataCache');
const { streamYoutubeAudio } = require('../utils/youtubeAudio');
const { downloadYoutubeAudio } = require('../utils/youtubeDownload');
const controller = require('../controllers/musica');

router.use((req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
});

router.get('/access', session, async (req, res, next) => {
    try { res.json({ allowed: await canAccessMusic(req.user) }); }
    catch (error) { next(error); }
});

const { execFile } = require('node:child_process');
const probe = require('node:util').promisify(execFile);

const youtubeMusicThemes = new Map([
    ['pop', 'pop hits'],
    ['rock', 'rock alternativo canciones'],
    ['electronic', 'electronic dance music'],
    ['soundtracks', 'bandas sonoras instrumentales'],
    ['indie', 'indie rock canciones'],
    ['latin', 'música latina canciones'],
    ['hiphop', 'hip hop canciones'],
    ['jazz', 'jazz standards'],
    ['metal', 'heavy metal canciones'],
    ['classical', 'música clásica piezas famosas'],
    ['soul', 'soul funk rhythm and blues'],
    ['acoustic', 'música acústica sesiones'],
    ['reggae', 'roots reggae canciones'],
    ['anime', 'anime openings endings']
]);
const { youtubeMetadata, enrichYoutubeTracks } = require('../utils/youtubeMetadata');
const youtubeMusicCache = new Map();
const youtubeMusicPending = new Map();

async function loadYouTubeMusic(query, section, limit, offset = 0) {
    const url = new URL('https://music.youtube.com/search');
    url.searchParams.set('q', query);
    url.hash = section;
    const { stdout } = await probe(process.env.YT_DLP_PATH || 'yt-dlp', [
        '--ignore-config', '--flat-playlist', '--skip-download',
        '--playlist-start', String(offset + 1), '--playlist-end', String(offset + limit + 8),
        '--socket-timeout', '8', '--retries', '0', '--dump-single-json', '--', url.href
    ], { windowsHide: true, timeout: 15_000, maxBuffer: 512 * 1024 });
    const data = JSON.parse(stdout);
    if (!Array.isArray(data.entries)) throw new Error('YouTube Music no devolvió una lista.');
    const tracks = new Map();
    for (const track of data.entries) {
        if (typeof track?.id !== 'string' || !/^[\w-]{11}$/.test(track.id) ||
            typeof track.title !== 'string' || !track.title.trim() || tracks.has(track.id)) continue;
        const { artist, duration } = youtubeMetadata(track);
        if (section === 'videos' && (duration > 900 ||
            /\b(full album|greatest hits|non[ -]?stop mix|continuous mix|hour mix|playlist 20\d{2})\b/i.test(track.title))) continue;
        tracks.set(track.id, { id: track.id, title: track.title.slice(0, 250), artist, duration });
    }
    return [...tracks.values()].slice(0, limit);
}

router.get('/youtube-metadata/:id', session, requireMusic, async (req, res) => {
    const { id } = req.params;
    if (!/^[\w-]{11}$/.test(id)) return res.sendStatus(400);
    const [track] = await enrichYoutubeTracks([{ id, artist: '', duration: null }]);
    res.json({ id, title: track.title || '', artist: track.artist, duration: track.duration });
});

router.get('/youtube-metadata', session, requireMusic, async (req, res, next) => {
    const raw = typeof req.query.ids === 'string' ? req.query.ids : '';
    const ids = [...new Set(raw.split(',').map(id => id.trim()).filter(id => /^[\w-]{11}$/.test(id)))].slice(0, 50);
    if (!ids.length) return res.json({ tracks: [] });
    try {
        const tracks = await enrichYoutubeTracks(ids.map(id => ({ id, artist: '', duration: null })));
        res.json({ tracks: tracks.map(track => ({ id: track.id, title: track.title || '', artist: track.artist, duration: track.duration })) });
    } catch (error) { next(error); }
});

router.get('/youtube-music', session, requireMusic, async (req, res) => {
    const { theme = 'pop', q, section = 'videos', offset: rawOffset = '0' } = req.query;
    if (typeof rawOffset !== 'string' || !/^\d{1,3}$/.test(rawOffset) || Number(rawOffset) > 180 || Number(rawOffset) % 20 !== 0) {
        return res.status(400).json({ error: 'Página de resultados no válida.' });
    }
    const offset = Number(rawOffset);
    if (q !== undefined && (typeof q !== 'string' || q.length > 100 || q.trim().length < 2)) {
        return res.status(400).json({ error: 'Escribe entre 2 y 100 caracteres para buscar.' });
    }
    const query = q?.trim().replace(/\s+/g, ' ') ?? youtubeMusicThemes.get(theme);
    if (!query || !['songs', 'videos'].includes(section)) {
        return res.status(400).json({ error: 'Elige un género o tipo de resultado válido.' });
    }
    setMediaCookie(req, res);
    const key = JSON.stringify([section, query.toLowerCase(), q === undefined, offset]);
    if (!youtubeMusicPending.has(key)) {
        const cached = youtubeMusicCache.get(key);
        if (cached?.expires > Date.now()) {
            return cached.tracks ? res.json(cached.tracks) : res.status(503).json({ error: 'YouTube Music no está disponible en este momento.' });
        }
        if (youtubeMusicPending.size >= 2) {
            return res.status(503).json({ error: 'Hay otras búsquedas en curso. Inténtalo en unos segundos.' });
        }
        const remember = (tracks, ttl) => {
            youtubeMusicCache.delete(key);
            youtubeMusicCache.set(key, { tracks, expires: Date.now() + ttl });
            if (youtubeMusicCache.size > 80) youtubeMusicCache.delete(youtubeMusicCache.keys().next().value);
        };
        const request = loadYouTubeMusic(query, section, q === undefined ? 12 : 20, offset).then(tracks => {
            remember(tracks, 30 * 60_000);
            return tracks;
        }).catch(error => {
            remember(cached?.tracks, 30_000);
            if (cached?.tracks) return cached.tracks;
            throw error;
        }).finally(() => youtubeMusicPending.delete(key));
        youtubeMusicPending.set(key, request);
    }
    try {
        res.json(await youtubeMusicPending.get(key));
    } catch {
        res.status(503).json({ error: 'YouTube Music no está disponible en este momento.' });
    }
});

router.get('/catalog', session, requireMusic, (req, res) => {
    setMediaCookie(req, res);
    controller.getCatalog(req, res);
});
router.get('/catalog/tracks', session, requireMusic, (req, res) => {
    setMediaCookie(req, res);
    controller.getCatalogTracks(req, res);
});
router.get('/musica', session, requireMusic, async (req, res, next) => {
    try { res.json(await controller.getMusicas()); }
    catch (error) { next(error); }
});
router.get('/artwork/:id/search', session, requireMusic, admin, async (req, res, next) => {
    try { await controller.searchArtwork(req, res); }
    catch (error) { next(error); }
});
router.put('/artwork/:id', session, requireMusic, admin, async (req, res, next) => {
    try { await controller.selectArtwork(req, res); }
    catch (error) { next(error); }
});
router.get('/artwork/candidate/:kind/:id', session.mediaSession, requireMusic, admin, async (req, res, next) => {
    try { await controller.previewArtwork(req, res); }
    catch (error) { next(error); }
});
router.get('/artwork/:id', session.mediaSession, requireMusic, controller.sendArtwork);
router.get('/youtube-audio/:id', session.mediaSession, requireMusic, (req, res) => {
    setMediaCookie(req, res);
    return streamYoutubeAudio(req, res);
});
router.get('/youtube-download/:id', session.mediaSession, requireMusic, (req, res, next) => {
    setMediaCookie(req, res);
    return downloadYoutubeAudio(req, res, next);
});
router.get('/track/:id', session.mediaSession, requireMusic, notePlayback, controller.playTrack);
router.get('/download/:id', session.mediaSession, requireMusic, controller.downloadTrack);

const Collections = require('../models/musicCollection');
const { randomUUID } = require('node:crypto');
const { isLocalTrackId, isYoutubeTrackId, isTrackRef, splitTrackRef, normalizePlaylistTracks } = require('../utils/musicTracks');
const validTrack = id => isLocalTrackId(id);
const validPlaylistTrack = isTrackRef;
const validList = id => typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id);

const Listening = require('../models/musicListening');
const { sequelize } = require('../config/mysql');
const YoutubeListening = require('../models/musicYoutubeListening');
const RadioVotes = require('../models/musicRadioVote');
const { recommendMusic, youtubeArtistQueries, parseRadioVotes } = require('../utils/musicRecommendations');
const { parseLrc, lookupLrclib } = require('../utils/musicLyrics');
const lyricsCache = new Map();

router.post('/history/:id', session, requireMusic, async (req, res, next) => {
    const { id } = req.params;
    if (!validTrack(id)) return res.sendStatus(400);
    try {
        if (!await controller.hasLocalTrack(id)) return res.sendStatus(404);
        const where = { accountId: req.user.id, trackId: id };
        const lastPlayed = new Date();
        const [, created] = await Listening.findOrCreate({ where, defaults: { plays: 1, lastPlayed } });
        if (!created) await Listening.update({
            plays: sequelize.literal('plays + 1'), lastPlayed
        }, { where });
        res.sendStatus(204);
    } catch (error) { next(error); }
});

router.post('/youtube-history/:id', session, requireMusic, async (req, res, next) => {
    const { id } = req.params;
    const artist = typeof req.body?.artist === 'string' ? req.body.artist.trim().slice(0, 200) : '';
    if (!/^[\w-]{11}$/.test(id) || !artist) return res.sendStatus(400);
    try {
        const where = { accountId: req.user.id, videoId: id };
        const lastPlayed = new Date();
        const [, created] = await YoutubeListening.findOrCreate({ where, defaults: { artist, plays: 1, lastPlayed } });
        if (!created) await YoutubeListening.update({ artist, plays: sequelize.literal('plays + 1'), lastPlayed }, { where });
        res.sendStatus(204);
    } catch (error) { next(error); }
});

router.get('/history', session, requireMusic, async (req, res, next) => {
    try {
        const accountId = req.user.id;
        const [local, youtube] = await Promise.all([
            Listening.findAll({ where: { accountId }, order: [['lastPlayed', 'DESC']], limit: 60, raw: true }),
            YoutubeListening.findAll({ where: { accountId }, order: [['lastPlayed', 'DESC']], limit: 40, raw: true })
        ]);
        res.json({
            local: local.map(row => ({ id: row.trackId, plays: row.plays, lastPlayed: row.lastPlayed })),
            youtube: youtube.map(row => ({ id: row.videoId, artist: row.artist, plays: row.plays, lastPlayed: row.lastPlayed }))
        });
    } catch (error) { next(error); }
});

router.get('/recommendations', session, requireMusic, async (req, res, next) => {
    try {
        const accountId = req.user.id;
        const [tracks, history, collection, youtubeHistory, radioRows] = await Promise.all([
            controller.localRecommendationTracks(),
            Listening.findAll({ where: { accountId }, order: [['lastPlayed', 'DESC']], limit: 500, raw: true }),
            Collections.findAll({ where: { accountId }, raw: true }),
            YoutubeListening.findAll({ where: { accountId }, order: [['lastPlayed', 'DESC']], limit: 500, raw: true }),
            RadioVotes.findAll({ where: { accountId }, raw: true })
        ]);
        const favorites = collection.filter(row => row.kind === 'favorite' && validTrack(row.id)).map(row => row.id);
        const playlists = collection.filter(row => row.kind === 'playlist').flatMap(row => {
            try {
                const ids = typeof row.tracks === 'string' ? JSON.parse(row.tracks) : row.tracks;
                return Array.isArray(ids) ? [ids] : [];
            } catch { return []; }
        });
        const radio = parseRadioVotes(radioRows);
        const excluded = typeof req.query.exclude === 'string'
            ? req.query.exclude.split(',').map(id => id.trim()).filter(validTrack).slice(0, 100) : [];
        res.json({
            tracks: recommendMusic(tracks, history, favorites, playlists, 24, Date.now(), radio, excluded),
            youtubeQueries: youtubeArtistQueries(tracks, history, favorites, youtubeHistory, 6, Date.now(), radio),
            heardYoutubeIds: youtubeHistory.map(row => row.videoId)
        });
    } catch (error) { next(error); }
});
router.get('/radio-votes', session, requireMusic, async (req, res, next) => {
    try {
        const rows = await RadioVotes.findAll({ where: { accountId: req.user.id }, raw: true });
        res.json({ votes: Object.fromEntries(rows.map(row => [row.key, row.score])) });
    } catch (error) { next(error); }
});
router.put('/radio-votes', session, requireMusic, async (req, res, next) => {
    const { key, score } = req.body || {};
    const validKey = typeof key === 'string' && key.length <= 220 &&
        (/^artist:.{1,200}$/.test(key) || /^local:[a-f0-9]{64}$/.test(key) || /^youtube:[\w-]{11}$/.test(key));
    if (!validKey || !Number.isInteger(score) || Math.abs(score) > 50) return res.sendStatus(400);
    try {
        const where = { accountId: req.user.id, key };
        if (score === 0) await RadioVotes.destroy({ where });
        else await RadioVotes.upsert({ ...where, score });
        res.sendStatus(204);
    } catch (error) { next(error); }
});
router.get('/collection', session, requireMusic, async (req, res, next) => {
    try {
        const rows = await Collections.findAll({ where: { accountId: req.user.id } });
        res.json({
            favorites: rows.filter(row => row.kind === 'favorite').map(row =>
                row.origin === 'youtube' || isYoutubeTrackId(row.id) ? 'youtube:' + row.id : row.id),
            playlists: rows.filter(row => row.kind === 'playlist').map(row => ({
                id: row.id, name: row.name, tracks: normalizePlaylistTracks(row.tracks)
            }))
        });
    } catch (error) { next(error); }
});

router.put('/favorites/:id', session, requireMusic, async (req, res, next) => {
    const { id } = req.params;
    const ref = splitTrackRef(id);
    if (!ref || typeof req.body?.favorite !== 'boolean') return res.sendStatus(400);
    try {
        const row = { accountId: req.user.id, id: ref.id, kind: 'favorite', origin: ref.origin };
        if (req.body.favorite) await Collections.upsert(row);
        else await Collections.destroy({ where: row });
        res.sendStatus(204);
    } catch (error) { next(error); }
});

router.put('/playlists/:id', session, requireMusic, async (req, res, next) => {
    const { id } = req.params;
    const { name, tracks } = req.body || {};
    if ((id !== 'new' && !validList(id)) || typeof name !== 'string' || !name.trim() || name.length > 100 ||
        !Array.isArray(tracks) || tracks.length > 1000 || !tracks.every(validPlaylistTrack)) return res.sendStatus(400);
    const normalized = normalizePlaylistTracks(tracks);
    try {
        const accountId = req.user.id;
        const playlist = { id: id === 'new' ? randomUUID() : id, name: name.trim(), tracks: normalized };
        if (id === 'new') await Collections.create({ ...playlist, accountId, kind: 'playlist' });
        else {
            const list = await Collections.findOne({ where: { accountId, id, kind: 'playlist' } });
            if (!list) return res.sendStatus(404);
            await list.update({ name: playlist.name, tracks: normalized });
        }
        res.json(playlist);
    } catch (error) { next(error); }
});

async function cachedLyrics(key, loader) {
    const existing = lyricsCache.get(key);
    if (existing?.expires > Date.now()) return existing.result;
    const result = await loader().catch(() => undefined);
    if (lyricsCache.size > 300) lyricsCache.delete(lyricsCache.keys().next().value);
    lyricsCache.set(key, { result, expires: Date.now() + (result ? 6 * 60 * 60_000 : 60 * 60_000) });
    return result;
}

router.get('/lyrics/:id', session, requireMusic, async (req, res, next) => {
    const { id } = req.params;
    try {
        if (validTrack(id)) {
            const info = await controller.lyricsInfo(id);
            if (!info) return res.sendStatus(404);
            if (info.text) return res.json({ source: 'local', ...parseLrc(info.text) });
            const result = await cachedLyrics('local:' + id, () => lookupLrclib(info));
            if (!result) return res.status(404).json({ error: 'No se encontraron letras para esta pista.' });
            return res.json(result);
        }
        if (!isYoutubeTrackId(id)) return res.sendStatus(400);
        const title = typeof req.query.title === 'string' ? req.query.title.trim().slice(0, 200) : '';
        const artist = typeof req.query.artist === 'string' ? req.query.artist.trim().slice(0, 200) : '';
        if (!title || !artist) return res.status(400).json({ error: 'Falta el título o el artista.' });
        const result = await cachedLyrics('youtube:' + id + ':' + title.toLowerCase() + ':' + artist.toLowerCase(),
            () => lookupLrclib({ title, artist }));
        if (!result) return res.status(404).json({ error: 'No se encontraron letras para esta pista.' });
        res.json(result);
    } catch (error) { next(error); }
});

router.delete('/playlists/:id', session, requireMusic, async (req, res, next) => {
    const { id } = req.params;
    if (!validList(id)) return res.sendStatus(400);
    try {
        const deleted = await Collections.destroy({ where: { accountId: req.user.id, id, kind: 'playlist' } });
        if (!deleted) return res.sendStatus(404);
        res.sendStatus(204);
    } catch (error) { next(error); }
});

module.exports = router;
