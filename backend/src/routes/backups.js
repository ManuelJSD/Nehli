const express = require('express');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const { createHash } = require('node:crypto');
const session = require('../middleware/session');
const admin = require('../middleware/rol')(['admin']);
const { sequelize } = require('../config/mysql');
const overrides = require('../utils/metadataOverrides');
const { writeDatabaseDump } = require('../utils/databaseBackup');
const tables = {
    accounts: require('../models/cuentas'),
    policies: require('../models/accountPolicy'),
    musicAccess: require('../models/musicAccess'),
    progress: require('../models/watchProgress'),
    preferences: require('../models/trackPreferences'),
    music: require('../models/musicCollection'),
    viewing: require('../models/viewingPreference')
};

const router = express.Router();
router.use(session, admin, express.json({ type: 'application/vnd.nehli.backup+json', limit: '24mb' }), (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
});

function verifyPassword(req) {
    return typeof req.body?.password === 'string' && req.body.password.length <= 128 && bcrypt.compare(req.body.password, req.user.password);
}

const passwordLimiter = rateLimit({ windowMs: 15 * 60_000, max: 10, standardHeaders: true, legacyHeaders: false });

router.post('/export', passwordLimiter, async (req, res, next) => {
    try {
        if (!await verifyPassword(req)) return res.sendStatus(403);
        const data = await sequelize.transaction(async transaction => Object.fromEntries(await Promise.all(
            Object.entries(tables).map(async ([key, model]) => {
                const rows = await model.findAll({ raw: true, transaction });
                for (const field of Object.keys(model.rawAttributes)) {
                    if (model.rawAttributes[field].type.key !== 'JSON') continue;
                    for (const row of rows) {
                        if (typeof row[field] === 'string') row[field] = JSON.parse(row[field]);
                    }
                }
                return [key, rows];
            })
        )));
        const backup = { format: 'nehli-backup', version: 1, data, overrides: await overrides.exportOverrides() };
        const json = JSON.stringify(backup);
        if (Buffer.byteLength(json) > 23 * 1024 * 1024) return res.status(413).json({ error: 'La copia supera el límite de 23 MiB.' });
        res.attachment('nehli-backup-' + new Date().toISOString().slice(0, 10) + '.json').type('json').send(json);
    } catch (error) { next(error); }
});

router.post('/database', passwordLimiter, async (req, res, next) => {
    try {
        if (!await verifyPassword(req)) return res.sendStatus(403);
        const filename = 'nehli-base-de-datos-' + new Date().toISOString().slice(0, 10) + '.sql';
        res.attachment(filename).type('application/sql');
        const write = chunk => {
            if (res.destroyed) return Promise.reject(new Error('El cliente cerró la conexión.'));
            if (res.write(chunk)) return Promise.resolve();
            return new Promise((resolve, reject) => {
                const done = () => { cleanup(); resolve(); };
                const closed = () => { cleanup(); reject(new Error('El cliente cerró la conexión.')); };
                const cleanup = () => { res.off('drain', done); res.off('close', closed); };
                res.once('drain', done);
                res.once('close', closed);
            });
        };
        try {
            await writeDatabaseDump(sequelize, write);
            res.end();
        } catch (error) {
            if (!res.headersSent) {
                res.removeHeader('Content-Disposition');
                res.removeHeader('Content-Type');
                throw error;
            }
            res.destroy();
        }
    } catch (error) { next(error); }
});

