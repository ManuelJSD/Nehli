const fs = require('node:fs/promises');
const path = require('node:path');
const https = require('node:https');

const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { getVideos, onCatalogRefresh } = require('./video');
const disk = require('../utils/metadataCache');
const overrides = require('../utils/metadataOverrides');
const mal = require('../utils/mal');
const runFile = promisify(execFile);
const frameCache = new Map();
const frameQueue = [];
const frameLimit = 2;
let activeFrames = 0;

const library = path.resolve(process.env.VIDEO_FOLDER || './videos');
const cache = new Map();
const imageExtensions = ['.jpg', '.jpeg', '.png', '.webp', '.gif'];
const coverNames = ['poster', 'cover', 'portada', 'folder'];


function safeSegment(value) {
    return typeof value === 'string' && value.length > 0 && value !== '.' &&
        value !== '..' && !/[\\/\0]/.test(value) && path.basename(value) === value;
}

function isWithin(root, target) {
    const relative = path.relative(root, target);
    return relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

async function localFile(root, file) {
    try {
        const real = await fs.realpath(file);
        return isWithin(root, real) && (await fs.stat(real)).isFile() ? real : undefined;
    } catch {
        return undefined;
    }
}

function stringValue(value) {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

async function readLocal(category, title) {
    let root;
    let entries;
    let categoryPath;
    try {
        root = await fs.realpath(library);
        const candidate = path.join(root, category);
        if (!(await fs.lstat(candidate)).isDirectory()) return {};
        categoryPath = await fs.realpath(candidate);
        if (!isWithin(root, categoryPath)) return {};
        entries = await fs.readdir(categoryPath, { withFileTypes: true });
    } catch {
        return {};
    }

    const folder = entries.find(entry => entry.name === title && entry.isDirectory());
    const directory = folder ? path.join(categoryPath, title) : categoryPath;
    const metadataFile = await localFile(root, path.join(directory, folder ? 'metadata.json' : title + '.metadata.json'));
    let fields = {};
    if (metadataFile) {
        try {
            if ((await fs.stat(metadataFile)).size <= 64 * 1024) {
                const json = JSON.parse(await fs.readFile(metadataFile, 'utf8'));
                fields = Object.fromEntries(Object.entries({
                    title: stringValue(json.title),
                    synopsis: stringValue(json.synopsis),
                    year: /^\d{4}$/.test(String(json.year)) ? Number(json.year) : undefined,
                    genres: Array.isArray(json.genres) ? json.genres.filter(value => typeof value === 'string') : undefined,
                    cover: safeSegment(json.cover) ? json.cover : undefined
                }).filter(([, value]) => value !== undefined));
            }
        } catch {
            // Una ficha local inválida no impide consultar otras fuentes.
        }
    }

    const images = (folder ? await fs.readdir(directory, { withFileTypes: true }).catch(() => []) : entries)
        .filter(entry => entry.isFile() && imageExtensions.includes(path.extname(entry.name).toLowerCase()))
        .map(entry => entry.name);
    const preferred = folder ? [...coverNames, title.toLowerCase()]
        : [title.toLowerCase(), title.toLowerCase() + '.poster', title.toLowerCase() + '.cover'];
    const inferred = preferred.map(name => images.find(image => path.parse(image).name.toLowerCase() === name)).find(Boolean);
    const cover = await localFile(root, path.join(directory,
        images.includes(fields.cover) ? fields.cover : inferred || (folder && images.length === 1 ? images[0] : '')));
    delete fields.cover;
    return { fields, cover };
}

function normalize(title) {
    return title.normalize('NFKD').replace(/\p{Mark}/gu, '').toLowerCase()
        .replace(/[^\p{Letter}\p{Number}]+/gu, ' ')
        .replace(/\b(\d+)(?:st|nd|rd|th) season\b/g, 'season $1')
        .replace(/\b(?:temporada\s+|[st]0*)([1-9]\d*)$/g, 'season $1').trim();
}

function titleIdentity(rawTitle) {
    const withoutTags = rawTitle.replace(/\[[^\]]*\]|\{[^}]*\}/g, ' ').replace(/\s+HDO\s*$/i, '');
    const year = Number(withoutTags.match(/\((19\d{2}|20\d{2})\)|^((?:19|20)\d{2})\s*-\s*|[._]((?:19|20)\d{2})(?=[._](?:720p|1080p|2160p|4k))/i)?.slice(1).find(Boolean)) || undefined;
    const title = withoutTags
        .replace(/\((?:19|20)\d{2}\)|^(?:19|20)\d{2}\s*-\s*|[._](?:19|20)\d{2}(?=[._](?:720p|1080p|2160p|4k))/gi, ' ')
        .replace(/(?:[\s._-]+)(?:720p|1080p|2160p|4k|web[- .]?dl|bluray|bdrip|x26[45]|bd)\b.*$/i, '')
        .replace(/_/g, ' ').replace(/(?<=\w)\.(?=\w)/g, ' ')
        .replace(/\s+/g, ' ').replace(/[-_.]+$/g, '').trim();
    return { title, year, key: normalize(title) };
}

