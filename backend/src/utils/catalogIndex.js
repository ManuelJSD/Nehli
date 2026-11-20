const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const directory = process.env.CATALOG_INDEX_FOLDER || path.join(os.homedir(), '.cache', 'nehli-index');

function indexStore(kind, root) {
    const file = path.join(directory, kind + '-' + createHash('sha256').update(root).digest('hex') + '.json');
    return {
        async read() {
            try {
                const data = JSON.parse(await fs.readFile(file, 'utf8'));
                if (data.version === 1) return data;
            } catch {}
        },
        async write(value) {
            const temp = file + '.' + randomUUID();
            try {
                await fs.mkdir(directory, { recursive: true, mode: 0o700 });
                await fs.writeFile(temp, JSON.stringify({ version: 1, ...value }), { mode: 0o600, flag: 'wx' });
                await fs.rename(temp, file);
            } catch (error) {
                console.warn('No se pudo guardar el índice de ' + kind + ':', error.code || error.name);
            } finally { await fs.unlink(temp).catch(() => {}); }
        }
    };
}

module.exports = { indexStore };
