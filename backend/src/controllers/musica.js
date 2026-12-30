const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const disk = require('../utils/metadataCache');
const onlineArt = require('../utils/musicArtwork');

const root = path.resolve(process.env.MUSIC_FOLDER || './musica');
const scanner = require('../utils/scannerStatus').createScannerStatus(root, 'Música');
const run = promisify(execFile);
const collator = new Intl.Collator('es', { numeric: true, sensitivity: 'base' });
const containers = new Map([
    ['.mp3', 'audio/mpeg'], ['.wav', 'audio/wav'], ['.m4a', 'audio/mp4'],
    ['.flac', 'audio/flac'], ['.ogg', 'audio/ogg'], ['.opus', 'audio/ogg'],
    ['.aac', 'audio/aac'], ['.aiff', 'audio/aiff'], ['.aif', 'audio/aiff'], ['.wma', 'audio/x-ms-wma']
]);
const artTypes = new Map([['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'], ['.png', 'image/png'], ['.webp', 'image/webp']]);
const rescanInterval = 60_000;
let catalog;
let refreshing;
let nextScan = 0;
let scanFailed = false;
let activeConversions = 0;
let artworkQueue = Promise.resolve();
let lookingUpArtwork;
const onlineChoices = new Map();
const trackArtworkKey = id => 'track:' + id;
const retryArtworkAfter = new Map();
const artworkState = { total: 0, done: 0, failed: 0 };
const artworkWorkers = 3;

const { indexStore } = require('../utils/catalogIndex');
const index = indexStore('music', root);
const artworkIndex = indexStore('music-artwork', root);
const restoreArtwork = artworkIndex.read().then(saved => {
    for (const [id, choice] of saved?.choices || []) {
        if (onlineArt.validChoice(choice?.kind, choice?.id)) onlineChoices.set(id, choice);
    }
    for (const [id, at] of Object.entries(saved?.retryAfter || {})) {
        if (Number.isFinite(at)) retryArtworkAfter.set(id, at);
    }
});
let artworkWrites = Promise.resolve();

function persistArtwork() {
    const retryAfter = Object.fromEntries([...retryArtworkAfter].filter(([, at]) => at > Date.now()));
    const payload = { choices: [...onlineChoices], retryAfter };
    artworkWrites = artworkWrites.then(() => artworkIndex.write(payload));
    return artworkWrites;
}

function rememberArtwork(id, choice) {
    onlineChoices.set(id, choice);
    retryArtworkAfter.delete(id);
    return persistArtwork();
}

function artworkQuery(album) {
    const track = album.trackRows.length === 1 ? album.trackRows[0].track : undefined;
    const title = album.title;
    const artist = album.artist;
    if (artist && artist !== 'Artista desconocido' && title !== 'Sin álbum') return { title, artist, track: false };
    if (track && track.artist && track.artist !== 'Artista desconocido') return { title: track.title, artist: track.artist, track: true };
}