function findMatch(candidates, identity) {
    const matches = candidates.filter(candidate =>
        (!identity.year || identity.year === candidate.year) &&
        candidate.titles.some(title => typeof title === 'string' && normalize(title) === identity.key));
    if (!matches.length) return undefined;
    // Un título homónimo sin año no identifica por sí solo la obra.
    const years = new Set(matches.map(match => match.year).filter(Boolean));
    return years.size > 1 ? undefined : matches[0];
}

function stripMarkup(value) {
    return typeof value === 'string' ? value.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, '').trim() : undefined;
}

function request(url, options = {}) {
    return new Promise(resolve => {
        const req = https.request(url, {
            method: options.method,
            headers: { 'User-Agent': 'Nehli/1.0 (+https://github.com/ManuelJSD/Nehli-Front)', ...options.headers }
        }, response => {
            if (response.statusCode !== 200) {
                clearTimeout(deadline);
                response.resume();
                resolve(undefined);
                return;
            }
            let body = '';
            response.setEncoding('utf8');
            response.on('data', chunk => {
                body += chunk;
                if (body.length > 2 * 1024 * 1024) req.destroy();
            });
            response.on('end', () => {
                clearTimeout(deadline);
                try { resolve(JSON.parse(body)); } catch { resolve(undefined); }
            });
            response.on('error', () => resolve(undefined));
        });
        const deadline = setTimeout(() => req.destroy(new Error('Tiempo de espera agotado')), 4500);
        req.on('error', () => resolve(undefined));
        req.on('close', () => {
            clearTimeout(deadline);
            resolve(undefined);
        });
        req.end(options.body);
    });
}


async function searchSeries(title) {
    const response = await request('https://api.tvmaze.com/search/shows?q=' + encodeURIComponent(title));
    return (Array.isArray(response) ? response : []).map(({ show }) => ({
        titles: [show.name], year: Number(show.premiered?.slice(0, 4)),
        synopsis: stripMarkup(show.summary), synopsisLanguage: 'en', rating: show.rating?.average,
        genres: show.genres, coverUrl: show.image?.original || show.image?.medium
    }));
}

async function searchStore(title, movie, country) {
    const params = new URLSearchParams({ term: title, country, entity: movie ? 'movie' : 'tvSeason', limit: '12' });
    const response = await request('https://itunes.apple.com/search?' + params);
    return (response?.results || []).map(result => ({
        titles: [movie ? result.trackName : result.artistName, result.collectionName],
        year: Number(result.releaseDate?.slice(0, 4)),
        synopsis: result.longDescription || result.description,
        synopsisLanguage: country === 'ES' ? 'es' : undefined,
        genres: result.primaryGenreName ? [result.primaryGenreName] : [],
        coverUrl: result.artworkUrl100?.replace('100x100bb', '600x600bb')
    }));
}

