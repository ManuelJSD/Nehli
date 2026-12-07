const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

function loadModule(filename, dependencies, extra = {}) {
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(require.resolve(filename), 'utf8'), {
        module, URL, URLSearchParams, AbortSignal, Buffer, process, ...extra,
        require: name => Object.hasOwn(dependencies, name) ? dependencies[name] : require(name)
    });
    return module.exports;
}

test('discovery and catalogue lookups use MyAnimeList IDs and metadata', async () => {
    const calls = [];
    const anime = {
        id: 123, title: 'Frieren', alternative_titles: { en: 'Beyond Journey’s End' },
        start_date: '2023-10-01', synopsis: 'Sinopsis', genres: [{ id: 10, name: 'Fantasy' }],
        mean: 9.2, main_picture: { medium: 'https://cdn.myanimelist.net/images/anime/test.jpg' }
    };
    const mal = loadModule('../utils/mal', { '../models/malConnection': {}, '../config/mysql': {}, './malSettings': { read: () => ({ id: 'fixture' }) } }, {
        process: { env: { MAL_CLIENT_ID: 'fixture' } },
        async fetch(url, options) {
            assert.equal(url.origin, 'https://api.myanimelist.net');
            assert.equal(options.headers['X-MAL-CLIENT-ID'], 'fixture');
            calls.push(url);
            return Response.json(url.pathname === '/v2/anime/123' ? anime : { data: [{ node: anime }] });
        }
    });
    assert.equal((await mal.catalogSearch('Frieren'))[0].titles[1], 'Beyond Journey’s End');
    assert.equal((await mal.catalogDetail(123)).provider, 'mal');
    assert.equal((await mal.discover({ kind: 'season', year: 2023, season: 'fall' })).items[0].mean, 9.2);
    assert.equal(calls.at(-1).pathname, '/v2/anime/season/2023/fall');
    assert.equal((await mal.discover({ kind: 'genre', genre: 10, page: 1 })).items[0].id, 123);
    assert.equal((await mal.discover({ kind: 'genre', genre: 8, page: 1 })).items.length, 0);
    assert.equal(calls.filter(url => url.pathname === '/v2/anime/ranking').length, 1);
});

test('legacy matches retain the title as a hint without reusing the old ID or cover', async () => {
    const old = {
        title: 'Título editado', synopsis: 'Sinopsis manual',
        match: { id: 999, title: 'Frieren', year: 2023, coverUrl: 'https://s1.anilist.co/old.jpg' }
    };
    const searches = [];
    const cacheReads = [];
    const thumbnail = loadModule('../controllers/thumbnail', {
        'node:fs/promises': { realpath: async () => { throw new Error('No directory'); } },
        './video': { onCatalogRefresh() {} },
        '../utils/metadataCache': {
            read: async (_format, key) => { cacheReads.push(key); },
            write: async () => {}
        },
        '../utils/metadataOverrides': { read: async () => old },
        '../utils/mal': {
            clientId: () => 'fixture',
            catalogSearch: async query => {
                searches.push(query);
                return query === 'Frieren' ? [{
                    id: 123, provider: 'mal', titles: ['Frieren'], year: 2023,
                    rating: 9.2, coverUrl: 'https://cdn.myanimelist.net/new.jpg'
                }] : [];
            }
        }
    });
    async function route(handler) {
        let result;
        await handler({ query: { category: 'Anime', title: 'Carpeta original' } }, {
            set() { return this; },
            json(body) { result = body; }
        }, error => { throw error; });
        return result;
    }
    const info = await route(thumbnail.getInfo);
    assert.equal(info.title, 'Título editado');
    assert.equal(info.synopsis, 'Sinopsis manual');
    assert.equal(info.coverUrl, 'https://cdn.myanimelist.net/new.jpg');
    assert.equal(info.provider, 'mal');
    assert.ok(searches.includes('Frieren'));
    assert.ok(cacheReads.every(key => JSON.parse(key)[0] === 'mal-v1'));
    const editor = await route(thumbnail.getEditor);
    assert.equal(editor.match, undefined);
    assert.equal(editor.previousAnimeTitle, 'Frieren');
});


test('administrator settings are verified, masked and persist encrypted across reloads', async t => {
    const path = require('node:path');
    const folder = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'nehli-test-mal-'));
    t.after(() => {
        for (const name of ['key', 'settings.enc']) {
            const file = path.join(folder, name);
            if (fs.existsSync(file)) fs.unlinkSync(file);
        }
        fs.rmdirSync(folder);
    });
    const extra = { process: { env: { MAL_SETTINGS_FOLDER: folder } } };
    const settings = loadModule('../utils/malSettings', {}, extra);
    const handlers = new Map();
    const router = { use() {} };
    for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
        router[method] = (route, ...middleware) => handlers.set(method + ' ' + route, middleware);
    }
    const admin = require('../middleware/rol')(['admin']);
    const checked = [];
    loadModule('../routes/mal', {
        express: { Router: () => router },
        'express-rate-limit': { rateLimit: () => (_req, _res, next) => next() },
        '../middleware/session': (_req, _res, next) => next(),
        '../middleware/rol': () => admin,
        '../utils/malSettings': settings,
        '../models/malConnection': {},
        '../utils/mal': {
            async verifyClient(id) {
                checked.push(id);
                if (id === 'invalid') throw Object.assign(new Error('Unauthorized'), { status: 401 });
            }
        }
    });
    async function request(route, role = 'admin', body) {
        const [guard, ...rest] = handlers.get(route);
        const req = { user: { id: 1, role }, body };
        const res = {
            code: 200, status(code) { this.code = code; return this; },
            sendStatus(code) { this.code = code; },
            json(body) { this.body = JSON.parse(JSON.stringify(body)); }
        };
        let allowed = false;
        guard(req, res, () => { allowed = true; });
        if (allowed) await rest.at(-1)(req, res, error => { throw error; });
        return res;
    }
    const redirectUri = 'http://192.168.1.12/nehli/anime/seguimiento';
    const credentials = { clientId: 'private-test-id', clientSecret: 'private-test-secret', redirectUri };
    assert.equal((await request('put /settings', 'user', credentials)).code, 403);
    assert.equal((await request('get /settings', 'user')).code, 403);
    assert.equal((await request('post /settings/test', 'user', credentials)).code, 403);
    assert.deepEqual(checked, []);
    assert.equal((await request('put /settings', 'admin', { ...credentials, clientId: 'invalid' })).code, 422);
    assert.equal(settings.read().id, undefined);
    assert.equal((await request('post /settings/test', 'admin', credentials)).code, 204);
    assert.equal(settings.read().id, undefined);
    const result = await request('put /settings', 'admin', credentials);
    assert.deepEqual(result.body, { clientConfigured: true, secretConfigured: true, redirectUri, reconnect: false });
    const ciphertext = fs.readFileSync(path.join(folder, 'settings.enc'), 'utf8');
    assert.ok(!ciphertext.includes(credentials.clientId) && !ciphertext.includes(credentials.clientSecret));
    const reopened = loadModule('../utils/malSettings', {}, extra);
    assert.equal(reopened.read().secret, credentials.clientSecret);
    assert.equal((await request('put /settings', 'admin', { redirectUri })).body.secretConfigured, true);
    assert.equal((await request('put /settings', 'admin', { redirectUri, clientId: 'new-id' })).body.reconnect, true);
    assert.equal(settings.read().secret, undefined);
});