function enrichArtwork() {
    if (lookingUpArtwork || !catalog) return;
    const missing = [...catalog.albums.values()].filter(album => !album.artwork && !album.embedded &&
        !onlineChoices.has(album.id) && !(retryArtworkAfter.get(album.id) > Date.now()) && artworkQuery(album));
    if (!missing.length) return;
    artworkState.total = missing.length;
    artworkState.done = 0;
    artworkState.failed = 0;
    let cursor = 0;
    const worker = async () => {
        for (;;) {
            const index = cursor++;
            const album = missing[index];
            if (!album) return;
            if (onlineChoices.has(album.id)) { artworkState.done++; continue; }
            const query = artworkQuery(album);
            if (!query) { artworkState.done++; continue; }
            retryArtworkAfter.set(album.id, Date.now() + 24 * 60 * 60_000);
            try {
                let matches = (await onlineArt.search(query.artist, query.title, query.track)).filter(item => item.match);
                if (!matches.length && !query.track && album.trackRows.length === 1) {
                    const track = album.trackRows[0].track;
                    matches = (await onlineArt.search(track.artist, track.title, true)).filter(item => item.match);
                }
                if (matches.length === 1) {
                    const { id, kind } = matches[0];
                    if (await onlineArt.cover(kind, id) && !onlineChoices.has(album.id)) {
                        await rememberArtwork(album.id, { id, kind });
                    }
                }
            } catch {
                retryArtworkAfter.set(album.id, Date.now() + 60 * 60_000);
                artworkState.failed++;
            } finally {
                artworkState.done++;
            }
        }
    };
    const count = Math.min(artworkWorkers, missing.length);
    lookingUpArtwork = Promise.all(Array.from({ length: count }, worker))
        .then(() => persistArtwork())
        .catch(() => {})
        .finally(() => { lookingUpArtwork = undefined; });
}
const restoreIndex = index.read().then(saved => {
    if (!saved?.catalog) return;
    catalog = {
        ...saved.catalog,
        albums: new Map(saved.catalog.albums),
        tracks: new Map(saved.catalog.tracks)
    };
    scanner.seed(catalog.tracks.keys(), saved.savedAt);
});
const hash = value => createHash('sha256').update(value).digest('hex');
const text = value => typeof value === 'string' ? value.trim().slice(0, 512) : '';
const discFolder = /^(?:cd|dis[ck]o?|vol(?:ume|umen)?)\s*[-_.]?\s*(\d+)$/i;

function isWithin(parent, filename) {
    const relative = path.relative(parent, filename);
    return relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

async function localFile(filename) {
    try {
        const [base, real] = await Promise.all([fs.realpath(root), fs.realpath(filename)]);
        if (!isWithin(base, real)) return;
        const stat = await fs.stat(real);
        if (stat.isFile()) return { filename: real, stat };
    } catch (error) {
        if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
    }
}

async function inventory(directory, files, art, onTrack) {
    let entries;
    try { entries = await fs.readdir(directory, { withFileTypes: true }); }
    catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return; throw error; }

    for (const entry of entries) {
        if (entry.name.startsWith('.')) continue;
        const filename = path.join(directory, entry.name);
        if (entry.isDirectory()) {
            await inventory(filename, files, art, onTrack);
        } else if (entry.isFile()) {
            const { ext, name } = path.parse(entry.name);
            if (containers.has(ext.toLowerCase())) {
                files.push(filename);
                onTrack?.();
            }
            if (artTypes.has(ext.toLowerCase()) && /^(cover|folder|front|portada)$/i.test(name)) {
                const previous = art.get(directory);
                if (!previous || entry.name.toLowerCase().startsWith('cover.')) art.set(directory, filename);
            }
        }
    }
}