async function searchWiki(identity, language) {
    const base = 'https://' + language + '.wikipedia.org';
    const params = new URLSearchParams({
        action: 'query', generator: 'search', gsrsearch: identity.title + (language === 'es' ? ' película' : ' film'),
        gsrnamespace: '0', gsrlimit: '12', prop: 'extracts|redirects|pageprops|info',
        inprop: 'url', exintro: '1', explaintext: '1', exlimit: 'max', exchars: '600',
        rdnamespace: '0', rdlimit: 'max', formatversion: '2', format: 'json'
    });
    const answer = await request(base + '/w/api.php?' + params);
    const qualifier = /\s+\((?:película|film|largometraje)(?:\s+(?:de\s+)?\d{4})?\)$/i;
    const pages = (answer?.query?.pages || []).filter(page => page.pageprops?.disambiguation === undefined &&
        page.pageprops?.wikibase_item && page.extract &&
        [page.title, ...(page.redirects || []).map(r => r.title)].some(t => normalize(t.replace(qualifier, '')) === identity.key));
    if (!pages.length) return undefined;
    const ids = [...new Set(pages.map(page => page.pageprops.wikibase_item))];
    const data = await request('https://www.wikidata.org/w/api.php?' + new URLSearchParams({
        action: 'wbgetentities', ids: ids.join('|'), props: 'claims|sitelinks', format: 'json'
    }));
    const entries = pages.flatMap(page => {
        const entity = data?.entities?.[page.pageprops.wikibase_item];
        const years = (entity?.claims?.P577 || []).map(c => Number(c.mainsnak?.datavalue?.value?.time?.slice(1, 5))).filter(Boolean);
        const year = years.includes(identity.year) ? identity.year : years[0];
        if (!year) return [];
        return [{ titles: [page.title, ...(page.redirects || []).map(r => r.title)].map(t => t.replace(qualifier, '')),
            year, synopsis: page.extract.trim(), synopsisLanguage: language,
            englishTitle: entity?.sitelinks?.enwiki?.title,
            sourceUrl: base + '/wiki/' + encodeURIComponent(page.title.replace(/ /g, '_')) }];
    });
    const match = findMatch(entries, identity);
    if (!match) return undefined;
    const englishTitle = match.englishTitle || (language === 'en' ? match.titles[0] : undefined);
    if (englishTitle) {
        const summary = await request('https://en.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(englishTitle.replace(/ /g, '_')));
        const image = summary?.originalimage?.source || summary?.thumbnail?.source;
        if (image && !/logo|wordmark/i.test(image)) match.coverUrl = image;
    }
    return match;
}

function firstVideo(entry) {
    if (entry?.videos?.length) return entry.videos[0];
    for (const child of Object.values(entry?.folders || {})) {
        const video = firstVideo(child);
        if (video) return video;
    }
    return undefined;
}

function frameScore(pixels) {
    if (!pixels.length) return 0;
    let sum = 0, squares = 0;
    for (const value of pixels) { sum += value; squares += value * value; }
    const mean = sum / pixels.length;
    const deviation = Math.sqrt(Math.max(0, squares / pixels.length - mean * mean));
    if (mean < 12 || mean > 245 || deviation < 10) return 0;
    return deviation * Math.min(1, mean / 65, (255 - mean) / 45);
}

async function captureFrame(filename) {
    const executable = process.env.FFMPEG_PATH || 'ffmpeg';
    const common = ['-v', 'error', '-protocol_whitelist', 'file'];
    const options = { encoding: 'buffer', timeout: 6000, maxBuffer: 800 * 1024, windowsHide: true };
    let best;
    for (const second of [180, 90, 45, 600, 0]) {
        try {
            const { stdout } = await runFile(executable, [
                ...common, '-ss', String(second), '-i', filename, '-map', '0:V:0',
                '-frames:v', '1', '-filter_threads', '1', '-vf', 'scale=32:18,format=gray',
                '-threads:v', '1', '-f', 'rawvideo', 'pipe:1'
            ], options);
            const score = frameScore(stdout);
            if (score && (!best || score > best.score)) best = { second, score };
            if (score >= 55) break;
        } catch {
            // Un vídeo corto puede no alcanzar alguno de los tiempos candidatos.
        }
    }
    if (!best) return undefined;
    try {
        const { stdout } = await runFile(executable, [
            ...common, '-ss', String(best.second), '-i', filename, '-map', '0:V:0',
            '-frames:v', '1', '-filter_threads', '1', '-vf', 'scale=480:-2',
            '-threads:v', '1', '-c:v', 'mjpeg', '-q:v', '4', '-f', 'image2pipe', 'pipe:1'
        ], options);
        return stdout.length ? stdout : undefined;
    } catch {
        return undefined;
    }
}

let frameWakeup;
function drainFrameQueue() {
    while (activeFrames < frameLimit && frameQueue.length) {
        const index = frameQueue.findIndex(job => !job.background);
        if (index < 0 && disk.playbackBusy()) {
            if (!frameWakeup) frameWakeup = setTimeout(() => { frameWakeup = undefined; drainFrameQueue(); }, 2000).unref();
            return;
        }
        const [{ filename, resolve }] = frameQueue.splice(Math.max(0, index), 1);
        activeFrames++;
        captureFrame(filename).then(resolve, () => resolve(undefined)).finally(() => {
            activeFrames--;
            drainFrameQueue();
        });
    }
}

async function fallbackFrame(category, title, entry, background = false) {
    const video = firstVideo(entry || (await getVideos())[category]?.[title]);
    if (!video) return undefined;
    const root = await fs.realpath(library);
    const filename = await localFile(root, path.resolve(root, Buffer.from(video.relPath, 'base64').toString()));
    if (!filename) return undefined;
    const stat = await fs.stat(filename);
    const key = JSON.stringify(['representative-v2', filename, stat.size, stat.mtimeMs]);
    const cached = frameCache.get(key);
    if (cached) {
        if (!background) {
            for (const job of frameQueue) {
                if (job.filename === filename) job.background = false;
            }
            drainFrameQueue();
        }
        return cached;
    }
    const result = disk.load('jpg', key, Infinity, () => {
        if (frameQueue.length >= 48) return undefined;
        const frame = new Promise(resolve => frameQueue.push({ filename, resolve, background }));
        drainFrameQueue();
        return frame;
    });
    frameCache.set(key, result);
    if (frameCache.size > 128) frameCache.delete(frameCache.keys().next().value);
    const frame = await result;
    if (!frame && frameCache.get(key) === result) frameCache.delete(key);
    return frame;
}

async function resolveExternal(category, identity) {
    const normalizedCategory = normalize(category);
    if (!identity.key) return undefined;
    if (normalizedCategory === 'anime') {
        const search = /\bseason \d+$/.test(identity.key) ? identity.key : identity.title;
        return findMatch(await mal.catalogSearch(search), identity);
    }
    if (normalizedCategory === 'series') {
        const title = identity.title.replace(/(?:[\s_-]+)(?:s\d+|t\d+|season\s+\d+|temporada\s+\d+)$/i, '');
        const showIdentity = { ...identity, title, key: normalize(title) };
        const series = findMatch(await searchSeries(title), showIdentity);
        if (series) return series;
        return findMatch(await searchStore(title, false, 'ES'), showIdentity);
    }
    if (!['peliculas', 'animacion'].includes(normalizedCategory)) return undefined;

    const [store, wiki] = await Promise.all([
        searchStore(identity.title, true, 'ES').then(results => findMatch(results, identity)),
        searchWiki(identity, 'es')
    ]);
    if (store?.synopsis && store?.coverUrl) return store;
    const english = !wiki?.coverUrl || !wiki ? await searchWiki(identity, 'en') : undefined;
    const article = wiki || english;
    return article ? { ...article, coverUrl: store?.coverUrl || article.coverUrl || english?.coverUrl } : store;
}

function metadataKey(category, title, year) {
    return JSON.stringify(normalize(category) === 'anime' ? ['mal-v1', category, title, year] : ['covers-v3', category, title, year]);
}

function pinnedMatch(edited) {
    return edited.match?.provider === 'mal' ? edited.match : undefined;
}

function lookupIdentity(category, title, fields, edited) {
    if (normalize(category) !== 'anime') return { title: fields?.title || title, year: fields?.year };
    const legacy = !pinnedMatch(edited) && edited.match;
    return { title: legacy?.title || edited.title || fields?.title || title, year: fields?.year || legacy?.year || undefined };
}

async function lookupMetadata(category, title, fields, edited) {
    const identity = lookupIdentity(category, title, fields, edited);
    const match = await externalMetadata(category, identity.title, identity.year);
    return match || (normalize(category) === 'anime' && identity.title !== title ? externalMetadata(category, title, fields?.year) : undefined);
}

function externalMetadata(category, title, year) {
    if (normalize(category) === 'anime' && !mal.clientId()) return undefined;
    const key = metadataKey(category, title, year);
    const previous = cache.get(key);
    if (previous && Date.now() < previous.expires) return previous.result;
    const identity = titleIdentity(title);
    identity.year = year || identity.year;
    const entry = { expires: Infinity };
    entry.result = (async () => {
        const saved = await disk.read('json', key, 6 * 60 * 60 * 1000);
        if (saved) {
            try { return JSON.parse(saved.toString('utf8')); } catch {}
        }
        const result = await resolveExternal(category, identity).catch(() => undefined);
        if (result) await disk.write('json', key, Buffer.from(JSON.stringify(result)));
        return result;
    })().then(result => {
        entry.expires = Date.now() + (result ? 6 * 60 * 60 * 1000 : 5 * 60 * 1000);
        return result;
    });
    cache.delete(key);
    if (cache.size >= 512) cache.delete(cache.keys().next().value);
    cache.set(key, entry);
    return entry.result;
}

function titleHandler(handler) {
    return async (req, res, next) => {
        const { category, title } = req.query;
        if (!safeSegment(category) || !safeSegment(title)) {
            return res.status(400).json({ error: 'Categoría o título no válido' });
        }
        try {
            const local = await readLocal(category, title);
            await handler(res, category, title, local, req);
        } catch (error) {
            next(error);
        }
    };
}

function validCover(url) {
    return typeof url === 'string' && /^https:\/\//i.test(url);
}

function downloadCover(value) {
    let url;
    try { url = new URL(value); } catch { return undefined; }
    if (url.protocol !== 'https:' || url.port || url.username || url.password ||
        !/^(?:cdn\.myanimelist\.net|static\.tvmaze\.com|upload\.wikimedia\.org|(?:[a-z0-9-]+\.)?mzstatic\.com)$/i.test(url.hostname)) return undefined;

    return new Promise(resolve => {
        const req = https.get(url, { headers: { 'User-Agent': 'Nehli/1.0 (+https://github.com/ManuelJSD/Nehli)' } }, response => {
            const mime = response.headers['content-type']?.split(';')[0];
            const formats = { 'image/jpeg': 1, 'image/png': 2, 'image/webp': 3, 'image/gif': 4 };
            if (response.statusCode !== 200 || !formats[mime]) {
                response.resume();
                resolve(undefined);
                return;
            }
            const chunks = [Buffer.from([formats[mime]])];
            let size = 1;
            response.on('data', chunk => {
                size += chunk.length;
                if (size > disk.maxBytes) req.destroy();
                else chunks.push(chunk);
            });
            response.on('end', () => resolve(size > 1 && size <= disk.maxBytes ? Buffer.concat(chunks) : undefined));
            response.on('error', () => resolve(undefined));
        });
        const deadline = setTimeout(() => req.destroy(), 4500);
        req.on('error', () => resolve(undefined));
        req.on('close', () => {
            clearTimeout(deadline);
            resolve(undefined);
        });
    });
}

let warming = false;
let queuedCatalog;
function prewarmCatalog(catalog) {
    queuedCatalog = catalog;
    if (!warming) void warm();
}

async function warm() {
    warming = true;
    try {
        while (queuedCatalog) {
            const catalog = queuedCatalog;
            queuedCatalog = undefined;
            for (const [category, titles] of Object.entries(catalog)) {
                for (const [title, entry] of Object.entries(titles)) {
                    while (disk.playbackBusy()) await pause(2000);
                    try {
                        const edited = await overrides.read(category, title);
                        const { fields, cover } = await readLocal(category, title);
                        if (pinnedMatch(edited) || ((edited.image || cover) && (edited.synopsis || fields?.synopsis))) continue;
                        const match = await lookupMetadata(category, title, fields, edited);
                        while (disk.playbackBusy()) await pause(2000);
                        if (!cover && !edited.image) {
                            if (validCover(match?.coverUrl)) {
                                const cached = await disk.load('cover', match.coverUrl, 7 * 86400000, () => downloadCover(match.coverUrl));
                                if (cached) continue;
                            }
                            await fallbackFrame(category, title, entry, true);
                        }
                    } catch {
                        // Un título inaccesible no debe detener la preparación de la biblioteca.
                    }
                    await pause(1000);
                }
            }
        }
    } finally {
        warming = false;
    }
}

function pause(ms) {
    return new Promise(resolve => setTimeout(resolve, ms).unref());
}


// Las peticiones de imagen no esperan a las fuentes externas ni a FFmpeg.
const posterJobs = new Map();
const posterQueue = [];
let activePosters = 0;
function drainPosters() {
    while (activePosters < 3 && posterQueue.length) {
        const job = posterQueue.shift();
        activePosters++;
        job.run().then(result => {
            job.result = result;
        }, () => {}).finally(() => {
            job.done = true;
            job.expires = Date.now() + (job.result ? 10 * 60 * 1000 : 60 * 1000);
            job.complete();
            activePosters--;
            drainPosters();
        });
    }
}
function posterJob(category, title, fields, edited) {
    const key = JSON.stringify([category, title]);
    let job = posterJobs.get(key);
    if (job && (!job.done || job.expires > Date.now())) return job;
    if (job) posterJobs.delete(key);
    if (posterQueue.length >= 100) return undefined;
    for (const [oldKey, old] of posterJobs) {
        if (posterJobs.size < 256) break;
        if (old.done) posterJobs.delete(oldKey);
    }
    let complete;
    const completed = new Promise(resolve => { complete = resolve; });
    job = { done: false, completed, complete, run: async () => {
        const match = pinnedMatch(edited) || await lookupMetadata(category, title, fields, edited);
        if (validCover(match?.coverUrl)) {
            const cover = await disk.load('cover', match.coverUrl, 7 * 86400000, () => downloadCover(match.coverUrl));
            const mime = cover && [null, 'image/jpeg', 'image/png', 'image/webp', 'image/gif'][cover[0]];
            if (mime && cover.length > 1) return { mime, bytes: cover.subarray(1) };
        }
        const frame = await fallbackFrame(category, title);
        return frame ? { mime: 'image/jpeg', bytes: frame } : undefined;
    } };
    posterJobs.set(key, job);
    posterQueue.push(job);
    drainPosters();
    return job;
}

const getThumbnail = titleHandler(async (res, category, title, { fields, cover }) => {
    const edited = await overrides.read(category, title);
    const uploaded = overrides.decodeImage(edited.image);
    if (uploaded) return res.set('Cache-Control', 'no-cache').type(uploaded.mime).send(uploaded.bytes);
    if (cover && !pinnedMatch(edited)?.coverUrl) return res.sendFile(cover, { cacheControl: false, headers: { 'Cache-Control': 'no-cache' } });
    const job = posterJob(category, title, fields, edited);
    if (job && !job.done) {
        let timer;
        await Promise.race([job.completed, new Promise(resolve => { timer = setTimeout(resolve, 120); })]);
        clearTimeout(timer);
    }
    res.set('Cache-Control', 'no-store');
    if (job?.result) return res.type(job.result.mime).send(job.result.bytes);
    if (!job?.done) return res.status(202).set('Retry-After', '3').json({ pending: true });
    return res.status(204).end();
});

async function titleInfo(category, title, { fields, cover }, edited) {
    const pinned = pinnedMatch(edited);
    const match = pinned || (fields?.synopsis && cover ? undefined
        : await lookupMetadata(category, title, fields, edited));
    const synopsis = edited.synopsis || pinned?.synopsis || fields?.synopsis || match?.synopsis || null;
    const externalSynopsis = synopsis && !edited.synopsis && (pinned?.synopsis || !fields?.synopsis);
    let synopsisLanguage;
    if (externalSynopsis) {
        synopsisLanguage = match?.synopsisLanguage;
        if (match?.provider === 'mal' || match?.sourceUrl?.startsWith('https://en.wikipedia.org/') ||
            match?.coverUrl?.startsWith('https://static.tvmaze.com/')) synopsisLanguage = 'en';
        if (match?.sourceUrl?.startsWith('https://es.wikipedia.org/')) synopsisLanguage = 'es';
    }
    return {
        title: edited.title || pinned?.title || fields?.title || (match?.provider === 'mal' ? match.titles?.[0] : undefined) || title,
        synopsis,
        synopsisLanguage,
        year: pinned?.year || fields?.year || match?.year || null,
        rating: match?.rating ?? null,
        genres: pinned?.genres || fields?.genres || match?.genres || [],
        provider: match?.provider,
        sourceUrl: match?.provider === 'mal' || (!edited.synopsis && !fields?.synopsis) ? match?.sourceUrl : undefined,
        coverUrl: !edited.image && (!cover || pinned) && validCover(match?.coverUrl) ? match.coverUrl : null
    };
}

const getInfo = titleHandler(async (res, category, title, local) => {
    const edited = await overrides.read(category, title);
    res.json(await titleInfo(category, title, local, edited));
});

function animeCandidate({ titles, ...candidate }) {
    return { ...candidate, title: titles[0] };
}

const searchEditorAnime = titleHandler(async (res, category, title, local, req) => {
    if (normalize(category) !== 'anime') return res.sendStatus(400);
    const query = stringValue(req.query.q);
    if (!query || query.length > 160) return res.sendStatus(400);
    if (!mal.clientId()) return res.status(503).json({ error: 'MyAnimeList aún no está configurado.' });
    try {
        res.set('Cache-Control', 'no-store').json((await mal.catalogSearch(query)).map(animeCandidate));
    } catch (error) {
        res.status(error.status === 429 ? 429 : 502).json({ error: 'No se pudo consultar MyAnimeList.' });
    }
});

const getEditor = titleHandler(async (res, category, title, local) => {
    const { image, match, ...edited } = await overrides.read(category, title);
    const selected = pinnedMatch({ match });
    res.set('Cache-Control', 'no-store').json({
        ...edited, match: selected, previousAnimeTitle: !selected ? match?.title : undefined, hasImage: Boolean(image)
    });
});

const saveEditor = titleHandler(async (res, category, title, local, req) => {
    const { displayTitle, synopsis, animeId, animeSeason, image } = req.body || {};
    if (typeof displayTitle !== 'string' || displayTitle.length > 240 ||
        typeof synopsis !== 'string' || synopsis.length > 8000 ||
        (animeId !== null && (normalize(category) !== 'anime' || !Number.isSafeInteger(animeId) || animeId <= 0 || animeId > 2147483647)) ||
        (animeSeason != null && (!animeId || !Number.isInteger(animeSeason) || animeSeason < 1 || animeSeason > 99)) ||
        (image !== undefined && image !== null && !overrides.decodeImage(image))) {
        return res.status(400).json({ error: 'Los datos de la ficha no son válidos.' });
    }
    const catalog = await getVideos();
    if (!Object.hasOwn(catalog, category) || !Object.hasOwn(catalog[category], title)) return res.sendStatus(404);

    const previous = await overrides.read(category, title);
    const pinned = pinnedMatch(previous);
    let match;
    if (animeId !== null) {
        try {
            const candidate = pinned?.id === animeId ? pinned : await mal.catalogDetail(animeId);
            if (!candidate) return res.status(502).json({ error: 'No se pudo recuperar esa ficha de MyAnimeList.' });
            match = { ...(pinned?.id === animeId ? pinned : animeCandidate(candidate)),
                season: animeSeason === undefined && pinned?.id === animeId ? pinned.season : animeSeason ?? undefined };
        } catch (error) {
            return res.status(error.status === 429 ? 429 : 502).json({ error: 'No se pudo recuperar esa ficha de MyAnimeList.' });
        }
    } else if (!pinned) {
        match = previous.match;
    }
    const edited = {
        title: stringValue(displayTitle),
        synopsis: stringValue(synopsis),
        match,
        image: image === undefined ? previous.image : image || undefined
    };
    await overrides.write(category, title, edited);
    posterJobs.delete(JSON.stringify([category, title]));
    // Respond without an external lookup so the client can reflect the saved state immediately.
    res.sendStatus(204);
});

async function cachedReviewMatch(category, title, year) {
    const key = metadataKey(category, title, year);
    const entry = cache.get(key);
    if (entry && entry.expires !== Infinity) return { checked: true, match: await entry.result };
    const saved = await disk.read('json', key, 6 * 60 * 60 * 1000);
    if (!saved) return { checked: false };
    try {
        return { checked: true, match: JSON.parse(saved.toString('utf8')) };
    } catch {
        return { checked: false };
    }
}

async function localMalMatch(category, title) {
    const [{ fields }, edited] = await Promise.all([readLocal(category, title), overrides.read(category, title)]);
    const pinned = pinnedMatch(edited);
    if (pinned) return pinned;
    const lookup = lookupIdentity(category, title, fields, edited);
    const primary = await cachedReviewMatch(category, lookup.title, lookup.year);
    const match = primary.match || (lookup.title !== title
        ? (await cachedReviewMatch(category, title, fields?.year)).match : null);
    return match?.provider === 'mal' ? match : undefined;
}

function numberedEpisodes(entry, selectedSeason) {
    const seasons = new Set();
    const episodes = [];

    function scan(folder, folderSeason) {
        for (const file of folder.videos) {
            const name = path.parse(file.name).name.replace(/\[[^\]]+\]|\{[^}]+\}|_/g, ' ');
            const numbered = /\bs(\d{1,2})[ .-]*e(\d{1,4})(?:v\d+)?(?=\b|e\d)|\b(\d{1,2})x(\d{1,4})(?:v\d+)?\b/i.exec(name);
            const season = numbered ? Number(numbered[1] || numbered[3]) : folderSeason;
            if (season !== undefined) seasons.add(season);
            const marker = numbered || /\be(?:p(?:isodio|isode)?)?\.?[ .-]*(\d{1,4})(?:v\d+)?(?=\b|e\d)|\s[-–]\s*(\d{1,3})(?:v\d+)?\b/i.exec(name);
            if (!marker || /^(?:[ .]*e\d|\s*[-–~&]\s*e?\d)/i.test(name.slice(marker.index + marker[0].length))) continue;
            const number = Number(numbered ? marker[2] || marker[4] : marker[1] || marker[2]);
            if (number > 0 && (selectedSeason === undefined || season === selectedSeason) &&
                (!numbered || folderSeason === undefined || season === folderSeason)) episodes.push({ file, number });
        }
        for (const [name, child] of Object.entries(folder.folders)) {
            const season = /^(?:(?:temporada|season|s)[ ._-]*(\d{1,2})|(\d{1,2}))$/i.exec(name.trim());
            if (season) seasons.add(Number(season[1] || season[2]));
            scan(child, season ? Number(season[1] || season[2]) : folderSeason);
        }
    }

    scan(entry);
    return selectedSeason !== undefined || seasons.size <= 1 ? episodes : [];
}

