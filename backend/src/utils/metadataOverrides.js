const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createHash, randomUUID } = require('node:crypto');

const directory = path.resolve(process.env.METADATA_OVERRIDE_FOLDER || path.join(os.homedir(), '.local', 'share', 'nehli', 'metadata'));
const maxImageBytes = 700 * 1024;

function filename(category, title) {
    const key = createHash('sha256').update(JSON.stringify([category, title])).digest('hex');
    return path.join(directory, key + '.json');
}

async function read(category, title) {
    try {
        return JSON.parse(await fs.readFile(filename(category, title), 'utf8'));
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        return {};
    }
}

async function write(category, title, value) {
    const target = filename(category, title);
    const temporary = target + '.' + randomUUID();
    await fs.mkdir(directory, { recursive: true });
    try {
        await fs.writeFile(temporary, JSON.stringify(value), { flag: 'wx' });
        await fs.rename(temporary, target);
    } finally {
        await fs.unlink(temporary).catch(() => {});
    }
}

function decodeImage(value) {
    if (typeof value !== 'string' || value.length > Math.ceil(maxImageBytes / 3) * 4) return;
    const bytes = Buffer.from(value, 'base64');
    if (bytes.length > maxImageBytes || bytes.length < 12 || bytes.toString('base64') !== value) return;
    if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return { bytes, mime: 'image/jpeg' };
    if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return { bytes, mime: 'image/png' };
    if (/^GIF8[79]a$/.test(bytes.toString('ascii', 0, 6))) return { bytes, mime: 'image/gif' };
    if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return { bytes, mime: 'image/webp' };
}

async function exportOverrides() {
    const names = await fs.readdir(directory).catch(error => {
        if (error.code === 'ENOENT') return [];
        throw error;
    });
    const entries = await Promise.all(names.filter(name => /^[a-f0-9]{64}\.json$/.test(name)).map(async name => [
        name, JSON.parse(await fs.readFile(path.join(directory, name), 'utf8'))
    ]));
    return Object.fromEntries(entries);
}

async function restoreOverrides(rows) {
    const previous = await exportOverrides();
    const applied = [];
    const put = async (name, value) => {
        const target = path.join(directory, name);
        if (value === undefined) return fs.unlink(target).catch(error => {
            if (error.code !== 'ENOENT') throw error;
        });
        const temporary = target + '.' + randomUUID();
        try {
            await fs.writeFile(temporary, JSON.stringify(value), { flag: 'wx', mode: 0o600 });
            await fs.rename(temporary, target);
        } finally { await fs.unlink(temporary).catch(() => {}); }
    };
    const undo = async () => {
        for (const name of applied.reverse()) await put(name, previous[name]);
    };
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    try {
        for (const [name, value] of Object.entries(rows)) {
            await put(name, value);
            applied.push(name);
        }
        return undo;
    } catch (error) {
        await undo();
        throw error;
    }
}

module.exports = { read, write, decodeImage, exportOverrides, restoreOverrides };