async function readTrack(filename, previous) {
    const local = await localFile(filename);
    if (!local) return;
    const relative = path.relative(root, filename);
    const id = hash(relative);
    const version = local.stat.size + ':' + local.stat.mtimeMs;
    if (previous?.get(id)?.version === version) return previous.get(id);

    const name = path.basename(filename);
    const extension = path.extname(name).toLowerCase();
    const parts = path.dirname(relative).split(path.sep).filter(part => part !== '.');
    const discMatch = parts.at(-1)?.match(discFolder);
    const albumParts = discMatch ? parts.slice(0, -1) : parts;
    let probe;
    try {
        const { stdout } = await run(process.env.FFPROBE_PATH || 'ffprobe', [
            '-v', 'error', '-protocol_whitelist', 'file', '-of', 'json',
            '-show_entries', 'format=duration:format_tags:stream=index,codec_type,codec_name:stream_disposition=attached_pic',
            local.filename
        ], { windowsHide: true, timeout: 4000, maxBuffer: 512 * 1024 });
        probe = JSON.parse(stdout);
    } catch {
        // Files without readable tags still receive names from their folders and filenames.
    }

    const audio = probe?.streams?.find(stream => stream.codec_type === 'audio');
    if (probe && !audio) return;
    const tags = Object.fromEntries(Object.entries(probe?.format?.tags || {}).map(([key, value]) => [
        key.toLowerCase().replace(/[ _-]/g, ''), value
    ]));
    const album = text(tags.album) || albumParts.at(-1) || 'Sin álbum';
    const directoryArtist = albumParts.at(-2);
    const artist = text(tags.artist) || text(tags.albumartist) || directoryArtist || 'Artista desconocido';
    const albumArtist = text(tags.albumartist) || directoryArtist || artist;
    const duration = Number(probe?.format?.duration);
    const yearValue = Number(String(tags.date || tags.year || tags.originaldate || '').slice(0, 4));
    const track = {
        id, filename: name, folders: parts, title: text(tags.title) || path.parse(name).name, artist,
        album, year: Number.isFinite(yearValue) && yearValue >= 1800 && yearValue <= 2200 ? yearValue : undefined,
        disc: parseInt(tags.disc, 10) || Number(discMatch?.[1]) || 1,
        number: parseInt(tags.track, 10) || Number(path.parse(name).name.match(/^(\d{1,3})[ ._-]/)?.[1]) || null,
        duration: Number.isFinite(duration) && duration > 0 ? duration : null,
        mime: containers.get(extension), codec: audio?.codec_name || null
    };

    return {
        filename, name, version, album, albumArtist,
        albumDirectory: path.join(root, ...albumParts), directory: path.dirname(filename),
        embedded: probe?.streams?.find(stream => stream.disposition?.attached_pic)?.index,
        track
    };
}

async function movedTrackIds(source, target, directory) {
    const files = directory ? [] : [source];
    if (directory) await inventory(source, files, new Map());
    const ids = new Map();
    const library = await fs.realpath(root);
    for (const file of files) {
        const moved = directory ? path.join(target, path.relative(source, file)) : target;
        ids.set(hash(path.relative(library, file)), hash(path.relative(library, moved)));
    }
    return ids;
}

async function scan() {
    const files = [];
    const art = new Map();
    scanner.setProgress('discovering');
    await inventory(root, files, art, () => scanner.advance());
    scanner.setProgress('reading', 0, files.length);
    const tracks = new Map();
    const albums = new Map();

    for (let start = 0; start < files.length; start += 2) {
        const batch = await Promise.all(files.slice(start, start + 2).map(file => readTrack(file, catalog?.tracks)));
        for (const row of batch) {
            if (!row) continue;
            tracks.set(row.track.id, row);
            const id = hash(JSON.stringify([path.relative(root, row.albumDirectory), row.album, row.albumArtist]));
            row.track.albumId = id;
            let album = albums.get(id);
            if (!album) {
                album = { id, title: row.album, artist: row.albumArtist, trackRows: [] };
                albums.set(id, album);
            }
            album.trackRows.push(row);
        }
        scanner.setProgress('reading', Math.min(start + 2, files.length), files.length);
    }

    const ordered = [...albums.values()].sort((a, b) => collator.compare(a.artist, b.artist) || collator.compare(a.title, b.title));
    const summaries = ordered.map(album => {
        album.trackRows.sort((a, b) => a.track.disc - b.track.disc ||
            (a.track.number ?? Infinity) - (b.track.number ?? Infinity) || collator.compare(a.name, b.name));
        const first = album.trackRows[0];
        album.artwork = art.get(first.albumDirectory) || album.trackRows.map(row => art.get(row.directory)).find(Boolean);
        album.embedded = album.trackRows.find(row => row.embedded !== undefined);
        return {
            id: album.id, title: album.title, artist: album.artist,
            hasArtwork: !!(album.artwork || album.embedded),
            tracks: album.trackRows.map(row => ({
                ...row.track, albumId: album.id, artworkId: row.embedded === undefined ? undefined : row.track.id
            }))
        };
    });
    return { albums, tracks, summaries };
}

