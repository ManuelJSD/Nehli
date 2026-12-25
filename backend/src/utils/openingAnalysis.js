const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const { setTimeout: delay, setImmediate: yieldWork } = require('node:timers/promises');
const { matchPair, consensus } = require('./openingMatch');

const directory = path.resolve(process.env.OPENING_ANALYSIS_FOLDER || path.join(os.homedir(), '.config', 'nehli', 'openings'));
const windowSeconds = 300;
const kinds = new Set(['opening', 'ending', 'both']);
const jobs = [];
let workerRunning = false;
let playbackBlocked = () => false;
let resolveVideo;
let probeVideoFile;
const pending = job => ['queued', 'running', 'paused'].includes(job.state);

function start(findVideo, blocked, probe) {
    resolveVideo = findVideo;
    playbackBlocked = blocked;
    probeVideoFile = probe;
}

function settingsPath(file) {
    return path.join(directory, createHash('sha256').update(file.filename).digest('hex') + '.json');
}

function validSegment(segment) {
    return Number.isFinite(segment?.start) && Number.isFinite(segment?.end) && segment.end > segment.start;
}

async function storedSettings(file) {
    try {
        const stored = JSON.parse(await fs.readFile(settingsPath(file), 'utf8'));
        return stored?.version === file.version ? stored : undefined;
    } catch (error) {
        if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
    }
}

async function markersFor(file) {
    const stored = await storedSettings(file);
    return {
        opening: validSegment(stored?.opening) ? stored.opening : undefined,
        ending: validSegment(stored?.ending) ? stored.ending : undefined
    };
}

async function openingFor(file) {
    return (await markersFor(file)).opening;
}

async function endingFor(file) {
    return (await markersFor(file)).ending;
}

async function saveMarker(file, kind, segment) {
    const stored = await storedSettings(file);
    const markers = {};
    if (validSegment(stored?.opening)) markers.opening = stored.opening;
    if (validSegment(stored?.ending)) markers.ending = stored.ending;
    if (validSegment(segment)) markers[kind] = segment;
    else delete markers[kind];
    if (!Object.keys(markers).length) {
        await fs.unlink(settingsPath(file)).catch(error => { if (error.code !== 'ENOENT') throw error; });
        return;
    }
    await fs.mkdir(directory, { recursive: true });
    const target = settingsPath(file);
    const temporary = target + '.' + randomUUID();
    try {
        await fs.writeFile(temporary, JSON.stringify({ version: file.version, ...markers }));
        await fs.rename(temporary, target);
    } finally { await fs.unlink(temporary).catch(() => {}); }
}

async function checkpoint(job) {
    await yieldWork();
    while (playbackBlocked()) {
        job.state = 'paused';
        await delay(500);
    }
    job.state = 'running';
}

function fingerprint(file, signal, startSeconds) {
    const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-threads', '1',
        ...(startSeconds > 0 ? ['-ss', String(startSeconds)] : []),
        '-protocol_whitelist', 'file', '-i', file.filename, '-map', '0:a:0', '-vn', '-sn', '-dn',
        '-t', String(windowSeconds), '-ac', '1', '-ar', '11025', '-f', 'chromaprint', '-algorithm', '1', '-fp_format', 'raw', 'pipe:1'];
    return new Promise((resolve, reject) => {
        execFile(process.env.FFMPEG_PATH || 'ffmpeg', args, {
            signal, timeout: 90000, maxBuffer: 65536, encoding: 'buffer', windowsHide: true
        }, (error, stdout, stderr) => {
            if (error) return reject(Object.assign(error, { stderr }));
            resolve(Uint32Array.from({ length: Math.floor(stdout.length / 4) }, (_, index) => stdout.readUInt32LE(index * 4)));
        });
    });
}

async function readFingerprint(job, file, startSeconds) {
    for (;;) {
        await checkpoint(job);
        const controller = new AbortController();
        const watcher = setInterval(() => {
            if (playbackBlocked()) controller.abort();
        }, 200);
        try {
            return await fingerprint(file, controller.signal, startSeconds);
        } catch (error) {
            if (!controller.signal.aborted) throw error;
        } finally { clearInterval(watcher); }
    }
}

async function readEpisode(job, episode, types) {
    const file = await resolveVideo(episode.relPath);
    let duration = 0;
    if (types.includes('ending')) {
        const media = await probeVideoFile?.(file);
        duration = Number(media?.duration);
        if (!Number.isFinite(duration) || duration <= 0) throw new Error('Se necesita la duración del episodio para analizar el ending.');
    }
    const windows = {};
    for (const kind of types) {
        const start = kind === 'ending' ? Math.max(0, duration - windowSeconds) : 0;
        windows[kind] = { start, data: await readFingerprint(job, file, start) };
    }
    return { file, duration, windows, matches: Object.fromEntries(types.map(kind => [kind, []])) };
}

