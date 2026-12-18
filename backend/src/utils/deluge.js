const { isIPv4 } = require('node:net');
const { createHash } = require('node:crypto');

const torrentFields = ['name', 'state', 'progress', 'download_payload_rate', 'upload_payload_rate', 'total_size'];
const maxResponse = 2 * 1024 * 1024;
let session;

function fail(status, message) {
    return Object.assign(new Error(message), { status });
}

function endpoint(value) {
    if (typeof value !== 'string' || value.length > 500) return null;
    try {
        const url = new URL(value.trim());
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) return null;
        if (url.hostname === 'localhost') url.hostname = '127.0.0.1';
        if (url.hostname !== '[::1]') {
            if (!isIPv4(url.hostname)) return null;
            const [a, b] = url.hostname.split('.').map(Number);
            if (!(a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31))) return null;
        }
        url.pathname = (url.pathname.replace(/\/+$/, '').replace(/\/json$/, '') || '') + '/json';
        return url.href;
    } catch { return null; }
}

function magnet(value) {
    if (typeof value !== 'string' || value.length > 8192) return null;
    const link = value.trim();
    if (!/^magnet:\?/i.test(link) || /[\x00-\x20\x7f]/.test(link)) return null;
    const params = new URLSearchParams(link.slice(8));
    return params.getAll('xt').some(token => /^urn:btih:(?:[a-f0-9]{40}|[a-z2-7]{32})$/i.test(token)) ? link : null;
}

async function rpc(url, method, params, cookie) {
    try {
        const response = await fetch(url, {
            method: 'POST', redirect: 'error', signal: AbortSignal.timeout(7000),
            headers: { 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }) },
            body: JSON.stringify({ id: 1, method, params })
        });
        if (!response.ok || !response.body) {
            await response.body?.cancel();
            throw fail(502, 'Deluge Web devolvió una respuesta HTTP inesperada.');
        }
        let size = 0;
        const buffers = [];
        for await (const chunk of response.body) {
            size += chunk.length;
            if (size > maxResponse) throw fail(502, 'La respuesta de Deluge es demasiado grande.');
            buffers.push(Buffer.from(chunk));
        }
        const json = JSON.parse(Buffer.concat(buffers).toString());
        if (!json || json.id !== 1 || !Object.hasOwn(json, 'result')) throw fail(502, 'La dirección no devolvió una respuesta de Deluge Web.');
        if (json.error) {
            if (json.error.code === 1) throw fail(409, 'La sesión de Deluge Web ha caducado o no tiene acceso.');
            throw fail(502, 'Deluge rechazó la operación.');
        }
        const nextCookie = response.headers.getSetCookie().map(value => value.split(';', 1)[0])
            .find(value => /^_session_id=[a-f0-9]+$/i.test(value));
        return { result: json.result, cookie: nextCookie };
    } catch (error) {
        if (error.status) throw error;
        throw fail(502, 'No se pudo contactar con Deluge Web. Comprueba la dirección y que el servicio esté activo.');
    }
}

async function authenticate({ url, password }) {
    const { result, cookie } = await rpc(url, 'auth.login', [password]);
    if (result !== true || !cookie) throw fail(422, 'Deluge Web no aceptó la contraseña.');
    return cookie;
}

async function test(settings) {
    // Always check the supplied credentials, even when a session is already cached.
    const cookie = await authenticate(settings);
    if ((await rpc(settings.url, 'web.connected', [], cookie)).result !== true) {
        throw fail(409, 'Deluge Web responde, pero no está conectado al daemon. Conéctalo desde el gestor de conexiones de Deluge.');
    }
    const key = createHash('sha256').update(JSON.stringify([settings.url, settings.password])).digest('hex');
    session = { key, cookie: Promise.resolve(cookie), expires: Date.now() + 5 * 60_000 };
}

async function operation(settings, method, params) {
    const key = createHash('sha256').update(JSON.stringify([settings.url, settings.password])).digest('hex');
    if (session?.key !== key || session.expires <= Date.now()) {
        session = { key, cookie: authenticate(settings), expires: Date.now() + 5 * 60_000 };
    }
    const current = session;
    try {
        const cookie = await current.cookie;
        if ((await rpc(settings.url, 'web.connected', [], cookie)).result !== true) {
            throw fail(409, 'Deluge Web está desconectado del daemon.');
        }
        return (await rpc(settings.url, method, params, cookie)).result;
    } catch (error) {
        if (session === current) session = undefined;
        throw error;
    }
}

async function list(settings) {
    const result = await operation(settings, 'web.update_ui', [torrentFields, {}]);
    if (!result?.torrents || typeof result.torrents !== 'object' || Array.isArray(result.torrents)) {
        throw fail(502, 'No se pudo obtener la lista de descargas de Deluge.');
    }
    const positive = value => Number.isFinite(value) ? Math.max(0, value) : 0;
    return Object.entries(result.torrents).map(([id, entry]) => ({
        id, name: String(entry?.name || id).slice(0, 500), state: String(entry?.state || '').slice(0, 30),
        progress: Math.min(100, positive(entry?.progress)), downloadRate: positive(entry?.download_payload_rate),
        uploadRate: positive(entry?.upload_payload_rate), size: positive(entry?.total_size)
    })).sort((a, b) => a.name.localeCompare(b.name, 'es', { numeric: true }));
}

function destinationOptions(directory) {
    return directory ? { move_completed: true, move_completed_path: directory } : {};
}

async function add(settings, link, directory) {
    const id = await operation(settings, 'core.add_torrent_magnet', [link, destinationOptions(directory)]);
    if (typeof id !== 'string' || !id) throw fail(409, 'Deluge no añadió el magnet. Comprueba si ya está en la lista.');
    return id;
}

async function addTorrent(settings, bytes, directory) {
    const id = await operation(settings, 'core.add_torrent_file', ['archivo.torrent', bytes.toString('base64'), destinationOptions(directory)]);
    if (typeof id !== 'string' || !id) throw fail(409, 'Deluge no añadió el archivo. Comprueba si es válido o ya está en la lista.');
    return id;
}

async function setPaused(settings, id, paused) {
    await operation(settings, paused ? 'core.pause_torrents' : 'core.resume_torrents', [[id]]);
}

async function remove(settings, id, removeData) {
    const removed = await operation(settings, 'core.remove_torrent', [id, removeData]);
    if (removed !== true) throw fail(409, 'Deluge no pudo eliminar el torrent.');
}

module.exports = { endpoint, magnet, test, list, add, addTorrent, setPaused, remove, fail };