function refresh(force = false) {
    if (!refreshing && (force || Date.now() >= nextScan)) {
        refreshing = restoreIndex.then(() => scanner.checkDirectory()).then(available => {
            if (!available) { scanner.fail(); return null; }
            return scan();
        }).then(async result => {
            if (!result) {
                catalog ??= { albums: new Map(), tracks: new Map(), summaries: [] };
                return;
            }
            scanner.complete(result.tracks.keys());
            catalog = result;
            await index.write({
                catalog: { ...result, albums: [...result.albums], tracks: [...result.tracks] },
                savedAt: Date.now()
            });
            scanFailed = false;
        }).catch(error => {
            scanFailed = true;
            scanner.fail();
            console.error('No se pudo escanear la biblioteca de música:', error.code || error.name);
        }).finally(() => {
            nextScan = Date.now() + (scanFailed ? 5000 : rescanInterval);
            refreshing = undefined;
        });
    }
    return refreshing;
}

async function hasLocalTrack(id) {
    await restoreIndex;
    if (!catalog) await refresh();
    return Boolean(catalog?.tracks.has(id));
}
async function localRecommendationTracks() {
    await restoreIndex;
    if (!catalog) await refresh();
    return [...(catalog?.tracks.values() || [])].map(row => ({
        id: row.track.id, artist: row.track.artist, album: row.album,
        albumId: row.track.albumId, year: row.track.year
    }));
}
function artworkProgress() {
    return {
        active: Boolean(lookingUpArtwork), total: artworkState.total,
        done: artworkState.done, failed: artworkState.failed
    };
}
async function getCatalog(req, res) {
    await Promise.all([restoreIndex, restoreArtwork]);
    refresh();
    if (!catalog && scanFailed && !refreshing) return res.status(503).json({ error: 'No se pudo leer la carpeta de música.' });
    enrichArtwork();
    const summary = req.query?.summary === '1';
    const albums = (catalog?.summaries || []).map(album => {
        const { tracks, ...rest } = album;
        const enrichedTracks = tracks.map(track => {
            const trackChoice = onlineChoices.get(trackArtworkKey(track.id));
            return trackChoice ? { ...track, artworkId: track.id, artworkVersion: trackChoice.id } : track;
        });
        return {
            ...rest, trackCount: tracks.length,
            ...(summary ? {} : { tracks: enrichedTracks }),
            hasLocalArtwork: album.hasArtwork, hasArtwork: album.hasArtwork || onlineChoices.has(album.id),
            artworkVersion: onlineChoices.get(album.id)?.id
        };
    });
    res.json({
        albums, scanning: !catalog, artworkPending: Boolean(lookingUpArtwork),
        artworkProgress: artworkProgress()
    });
}
async function getCatalogTracks(req, res) {
    await Promise.all([restoreIndex, restoreArtwork]);
    refresh();
    if (!catalog && scanFailed && !refreshing) return res.status(503).json({ error: 'No se pudo leer la carpeta de música.' });
    enrichArtwork();
    const rawOffset = Number(req.query?.offset ?? 0);
    const rawLimit = Number(req.query?.limit ?? 300);
    const offset = Number.isInteger(rawOffset) && rawOffset >= 0 ? rawOffset : 0;
    const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(500, rawLimit) : 300;
    const rows = [];
    let total = 0;
    for (const album of catalog?.summaries || []) {
        const hasArtwork = album.hasArtwork || onlineChoices.has(album.id);
        const artworkVersion = onlineChoices.get(album.id)?.id;
        for (const track of album.tracks) {
            if (total >= offset && rows.length < limit) {
                const trackChoice = onlineChoices.get(trackArtworkKey(track.id));
                rows.push({
                    ...track, albumId: album.id,
                    artworkId: trackChoice ? track.id : track.artworkId ?? (hasArtwork ? album.id : undefined),
                    artworkVersion: trackChoice?.id ?? artworkVersion
                });
            }
            total++;
        }
    }
    res.json({ tracks: rows, total, offset, limit, hasMore: offset + rows.length < total, artworkProgress: artworkProgress() });
}
async function lyricsInfo(id) {
    await restoreIndex;
    const row = catalog?.tracks.get(id);
    if (!row) return;
    let text;
    const base = path.join(path.dirname(row.filename), path.parse(row.filename).name + '.lrc');
    try { text = await fs.readFile(base, 'utf8'); }
    catch (error) {
        if (error.code !== 'ENOENT') throw error;
        try {
            const directory = path.dirname(row.filename);
            const wanted = (path.parse(row.filename).name + '.lrc').toLowerCase();
            const match = (await fs.readdir(directory)).find(name => name.toLowerCase() === wanted);
            if (match) text = await fs.readFile(path.join(directory, match), 'utf8');
        } catch { /* No local lyrics file. */ }
    }
    if (typeof text === 'string' && text.length > 256 * 1024) text = undefined;
    return {
        text, title: row.track.title, artist: row.track.artist,
        album: row.track.album, duration: row.track.duration
    };
}

