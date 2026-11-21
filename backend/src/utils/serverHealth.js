const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const run = require('node:util').promisify(execFile);

let activeVideo = 0;
let cachedStorage;
let expires = 0;

async function disk(directory) {
    try {
        if (fs.statfs) {
            const { bsize, blocks, bavail } = await fs.statfs(directory);
            return { total: blocks * bsize, free: bavail * bsize };
        }
        const { stdout } = await run('df', ['-Pk', directory], { timeout: 2500, maxBuffer: 8192 });
        const fields = stdout.trim().split('\n').at(-1).match(/^.+?\s+(\d+)\s+\d+\s+(\d+)\s+\d+%\s/);
        return fields ? { total: Number(fields[1]) * 1024, free: Number(fields[2]) * 1024 } : null;
    } catch { return null; }
}

async function cacheSize(directory) {
    try {
        const entries = await fs.readdir(directory, { withFileTypes: true });
        let bytes = 0;
        for (const entry of entries) {
            if (entry.isFile()) {
                const stat = await fs.lstat(path.join(directory, entry.name)).catch(err => {
                    if (err.code !== 'ENOENT') throw err;
                });
                if (stat?.isFile()) bytes += stat.size;
            }
        }
        return bytes;
    } catch (err) { return err.code === 'ENOENT' ? 0 : null; }
}

function storage() {
    if (cachedStorage && Date.now() < expires) return cachedStorage;
    expires = Date.now() + 30_000;
    const homeCache = path.join(os.homedir(), '.cache');
    cachedStorage = Promise.all([
        disk(path.resolve(process.env.VIDEO_FOLDER || './videos')),
        disk(path.resolve(process.env.MUSIC_FOLDER || './musica')),
        cacheSize(path.resolve(process.env.SEGMENT_CACHE_FOLDER || path.join(homeCache, 'nehli-segments'))),
        cacheSize(path.resolve(process.env.METADATA_CACHE_FOLDER || path.join(homeCache, 'nehli-metadata'))),
        cacheSize(path.resolve(process.env.CATALOG_INDEX_FOLDER || path.join(homeCache, 'nehli-index')))
    ]).then(([video, music, segments, metadata, index]) => ({
        disks: { video, music }, caches: { segments, metadata, index }
    }));
    return cachedStorage;
}

async function duringVideoConversion(work) {
    activeVideo++;
    try { return await work(); }
    finally { activeVideo--; }
}

module.exports = { storage, duringVideoConversion, videoConversions: () => activeVideo };
