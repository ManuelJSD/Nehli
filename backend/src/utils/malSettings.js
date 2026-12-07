const fs = require('node:fs');
const files = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomBytes, randomUUID, createCipheriv, createDecipheriv } = require('node:crypto');

const directory = path.resolve(process.env.MAL_SETTINGS_FOLDER || path.join(os.homedir(), '.local', 'share', 'nehli', 'mal'));
const settingsFile = path.join(directory, 'settings.enc');
const keyFile = path.join(directory, 'key');
const settingsScope = 'mal-settings';
let saved;
let key;

function encrypt(value, secret, scope) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', secret, iv);
    cipher.setAAD(Buffer.from(String(scope)));
    const data = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}

function decrypt(value, secret, scope) {
    if (!secret) throw new Error('No se encontró la clave de MyAnimeList.');
    const bytes = Buffer.from(value, 'base64');
    const cipher = createDecipheriv('aes-256-gcm', secret, bytes.subarray(0, 12));
    cipher.setAAD(Buffer.from(String(scope)));
    cipher.setAuthTag(bytes.subarray(12, 28));
    return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString());
}

function readFile(filename) {
    try { return fs.readFileSync(filename, 'utf8'); }
    catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
    }
}

function tokenKey() {
    if (key) return key;
    const value = process.env.MAL_TOKEN_KEY?.trim() || readFile(keyFile)?.trim();
    if (!value) return null;
    if (!/^[0-9a-f]{64}$/i.test(value)) throw new Error('La clave de MyAnimeList no es válida.');
    key = Buffer.from(value, 'hex');
    return key;
}

function read() {
    if (saved === undefined) {
        const value = readFile(settingsFile);
        saved = value === null ? null : decrypt(value, tokenKey(), settingsScope);
    }
    return saved || {
        id: process.env.MAL_CLIENT_ID?.trim(),
        secret: process.env.MAL_CLIENT_SECRET?.trim(),
        redirect: process.env.MAL_REDIRECT_URI?.trim()
    };
}

function redirectUri(value) {
    if (typeof value !== 'string' || value.length > 500) return null;
    try {
        const url = new URL(value.trim());
        if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password ||
            url.search || url.hash || !url.pathname.endsWith('/anime/seguimiento')) return null;
        return url.href;
    } catch { return null; }
}

async function write(settings) {
    await files.mkdir(directory, { recursive: true, mode: 0o700 });
    if (!tokenKey()) {
        try {
            await files.writeFile(keyFile, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 });
        } catch (error) {
            if (error.code !== 'EEXIST') throw error;
        }
    }

    const temporary = settingsFile + '.' + randomUUID();
    try {
        await files.writeFile(temporary, encrypt(settings, tokenKey(), settingsScope), { flag: 'wx', mode: 0o600 });
        await files.rename(temporary, settingsFile);
        saved = settings;
    } finally {
        await files.unlink(temporary).catch(() => {});
    }
}

module.exports = { read, write, tokenKey, redirectUri, encrypt, decrypt };
