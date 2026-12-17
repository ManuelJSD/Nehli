const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomBytes, randomUUID } = require('node:crypto');
const { encrypt, decrypt } = require('./malSettings');

const directory = path.resolve(process.env.DELUGE_SETTINGS_FOLDER || path.join(os.homedir(), '.config', 'nehli', 'deluge'));
const keyFile = path.join(directory, 'key');
const settingsFile = path.join(directory, 'settings.enc');
const scope = 'nehli-deluge';

async function readFile(file) {
    try { return await fs.readFile(file, 'utf8'); }
    catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
    }
}

async function key() {
    const value = await readFile(keyFile);
    if (!value || !/^[a-f0-9]{64}$/.test(value)) throw new Error('Clave de Deluge no disponible.');
    return Buffer.from(value, 'hex');
}

async function read() {
    const encrypted = await readFile(settingsFile);
    return encrypted === null ? null : decrypt(encrypted, await key(), scope);
}

async function write(settings) {
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    try { await fs.writeFile(keyFile, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 }); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
    const temporary = settingsFile + '.' + randomUUID();
    try {
        await fs.writeFile(temporary, encrypt(settings, await key(), scope), { flag: 'wx', mode: 0o600 });
        await fs.rename(temporary, settingsFile);
    } finally { await fs.unlink(temporary).catch(() => {}); }
}

module.exports = { read, write };