function localEpisode(entry, episode, season) {
    const matches = numberedEpisodes(entry, season).filter(item => item.number === episode);
    return matches.length === 1 ? matches[0].file : undefined;
}

async function playbackMalEpisode(category, title, relativePath) {
    if (normalize(category) !== 'anime') return;
    const catalog = await getVideos();
    if (!Object.hasOwn(catalog, category) || !Object.hasOwn(catalog[category], title)) return;
    const match = pinnedMatch(await overrides.read(category, title));
    if (!match) return;
    const episodes = numberedEpisodes(catalog[category][title], match.season);
    const episode = episodes.find(item => item.file.relPath === relativePath);
    if (episode && episodes.filter(item => item.number === episode.number).length === 1) {
        return { id: match.id, number: episode.number, title: match.title };
    }
}

async function localAnimeLinks(pending, canAccess, includeLibrary = false) {
    const matches = new Map();
    if (!pending.size) return matches;

    const catalog = await getVideos();
    for (const [category, titles] of Object.entries(catalog)) {
        if (normalize(category) !== 'anime' || !canAccess(category)) continue;
        const folders = Object.entries(titles);
        for (let start = 0; start < folders.length; start += 12) {
            await Promise.all(folders.slice(start, start + 12).map(async ([title, entry]) => {
                const match = await localMalMatch(category, title).catch(() => undefined);
                const id = match?.id;
                if (!pending.has(id)) return;
                const number = pending.get(id);
                const episodes = includeLibrary ? numberedEpisodes(entry, match?.season) : [];
                const matching = episodes.filter(item => item.number === number);
                const file = includeLibrary ? (matching.length === 1 ? matching[0].file : undefined) :
                    localEpisode(entry, number, match?.season);
                const link = file && { category, title, name: file.name, relPath: file.relPath, number: pending.get(id) };
                if (includeLibrary) {
                    if (!link && !firstVideo(entry)) return;
                    const prior = matches.get(id);
                    const localEpisodeNumbers = new Set([...(prior?.localEpisodeNumbers || []), ...episodes.map(item => item.number)]);
                    matches.set(id, { inLibrary: true, localEpisode: prior ? undefined : link, localEpisodeNumbers });
                } else {
                    matches.set(id, matches.has(id) ? undefined : link);
                }
            }));
        }
    }
    return matches;
}

