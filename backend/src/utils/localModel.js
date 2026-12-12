const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { isIPv4 } = require('node:net');
const { randomBytes, randomUUID } = require('node:crypto');
const { encrypt, decrypt } = require('./malSettings');

const directory = path.resolve(process.env.LOCAL_MODEL_SETTINGS_FOLDER || path.join(os.homedir(), '.local', 'share', 'nehli', 'local-model'));
const filename = path.join(directory, 'settings.enc');
const keyFile = path.join(directory, 'key');
const scope = 'local-model-settings';

function address(value) {
    if (typeof value !== 'string' || value.length > 300) return null;
    try {
        const url = new URL(value.trim());
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash ||
            !['/', '/v1', '/v1/'].includes(url.pathname)) return null;
        const host = url.hostname;
        if (host === 'localhost') url.hostname = '127.0.0.1';
        else if (host !== '[::1]') {
            if (!isIPv4(host)) return null;
            const [a, b] = host.split('.').map(Number);
            if (!(a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31))) return null;
        }
        return url.origin + '/v1';
    } catch { return null; }
}

function parse(body, current) {
    const url = address(body?.url);
    const model = typeof body?.model === 'string' ? body.model.trim() : '';
    const { apiKey = '', removeKey = false } = body || {};
    if (!url || !model || model.length > 200 || /[\x00-\x1f\x7f]/.test(model) ||
        typeof apiKey !== 'string' || !/^[!-~]{0,512}$/.test(apiKey) ||
        typeof removeKey !== 'boolean' || (removeKey && apiKey)) return null;
    return { url, model, apiKey: removeKey ? '' : apiKey || (current?.url === url ? current.apiKey : '') };
}

async function read() {
    let data;
    try { data = await fs.readFile(filename, 'utf8'); }
    catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
    }
    const key = await fs.readFile(keyFile);
    return decrypt(data, key, scope);
}

async function write(settings) {
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    try { await fs.writeFile(keyFile, randomBytes(32), { flag: 'wx', mode: 0o600 }); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
    const key = await fs.readFile(keyFile);
    const temporary = filename + '.' + randomUUID();
    try {
        await fs.writeFile(temporary, encrypt(settings, key, scope), { flag: 'wx', mode: 0o600 });
        await fs.rename(temporary, filename);
    } finally { await fs.unlink(temporary).catch(() => {}); }
}

async function complete(settings, messages, { maxTokens = 1800, timeout = 75_000, reasoningEffort } = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (settings.apiKey) headers.Authorization = 'Bearer ' + settings.apiKey;
    const response = await fetch(settings.url + '/chat/completions', {
        method: 'POST', headers, redirect: 'error', signal: AbortSignal.timeout(timeout),
        body: JSON.stringify({
            model: settings.model, stream: false, max_tokens: maxTokens, messages,
            ...(reasoningEffort && { reasoning_effort: reasoningEffort })
        })
    });
    if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw Object.assign(new Error('El modelo rechazó la petición.'), { status: response.status });
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
        size += chunk.length;
        if (size > 65536) throw new Error('Respuesta del modelo demasiado grande.');
        chunks.push(chunk);
    }
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const message = data.choices?.[0]?.message;
    if (!message) throw new Error('Respuesta del modelo incompleta.');
    return message.content;
}

async function test(settings) {
    try {
        await complete(settings, [{ role: 'user', content: 'Responde solo con la palabra OK.' }], { maxTokens: 96, timeout: 45_000 });
        return 204;
    } catch (error) {
        if (error.status) return error.status;
        throw error;
    }
}

module.exports = { parse, read, write, test, complete };
