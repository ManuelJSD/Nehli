const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

const file = path.resolve(process.env.ACTIVITY_LOG_FILE || path.join(os.homedir(), '.local', 'share', 'nehli', 'activity.jsonl'));
const maxBytes = 512 * 1024;
const requestErrors = new Map();
let warned = false;

function record(category, level, message, details = {}) {
    const line = JSON.stringify({ id: randomUUID(), at: new Date().toISOString(), category, level, message, ...details }) + '\n';
    try {
        fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
        if ((fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0) + Buffer.byteLength(line) > maxBytes) {
            fs.renameSync(file, file + '.previous');
        }
        fs.appendFileSync(file, line, { mode: 0o600 });
        warned = false;
        return true;
    } catch {
        if (!warned) console.error('No se pudo escribir el registro de Nehli.');
        warned = true;
        return false;
    }
}

async function readEntries() {
    const pages = await Promise.all([file, file + '.previous'].map(name =>
        fs.promises.readFile(name, 'utf8').catch(error => {
            if (error.code !== 'ENOENT') throw error;
            return '';
        })));
    return pages.flatMap(data => data.trim().split('\n').reverse().flatMap(line => {
        try { return [JSON.parse(line)]; } catch { return []; }
    }));
}

let imported;
async function importEvents(events) {
    imported ??= new Set((await readEntries()).filter(entry => ['pm2', 'system'].includes(entry.category)).map(entry => entry.id));
    for (const { key, category, at, level, message } of events.sort((a, b) => a.at - b.at)) {
        const digest = createHash('sha256').update(key).digest('hex').slice(0, 32);
        const id = digest.replace(/^(\w{8})(\w{4})(\w{4})(\w{4})(\w{12})$/, '$1-$2-$3-$4-$5');
        if (imported.has(id)) continue;
        if (record(category, level, message, { id, at: new Date(at).toISOString() })) {
            if (imported.size >= 4096) imported.delete(imported.keys().next().value);
            imported.add(id);
        }
    }
}

async function clear() {
    const entries = await readEntries();
    // Remember the already imported events so they are not brought back from their sources.
    imported ??= new Set(entries.filter(entry => ['pm2', 'system'].includes(entry.category)).map(entry => entry.id));
    await Promise.all([file, file + '.previous'].map(name => fs.promises.unlink(name).catch(error => {
        if (error.code !== 'ENOENT') throw error;
    })));
    return entries.length;
}

async function list({ category, level, before }) {
    const items = (await readEntries()).sort((a, b) => b.at.localeCompare(a.at));
    const start = before ? items.findIndex(item => item.id === before) + 1 : 0;
    const matches = items.slice(start).filter(item => (!category || item.category === category) && (!level || item.level === level));
    const entries = matches.slice(0, 40);
    return { entries, next: matches.length > entries.length ? entries.at(-1).id : null };
}

const auditAreas = new Set(['access', 'account-access', 'backups', 'local-model', 'mal', 'music-import', 'musica', 'preparation', 'video', 'auth']);
const methodNames = { POST: 'Acción', PATCH: 'Cambio', PUT: 'Actualización', DELETE: 'Eliminación' };
const auditMessages = {
    'PATCH /api/auth/accounts/:id/role': 'Se cambió el rol de una cuenta.',
    'PATCH /api/access/accounts/:id': 'Se actualizaron los permisos de una cuenta.',
    'PUT /api/access/settings': 'Se actualizaron las opciones de acceso.',
    'POST /api/access/scans/:kind': 'Se solicitó un escaneo de la biblioteca.',
    'DELETE /api/preparation/:id/copy': 'Se eliminó una copia preparada.',
    'POST /api/preparation/copies/watched': 'Se limpiaron copias de episodios vistos.',
    'POST /api/preparation/copies/:id/replacement': 'Se reemplazó un vídeo original.',
    'POST /api/preparation/copies/:id/restore': 'Se restauró un vídeo original.',
    'POST /api/backups/restore': 'Se restauró un respaldo.',
    'POST /api/backups/export': 'Se exportó un respaldo.'
};
const auxiliaryRoutes = new Set(['/preview', '/settings/test', '/test', '/login', '/logout', '/register']);

function observe(req, res, next) {
    // Capture only the fixed API mount, never query strings, bodies, headers or error text.
    const area = /^\/api\/([a-z-]+)(?:\/|\?|$)/.exec(req.path)?.[1];
    if (!area || area === 'health' || area === 'activity') return next();
    res.once('finish', () => {
        const route = Array.isArray(req.route?.path) ? req.route.path.find(value => typeof value === 'string') : req.route?.path;
        const endpoint = typeof route === 'string' ? '/api/' + area + (route === '/' ? '' : route) : '/api/' + area;
        const status = res.statusCode;
        if (status >= 500) {
            const key = req.method + ' ' + endpoint + ' ' + status;
            const now = Date.now();
            if (now - (requestErrors.get(key) || 0) >= 60_000) {
                if (requestErrors.size >= 256) requestErrors.delete(requestErrors.keys().next().value);
                requestErrors.set(key, now);
                record('nehli', 'error', 'Error al atender una petición.', { endpoint, method: req.method, status });
            }
        }
        if (status < 200 || status >= 300 || req.user?.role !== 'admin' || !methodNames[req.method] ||
            !auditAreas.has(area) || auxiliaryRoutes.has(route) ||
            (area === 'auth' && route !== '/accounts/:id/role')) return;
        const target = ['access', 'auth'].includes(area) && /^\d+$/.test(req.params?.id ?? '') ? Number(req.params.id) : undefined;
        const message = auditMessages[req.method + ' ' + endpoint] ?? methodNames[req.method] + ' de administración.';
        record('admin', 'info', message, {
            actor: String(req.user.username ?? '').slice(0, 100), actorId: Number(req.user.id), target, endpoint, method: req.method, status
        });
    });
    next();
}

module.exports = { record, list, clear, observe, importEvents };