function calendarEpisodes(entries, canAccess) {
    const pending = new Map(entries.filter(item => item.tracking && item.tracking.episodes >= 0 &&
        (!item.episodes || item.tracking.episodes < item.episodes)).map(item => [item.id, item.tracking.episodes + 1]));
    return localAnimeLinks(pending, canAccess);
}

function recommendationLibrary(entries, canAccess) {
    return localAnimeLinks(new Map(entries.map(item => {
        const watched = item.tracking?.episodes ?? 0;
        return [item.id, item.tracking?.status === 'completed' || (item.episodes && watched >= item.episodes) ? 0 : watched + 1];
    })), canAccess, true).then(matches => new Map([...matches].map(([id, { localEpisodeNumbers, ...match }]) =>
        [id, { ...match, localEpisodeCount: localEpisodeNumbers.size }])));
}

async function reviewTitle(category, title) {
    const [{ fields, cover }, edited] = await Promise.all([readLocal(category, title), overrides.read(category, title)]);
    const localSynopsis = edited.synopsis || fields?.synopsis;
    const pinned = pinnedMatch(edited);
    const localCover = edited.image || (cover && !pinned?.coverUrl);
    if (localSynopsis && localCover) return [];

    const identity = titleIdentity(fields?.title || title);
    const hasProvider = ['anime', 'series', 'peliculas', 'animacion'].includes(normalize(category)) && identity.key;
    const lookup = lookupIdentity(category, title, fields, edited);
    let { checked, match } = pinned ? { checked: true, match: pinned }
        : hasProvider ? await cachedReviewMatch(category, lookup.title, lookup.year) : { checked: true };
    if (!checked && lookup.title !== title) ({ checked, match } = await cachedReviewMatch(category, title, fields?.year));
    if (!checked) return ['pending'];

    const issues = [];
    if (!localSynopsis && !match?.synopsis) issues.push('synopsis');
    if (!localCover && !validCover(match?.coverUrl)) issues.push('cover');
    if (!match) issues.push('match');
    return issues;
}

let reviewRequest;

async function reviewCatalog() {
    const catalog = await getVideos();
    const titles = Object.entries(catalog).flatMap(([category, titles]) =>
        Object.keys(titles).map(title => ({ category, title })));
    const entries = [];
    for (let start = 0; start < titles.length; start += 12) {
        const batch = await Promise.all(titles.slice(start, start + 12).map(async entry => {
            const issues = await reviewTitle(entry.category, entry.title).catch(() => ['pending']);
            return { ...entry, issues };
        }));
        entries.push(...batch.filter(entry => entry.issues.length));
    }
    entries.sort((a, b) => Number(a.issues.includes('pending')) - Number(b.issues.includes('pending')));
    return { total: titles.length, entries };
}

async function getReview(req, res, next) {
    try {
        reviewRequest ??= reviewCatalog().finally(() => { reviewRequest = undefined; });
        res.set('Cache-Control', 'no-store').json(await reviewRequest);
    } catch (error) {
        next(error);
    }
}

onCatalogRefresh(prewarmCatalog);
module.exports = { getThumbnail, getInfo, getEditor, saveEditor, searchEditorAnime, getReview, calendarEpisodes, playbackMalEpisode, recommendationLibrary };