async function searchArtwork(req, res) {
    await restoreIndex;
    const album = catalog?.albums.get(req.params.id);
    const trackRow = catalog?.tracks.get(req.params.id);
    if (!album && !trackRow) return res.sendStatus(404);
    const { artist, title, track } = req.query;
    if (typeof artist !== 'string' || typeof title !== 'string' || !artist.trim() || !title.trim() ||
        artist.length > 200 || title.length > 200 || !['0', '1'].includes(track)) return res.sendStatus(400);
    res.json(await onlineArt.search(artist.trim(), title.trim(), track === '1'));
}

async function selectArtwork(req, res) {
    await Promise.all([restoreIndex, restoreArtwork]);
    const album = catalog?.albums.get(req.params.id);
    const trackRow = catalog?.tracks.get(req.params.id);
    if (!album && !trackRow) return res.sendStatus(404);
    const { kind, id } = req.body || {};
    if (!onlineArt.validChoice(kind, id)) return res.sendStatus(400);
    if (!(await onlineArt.cover(kind, id))) return res.status(422).json({ message: 'Esa edición no tiene portada disponible.' });
    await rememberArtwork(trackRow ? trackArtworkKey(trackRow.track.id) : album.id, { kind, id, manual: true });
    res.json({ hasArtwork: true, artworkVersion: id });
}

async function previewArtwork(req, res) {
    const bytes = await onlineArt.cover(req.params.kind, req.params.id);
    if (!res.destroyed) return bytes ? res.type(onlineArt.imageType(bytes)).send(bytes) : res.sendStatus(404);
}

async function getMusicas() {
    await refresh();
    if (!catalog && scanFailed) throw new Error('Biblioteca de música no disponible');
    return [...(catalog?.tracks.values() || [])].map(row => row.name);
}

async function findYouTubeTrack(videoId) {
    for (const row of catalog?.tracks.values() || []) {
        if ((row.name === 'YouTube-' + videoId + '.mp3' || row.name.endsWith(' [' + videoId + '].mp3')) &&
            await localFile(row.filename)) return row.track.id;
    }
}