const object = value => value && typeof value === 'object' && !Array.isArray(value);
function inspect(backup) {
    if (backup?.format !== 'nehli-backup' || backup.version !== 1 || !object(backup.data) || !object(backup.overrides)) return;
    const counts = {};
    for (const [key, model] of Object.entries(tables)) {
        const rows = key === 'viewing' ? backup.data[key] ?? [] : backup.data[key];
        if (!Array.isArray(rows) || rows.length > 100000 ||
            rows.some(row => !object(row) || !model.primaryKeyAttributes.every(field => Object.hasOwn(row, field)) ||
                Object.keys(row).some(field => !Object.hasOwn(model.rawAttributes, field)))) return;
        counts[key] = rows.length;
    }
    if (backup.data.accounts.some(row => !Number.isSafeInteger(row.id) || row.id <= 0 ||
        typeof row.username !== 'string' || typeof row.email !== 'string' ||
        !['user', 'admin'].includes(row.role) || !/^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(row.password))) return;
    const entries = Object.entries(backup.overrides);
    if (entries.some(([name, value]) => !/^[a-f0-9]{64}\.json$/.test(name) || !object(value) ||
        (value.image !== undefined && !overrides.decodeImage(value.image)) ||
        (value.match?.coverUrl !== undefined && !/^https:\/\/(?:cdn\.myanimelist\.net|s\d+\.anilist\.co)\//.test(value.match.coverUrl)))) return;
    return { counts: { ...counts, overrides: entries.length }, checksum: createHash('sha256').update(JSON.stringify(backup)).digest('hex') };
}

function findConflict(incoming, existing, actor) {
    const ids = new Map();
    const names = new Set();
    const emails = new Set();
    for (const row of incoming) {
        const name = row.username.toLowerCase();
        const email = row.email.toLowerCase();
        if (ids.has(row.id) || names.has(name) || emails.has(email)) return true;
        if (row.id === actor.id && (name !== actor.username.toLowerCase() || row.role !== 'admin')) return true;
        ids.set(row.id, { name, email });
        names.add(name);
        emails.add(email);
    }
    return existing.some(row => {
        const saved = ids.get(row.id);
        const username = row.username.toLowerCase();
        const email = row.email.toLowerCase();
        return saved ? saved.name !== username || saved.email !== email : names.has(username) || emails.has(email);
    });
}

router.post('/preview', async (req, res, next) => {
    try {
        const summary = inspect(req.body?.backup);
        if (!summary) return res.status(400).json({ error: 'Copia inválida o incompatible.' });
        const accounts = await tables.accounts.findAll({ attributes: ['id', 'username', 'email'], raw: true });
        const replacements = Object.fromEntries(await Promise.all(Object.entries(tables).map(async ([key, model]) => {
            const fields = model.primaryKeyAttributes;
            const existing = await model.findAll({ attributes: fields, raw: true });
            const identity = row => JSON.stringify(fields.map(field => String(row[field])));
            const keys = new Set(existing.map(identity));
            return [key, (req.body.backup.data[key] ?? []).filter(row => keys.has(identity(row))).length];
        })));
        const currentOverrides = await overrides.exportOverrides();
        replacements.overrides = Object.keys(req.body.backup.overrides).filter(name => Object.hasOwn(currentOverrides, name)).length;
        res.json({ ...summary, replacements, conflict: findConflict(req.body.backup.data.accounts, accounts, req.user) });
    } catch (error) { next(error); }
});

let restoring = false;
router.post('/restore', passwordLimiter, async (req, res, next) => {
    try {
        if (!await verifyPassword(req)) return res.sendStatus(403);
        const { backup, checksum } = req.body;
        const summary = inspect(backup);
        if (!summary || summary.checksum !== checksum) return res.status(400).json({ error: 'Revisa la copia antes de restaurarla.' });
        if (restoring) return res.sendStatus(409);
        restoring = true;
        let undo;
        try {
            await sequelize.transaction(async transaction => {
                const accounts = await tables.accounts.findAll({ raw: true, transaction, lock: transaction.LOCK.UPDATE });
                if (findConflict(backup.data.accounts, accounts, req.user)) {
                    throw Object.assign(new Error('Hay cuentas que entran en conflicto con la copia.'), { status: 409 });
                }
                for (const [key, model] of Object.entries(tables)) {
                    for (const row of backup.data[key] ?? []) await model.upsert(row, { transaction });
                }
                undo = await overrides.restoreOverrides(backup.overrides);
            });
        } catch (error) {
            if (undo) await undo();
            throw error;
        } finally { restoring = false; }
        res.sendStatus(204);
    } catch (error) {
        if (error.status === 409) return res.status(409).json({ error: error.message });
        next(error);
    }
});

module.exports = router;