async function analyzeKind(job, episodes, kind) {
    const sample = new Set(Array.from({ length: Math.min(7, episodes.length) }, (_, index) =>
        Math.round(index * (episodes.length - 1) / (Math.min(7, episodes.length) - 1))));
    for (let i = 0; i < episodes.length; i++) {
        for (let j = i + 1; j < episodes.length; j++) {
            if (!sample.has(i) && !sample.has(j)) continue;
            const a = episodes[i], b = episodes[j];
            const match = await matchPair(a.windows[kind].data, b.windows[kind].data, () => checkpoint(job));
            if (!match) continue;
            a.matches[kind].push(match);
            b.matches[kind].push({ start: match.start + match.offset, end: match.end + match.offset });
        }
    }
    const detected = new Set();
    for (const episode of episodes) {
        await checkpoint(job);
        const match = consensus(episode.matches[kind], episode.windows[kind].start);
        let segment;
        if (match) {
            const end = kind === 'ending' ? Math.min(episode.duration, match.end) : match.end;
            if (end > match.start) segment = { start: Math.max(0, match.start), end };
        }
        await saveMarker(episode.file, kind, segment);
        if (segment) detected.add(episode);
    }
    return detected;
}

async function analyze(job) {
    const types = job.kind === 'both' ? ['opening', 'ending'] : [job.kind];
    const episodes = [];
    for (const episode of job.episodes) {
        await checkpoint(job);
        try { episodes.push(await readEpisode(job, episode, types)); }
        catch (error) {
            if (/Requested output format .*chromaprint|Unknown (?:format|muxer).*chromaprint/i.test(String(error.stderr))) {
                throw new Error('FFmpeg no incluye Chromaprint.');
            }
            job.failed++;
        }
        job.processed++;
    }
    if (episodes.length < 3) throw new Error('Se necesitan al menos tres episodios con audio analizable.');
    job.phase = 'matching';
    const detected = {};
    for (const kind of types) detected[kind] = await analyzeKind(job, episodes, kind);
    if (types.includes('opening')) job.openingsDetected = detected.opening.size;
    if (types.includes('ending')) job.endingsDetected = detected.ending.size;
    job.detected = new Set(types.flatMap(kind => [...detected[kind]])).size;
}

async function run() {
    if (workerRunning) return;
    workerRunning = true;
    try {
        for (;;) {
            const job = jobs.find(entry => entry.state === 'queued');
            if (!job) break;
            try {
                await analyze(job);
                job.state = 'ready';
            } catch (error) {
                job.state = 'failed';
                job.message = error.message.startsWith('Se necesitan') || error.message.startsWith('FFmpeg') ||
                    error.message.startsWith('Se necesita')
                    ? error.message : 'No se pudo completar o guardar el análisis.';
            } finally { job.episodes = undefined; }
        }
    } finally { workerRunning = false; }
}

function overlaps(first, second) {
    return first === second || first === 'both' || second === 'both';
}

function enqueue(category, title, season, episodes, kind = 'opening') {
    if (!kinds.has(kind)) kind = 'opening';
    if (jobs.some(job => pending(job) && job.category === category && job.title === title && job.season === season &&
            overlaps(job.kind, kind)) ||
        jobs.filter(pending).length >= 5) return false;
    while (jobs.length >= 15) jobs.splice(jobs.findIndex(job => !pending(job)), 1);
    jobs.push({ id: randomUUID(), category, title, season, kind, episodes, total: episodes.length,
        state: 'queued', phase: 'fingerprinting', processed: 0, failed: 0, detected: 0,
        openingsDetected: 0, endingsDetected: 0 });
    void run();
    return true;
}

function status() {
    return jobs.map(({ episodes, ...job }) => job).reverse();
}

function seasons(entry) {
    const groups = new Map();
    const seen = new Set();
    function visit(folder, inherited) {
        for (const [name, child] of Object.entries(folder.folders || {})) {
            const number = name.trim().match(/^(?:temporada|season|s)[ ._-]*(\d{1,2})$/i);
            visit(child, number ? Number(number[1]) : inherited);
        }
        for (const episode of folder.videos || []) {
            if (seen.has(episode.relPath)) continue;
            seen.add(episode.relPath);
            const match = episode.name.match(/(?:\bS(\d{1,2})[ ._-]*E\d|(?:^|\D)(\d{1,2})x\d{1,3}\b|\b(?:temporada|season|s)\s*(\d{1,2})\b)/i);
            const season = match ? Number(match[1] || match[2] || match[3]) : inherited;
            if (!groups.has(season)) groups.set(season, []);
            groups.get(season).push(episode);
        }
    }
    visit(entry, undefined);
    // Flat series often have only an episode index. Keep unknown episodes out of known seasons.
    return new Map([...groups].sort(([a], [b]) => (a ?? 100) - (b ?? 100)).map(([season, episodes]) =>
        [season === undefined ? 'unclassified' : String(season), episodes.sort((a, b) => a.name.localeCompare(b.name, 'es', { numeric: true }))]));
}

module.exports = { start, enqueue, status, seasons, openingFor, endingFor, markersFor };