async function sendArtwork(req, res, next) {
    try {
        const album = catalog?.albums.get(req.params.id);
        const trackRow = catalog?.tracks.get(req.params.id);
        await restoreArtwork;
        const choice = (trackRow && onlineChoices.get(trackArtworkKey(trackRow.track.id))) || (album && onlineChoices.get(album.id));
        if (choice?.manual) {
            const bytes = await onlineArt.cover(choice.kind, choice.id).catch(() => undefined);
            if (res.destroyed) return;
            if (bytes) return res.type(onlineArt.imageType(bytes)).send(bytes);
        }
        if (album?.artwork) {
            const art = await localFile(album.artwork);
            if (art && art.stat.size <= 10 * 1024 * 1024) {
                return res.type(artTypes.get(path.extname(album.artwork).toLowerCase()))
                    .sendFile(art.filename, { cacheControl: false }, error => { if (error && !res.destroyed) next(error); });
            }
        }

        const row = album?.embedded || trackRow;
        if (row?.embedded === undefined) {
            const bytes = choice && !choice.manual && await onlineArt.cover(choice.kind, choice.id);
            if (!res.destroyed) return bytes ? res.type(onlineArt.imageType(bytes)).send(bytes) : res.sendStatus(404);
            return;
        }
        const key = JSON.stringify(['music-artwork', row.filename, row.version, row.embedded]);
        const bytes = await disk.load('jpg', key, Infinity, () => {
            const task = artworkQueue.then(async () => {
                const file = await localFile(row.filename);
                if (!file) return;
                const { stdout } = await run(process.env.FFMPEG_PATH || 'ffmpeg', [
                    '-v', 'error', '-nostdin', '-protocol_whitelist', 'file', '-i', file.filename,
                    '-map', '0:' + row.embedded, '-frames:v', '1', '-vf', "scale='min(512,iw)':-2",
                    '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1'
                ], { windowsHide: true, encoding: 'buffer', timeout: 6000, maxBuffer: disk.maxBytes });
                return stdout;
            }).catch(() => undefined);
            artworkQueue = task;
            return task;
        });
        if (!res.destroyed) return bytes?.length ? res.type('image/jpeg').send(bytes) : res.sendStatus(404);
    } catch (error) { next(error); }
}

async function downloadTrack(req, res, next) {
    try {
        const row = catalog?.tracks.get(req.params.id);
        const file = row && await localFile(row.filename);
        if (!file) return res.sendStatus(404);
        res.download(file.filename, row.name, { cacheControl: false }, error => {
            if (error && !res.destroyed) next(error);
        });
    } catch (error) { next(error); }
}

async function playTrack(req, res, next) {
    try {
        const row = catalog?.tracks.get(req.params.id);
        const file = row && await localFile(row.filename);
        if (!file) return res.sendStatus(404);
        if (req.query.convert !== '1') {
            return res.type(row.track.mime).sendFile(file.filename, { cacheControl: false }, error => {
                if (error && !res.destroyed) next(error);
            });
        }
        if (activeConversions >= 2) return res.status(503).json({ error: 'El servidor está convirtiendo otras pistas.' });
        const child = spawn(process.env.FFMPEG_PATH || 'ffmpeg', [
            '-v', 'error', '-nostdin', '-protocol_whitelist', 'file', '-i', file.filename, '-map', '0:a:0',
            '-vn', '-c:a', 'libmp3lame', '-threads', '1', '-ac', '2', '-b:a', '192k', '-f', 'mp3', 'pipe:1'
        ], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
        activeConversions++;
        let failed = false;
        const cancel = () => child.kill();
        const startup = setTimeout(cancel, 10_000).unref();
        res.once('close', cancel);
        if (res.destroyed) cancel();
        child.stdout.once('data', () => clearTimeout(startup));
        res.type('audio/mpeg');
        child.stdout.pipe(res, { end: false });

        child.once('error', () => { failed = true; });
        child.once('close', code => {
            activeConversions--;
            clearTimeout(startup);
            res.off('close', cancel);
            if (res.destroyed) return;
            if (failed || code !== 0) {
                if (res.headersSent) return res.destroy();
                res.removeHeader('Content-Type');
                return res.status(422).json({ error: 'No se pudo convertir esta pista.' });
            }
            res.end();
        });
    } catch (error) { next(error); }
}

function refreshAfterImport() {
    if (refreshing) void refreshing.then(() => refresh(true));
    else void refresh(true);
}

module.exports = { refreshAfterImport, movedTrackIds, findYouTubeTrack, trackIdFor: (folder, name) => hash(path.join(folder, name)), conversionCount: () => activeConversions, isAudioFilename: filename => containers.has(path.extname(filename).toLowerCase()), getMusicas, getCatalog, getCatalogTracks, lyricsInfo, localRecommendationTracks, hasLocalTrack, searchArtwork, selectArtwork, previewArtwork, sendArtwork, playTrack, downloadTrack, refresh, scanStatus: () => scanner.read(!!refreshing) };
