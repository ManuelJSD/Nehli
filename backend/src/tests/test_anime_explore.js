const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');
const explore = require('../utils/animeExplore');

function loadModule(filename, dependencies, extra = {}) {
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(require.resolve(filename), 'utf8'), {
        module, URL, URLSearchParams, AbortSignal, Buffer, process, ...extra,
        require: name => Object.hasOwn(dependencies, name) ? dependencies[name] : require(name)
    });
    return module.exports;
}

function anime(id, extra = {}) {
    return {
        id, title: 'Anime ' + id, genreIds: [], studios: [], format: 'tv', episodes: 12,
        episodeDuration: 1440, mean: 7, year: '2024', members: 1000, popularity: 1000,
        airingStatus: 'finished_airing', source: 'manga', rating: 'pg_13', season: 'winter', ...extra
    };
}

function baseFilters(extra = {}) {
    return { from: 2024, to: 2024, ...extra };
}

test('parseExploreFilters normalizes defaults, ranges and new filters', () => {
    const parsed = explore.parseExploreFilters(baseFilters(), 2026);
    assert.equal(parsed.from, 2024);
    assert.equal(parsed.sort, 'popular');
    assert.equal(parsed.hideDismissed, true);
    assert.equal(parsed.minEpisodes, 0);
    assert.equal(parsed.maxScore, 0);
    assert.deepEqual(parsed.excludeIds, []);
    const extended = explore.parseExploreFilters(baseFilters({
        minEpisodes: 12, maxEpisodes: 24, maxMinutes: 600, minScore: 7.5, maxScore: 9.2,
        season: 'fall', source: 'original', rating: 'pg_13', minMembers: 1000, maxMembers: 90000,
        excludeFormats: ['ova', 'special'], hideDismissed: false, sort: 'duration_asc', seed: 7,
        excludeIds: [3, 3, 4], limit: 24, offset: 24, maxEpisodesNull: null
    }), 2026);
    assert.equal(extended.minScore, 7.5);
    assert.equal(extended.maxScore, 9.2);
    assert.equal(extended.season, 'fall');
    assert.equal(extended.source, 'original');
    assert.deepEqual(extended.excludeFormats, ['ova', 'special']);
    assert.deepEqual(extended.excludeIds, [3, 4]);
    assert.equal(extended.hideDismissed, false);
    assert.equal(explore.parseExploreFilters(baseFilters({ q: '  Frieren  ' }), 2026).q, 'Frieren');
    assert.equal(explore.parseExploreFilters(baseFilters({ q: 42 }), 2026), null);
    assert.equal(explore.parseExploreFilters(baseFilters({ q: 'a'.repeat(101) }), 2026), null);
    assert.equal(explore.parseExploreFilters(baseFilters({ maxEpisodes: null, minEpisodes: null }), 2026).maxEpisodes, 0);
    assert.equal(explore.parseExploreFilters(baseFilters({ from: 2010, to: 2020 }), 2026), null);
    assert.equal(explore.parseExploreFilters(baseFilters({ from: 2024, to: 2024, sort: 'unknown' }), 2026), null);
    assert.equal(explore.parseExploreFilters(baseFilters({ season: 'monsoon' }), 2026), null);
    assert.equal(explore.parseExploreFilters(baseFilters({ source: 'radio' }), 2026), null);
    assert.equal(explore.parseExploreFilters(baseFilters({ minScore: 8, maxScore: 7 }), 2026), null);
    assert.equal(explore.parseExploreFilters(baseFilters({ minEpisodes: 20, maxEpisodes: 10 }), 2026), null);
    assert.equal(explore.parseExploreFilters(baseFilters({ allListed: true, draw: false }), 2026), null);
    assert.equal(explore.parseExploreFilters(baseFilters({ allListed: true, draw: true, list: '' }), 2026), null);
    assert.equal(explore.parseExploreFilters(baseFilters({ allListed: true, draw: true, list: 'watching' }), 2026).allListed, true);
    assert.equal(explore.parseExploreFilters(baseFilters({ allPending: true, draw: true, list: 'plan_to_watch' }), 2026).allListed, true);
    assert.equal(explore.parseExploreFilters(baseFilters({ excludeIds: Array.from({ length: 501 }, (_, i) => i + 1) }), 2026), null);
});

test('normalizeViewName trims valid names and rejects unsafe ones', () => {
    assert.equal(explore.normalizeViewName('  Joyas ocultas  '), 'Joyas ocultas');
    assert.equal(explore.normalizeViewName('   '), null);
    assert.equal(explore.normalizeViewName('a'.repeat(61)), null);
    assert.equal(explore.normalizeViewName('con/barras'), null);
    assert.equal(explore.normalizeViewName(42), null);
});

test('matchesFilters applies new filters, list state and dismissals', () => {
    const filters = explore.parseExploreFilters(baseFilters({
        minEpisodes: 12, maxEpisodes: 24, maxMinutes: 480, minScore: 7, maxScore: 9,
        season: 'fall', source: 'original', rating: 'pg_13', minMembers: 500, maxMembers: 5000,
        excludeFormats: ['movie'], include: [1], exclude: [4], hideDismissed: true
    }), 2026);
    const good = anime(1, { genreIds: [1, 2], format: 'tv', episodes: 12, episodeDuration: 1440, mean: 8.2, members: 1000,
        season: 'fall', source: 'original', rating: 'pg_13' });
    const context = { trackedStatus: 'plan_to_watch', dismissed: new Set() };
    assert.equal(explore.matchesFilters(good, filters, context), true);
    assert.equal(explore.matchesFilters({ ...good, genreIds: [1, 4] }, filters, context), false);
    assert.equal(explore.matchesFilters({ ...good, season: 'winter' }, filters, context), false);
    assert.equal(explore.matchesFilters({ ...good, source: 'manga' }, filters, context), false);
    assert.equal(explore.matchesFilters({ ...good, rating: 'r' }, filters, context), false);
    assert.equal(explore.matchesFilters({ ...good, episodes: 10 }, filters, context), false);
    assert.equal(explore.matchesFilters({ ...good, episodes: 25 }, filters, context), false);
    assert.equal(explore.matchesFilters({ ...good, members: 300 }, filters, context), false);
    assert.equal(explore.matchesFilters({ ...good, members: 9000 }, filters, context), false);
    const maxMembersOnly = explore.parseExploreFilters(baseFilters({ maxMembers: 5000 }), 2026);
    assert.equal(explore.matchesFilters({ ...good, members: 0 }, maxMembersOnly, { dismissed: new Set() }), true);
    assert.equal(explore.matchesFilters({ ...good, members: undefined, popularity: 0 }, maxMembersOnly, { dismissed: new Set() }), true);
    assert.equal(explore.matchesFilters({ ...good, mean: 9.5 }, filters, context), false);
    assert.equal(explore.matchesFilters({ ...good, mean: null }, filters, context), false);
    assert.equal(explore.matchesFilters({ ...good, format: 'movie' }, filters, context), false);
    assert.equal(explore.matchesFilters(good, filters, { ...context, dismissed: new Set([1]) }), false);
    const listOnly = explore.parseExploreFilters(baseFilters({ list: 'unseen' }), 2026);
    assert.equal(explore.matchesFilters(good, listOnly, { trackedStatus: 'completed', dismissed: new Set() }), false);
    assert.equal(explore.matchesFilters(good, listOnly, { trackedStatus: 'watching', dismissed: new Set() }), true);
    const anyMatch = explore.parseExploreFilters(baseFilters({ include: [1, 5], match: 'any' }), 2026);
    assert.equal(explore.matchesFilters(good, anyMatch, { dismissed: new Set() }), true);
    const yearRange = explore.parseExploreFilters(baseFilters({ from: 2020, to: 2021 }), 2026);
    const outside = anime(2, { year: '2015' });
    assert.equal(explore.matchesFilters(outside, yearRange, { dismissed: new Set() }), false);
    assert.equal(explore.matchesFilters(outside, yearRange, { dismissed: new Set(), ignoreYears: true }), true);
    assert.equal(explore.matchesFilters({ ...outside, year: '' }, yearRange, { dismissed: new Set() }), true);
});

test('sortItems supports every ordering with stable ties and seeded random', () => {
    const items = [
        anime(1, { year: '2010', episodes: 24, episodeDuration: 1440, mean: 8, title: 'Zeta' }),
        anime(2, { year: '2024', episodes: 12, episodeDuration: 1200, mean: 9, title: 'alfa' }),
        anime(3, { year: '', episodes: 0, episodeDuration: 0, mean: null, title: 'Beta' }),
        anime(4, { year: '2020', episodes: 100, episodeDuration: 1500, mean: 7, title: 'Nab' })
    ];
    assert.deepEqual(explore.sortItems(items, 'score').map(i => i.id), [2, 1, 4, 3]);
    assert.deepEqual(explore.sortItems(items, 'score_asc').map(i => i.id), [4, 1, 2, 3]);
    assert.deepEqual(explore.sortItems(items, 'newest').map(i => i.id), [2, 4, 1, 3]);
    assert.deepEqual(explore.sortItems(items, 'oldest').map(i => i.id), [1, 4, 2, 3]);
    assert.deepEqual(explore.sortItems(items, 'episodes').map(i => i.id), [4, 1, 2, 3]);
    assert.deepEqual(explore.sortItems(items, 'episodes_asc').map(i => i.id), [2, 1, 4, 3]);
    assert.deepEqual(explore.sortItems(items, 'duration').map(i => i.id), [4, 1, 2, 3]);
    assert.deepEqual(explore.sortItems(items, 'duration_asc').map(i => i.id), [2, 1, 4, 3]);
    assert.deepEqual(explore.sortItems(items, 'title').map(i => i.id), [2, 3, 4, 1]);
    assert.deepEqual(explore.sortItems(items, 'random', 42).map(i => i.id), explore.sortItems(items, 'random', 42).map(i => i.id));
    assert.deepEqual([...explore.sortItems(items, 'random', 42)].map(i => i.id).sort(), [1, 2, 3, 4]);
});

test('paginate and pickWeighted behave deterministically', () => {
    const items = [1, 2, 3, 4, 5];
    assert.deepEqual(explore.paginate(items, 2, 2), { items: [3, 4], total: 5, more: true });
    assert.deepEqual(explore.paginate(items, 2, 4), { items: [5], total: 5, more: false });
    assert.deepEqual(explore.paginate(items), { items, total: 5, more: false });
    const pool = [anime(1, { mean: 9 }), anime(2, { mean: 5 })];
    assert.equal(explore.pickWeighted(pool, false, () => 0.99).id, 2);
    assert.equal(explore.pickWeighted(pool, true, () => 0.5).id, 1);
    assert.equal(explore.pickWeighted([], true, () => 0.5), undefined);
});

test('animeResults maps source, rating, season, members and broadcast', async () => {
    const mal = loadModule('../utils/mal', { '../models/malConnection': {}, '../config/mysql': {}, './malSettings': { read: () => ({ id: 'fixture' }) } }, {
        process: { env: { MAL_CLIENT_ID: 'fixture' } },
        async fetch(url) {
            assert.match(url.searchParams.get('fields'), /source,rating,broadcast/);
            assert.ok(url.searchParams.get('fields').split(',').includes('num_list_users'));
            assert.ok(!url.searchParams.get('fields').split(',').includes('anime_num_list_users'));
            return Response.json({ data: [{ node: {
                id: 5, title: 'Temporada', start_date: '2024-04-05', media_type: 'tv', num_episodes: 12,
                average_episode_duration: 1420, mean: 8.1, num_list_users: 12345,
                source: 'manga', rating: 'pg_13', status: 'finished_airing',
                broadcast: { day_of_the_week: 'sunday', start_time: '23:00' },
                genres: [{ id: 1, name: 'Action' }], studios: [{ id: 2, name: 'Estudio' }]
            } }] });
        }
    });
    const { items } = await mal.discover({ kind: 'season', year: 2024, season: 'spring' });
    assert.equal(items[0].source, 'manga');
    assert.equal(items[0].rating, 'pg_13');
    assert.equal(items[0].season, 'spring');
    assert.equal(items[0].members, 12345);
    assert.equal(items[0].popularity, 12345);
    assert.deepEqual({ ...items[0].broadcast }, { day: 'sunday', time: '23:00' });
});

function routeHarness(options = {}) {
    const router = { use() {}, get() {}, put() {}, patch() {}, delete() {} };
    let explore;
    let related;
    router.post = (path, ...handlers) => { if (path === '/explore') explore = handlers.at(-1); };
    router.get = (path, ...handlers) => { if (path === '/related/:id') related = handlers.at(-1); };
    const calls = [];
    const mal = {
        clientId: () => 'fixture',
        oauthConfig: () => ({}),
        accessToken: async () => options.token === undefined ? null : options.token,
        userAnimeList: async () => options.tracked || new Map(),
        discover: async ({ year, season }) => {
            calls.push(year + ':' + season);
            return options.discover ? options.discover(year, season) : { items: [] };
        },
        statuses: new Set(['watching', 'completed', 'on_hold', 'dropped', 'plan_to_watch']),
        search: async (...args) => options.search ? options.search(...args) : { items: [], more: false },
        relatedAnime: async (...args) => options.relatedAnime ? options.relatedAnime(...args) : [],
        suggestions: async () => ({ items: [], more: false }),
        forYou: async () => ({ sequels: [], recommendations: [], incomplete: false }),
        statistics: async () => ({}),
        calendar: async () => [],
        update: async () => ({}),
        episodeProgress: async () => null,
        episodeDetails: async () => ({}),
        catalogSearch: async () => [],
        catalogDetail: async () => ({}),
        franchise: async () => ({}),
        status: () => ({})
    };
    loadModule('../routes/mal', {
        'express': { Router: () => router },
        'express-rate-limit': { rateLimit: () => () => {} },
        '../middleware/session': () => {},
        '../middleware/rol': () => () => {},
        '../models/malConnection': {},
        '../models/animeDismissal': { findAll: async () => options.dismissals || [] },
        '../models/animeView': {},
        '../config/mysql': { sequelize: { transaction: async run => run({}) } },
        '../utils/metadataCache': { load: async (_type, _key, _ttl, generate) => generate() },
        '../utils/mal': mal,
        '../controllers/thumbnail': {
            recommendationLibrary: async items => options.recommendationLibrary
                ? options.recommendationLibrary(items) : new Map(),
            calendarEpisodes: async () => new Map(), playbackMalEpisode: async () => null
        },
        '../utils/accessPolicy': { canAccessCategory: async () => true }
    });
    async function request(body) {
        const response = { code: 200, status(code) { this.code = code; return this; }, set() { return this; },
            json(payload) { this.body = JSON.parse(JSON.stringify(payload)); return this; } };
        await explore({ user: { id: 1 }, body }, response);
        return response;
    }
    async function requestRelated(id) {
        const response = { code: 200, status(code) { this.code = code; return this; }, set() { return this; },
            sendStatus(code) { this.code = code; return this; },
            json(payload) { this.body = JSON.parse(JSON.stringify(payload)); return this; } };
        await related({ user: { id: 1 }, params: { id } }, response);
        return response;
    }
    return { request, requestRelated, calls };
}

test('explore paginates and sorts on the server, hides dismissals and reports partial failures', async () => {
    const items = {
        winter: [anime(1, { mean: 7.5 }), anime(2, { mean: 9.8 })],
        spring: [anime(3, { mean: 8.2 })],
        summer: [],
        fall: [anime(4, { mean: 8.9 })]
    };
    const { request } = routeHarness({
        dismissals: [{ animeId: 2 }],
        discover: (_year, season) => {
            if (season === 'summer') throw Object.assign(new Error('fallo'), { status: 502 });
            return { items: items[season] };
        }
    });
    const response = await request(baseFilters({ sort: 'score', limit: 2, offset: 0 }));
    assert.equal(response.code, 200);
    assert.deepEqual(response.body.items.map(item => item.id), [4, 3]);
    assert.equal(response.body.total, 3);
    assert.equal(response.body.more, true);
    assert.equal(response.body.partial, true);
    assert.match(response.body.warning, /1 de 4/);
    const second = await request(baseFilters({ sort: 'score', limit: 2, offset: 2 }));
    assert.deepEqual(second.body.items.map(item => item.id), [1]);
    assert.equal(second.body.more, false);
    const withHidden = await request(baseFilters({ hideDismissed: false, sort: 'score', limit: 10 }));
    assert.deepEqual(withHidden.body.items.map(item => item.id), [2, 4, 3, 1]);
});

test('explore returns partial results when some seasons are unavailable', async () => {
    const { request } = routeHarness({
        discover: (_year, season) => {
            if (season === 'winter') return { items: [anime(1, { episodes: 12 })], more: false };
            if (season === 'spring') throw Object.assign(new Error('timeout'), { status: 502 });
            return { items: [], more: false };
        }
    });
    const response = await request(baseFilters({ minEpisodes: 12 }));
    assert.equal(response.code, 200);
    assert.equal(response.body.partial, true);
    assert.deepEqual(response.body.items.map(item => item.id), [1]);
});

test('explore fails when every season request fails', async () => {
    const { request } = routeHarness({
        discover: () => { throw Object.assign(new Error('rate limit'), { status: 429, retryAfter: '30' }); }
    });
    const response = await request(baseFilters());
    assert.equal(response.code, 429);
    assert.equal(response.body.message.includes('limitado'), true);
});

test('draw uses listed source, excludes history and resets when exhausted', async () => {
    const tracked = new Map([
        [1, { ...anime(1, { title: 'Uno' }), tracking: { status: 'watching', episodes: 2, score: 0 } }],
        [2, { ...anime(2, { title: 'Dos' }), tracking: { status: 'watching', episodes: 1, score: 0 } }],
        [3, { ...anime(3, { title: 'Tres' }), tracking: { status: 'completed', episodes: 12, score: 8 } }]
    ]);
    const { request, calls } = routeHarness({ token: 'fixture', tracked });
    const first = await request(baseFilters({ draw: true, allListed: true, list: 'watching', excludeIds: [1] }));
    assert.equal(first.code, 200);
    assert.deepEqual(first.body.items.map(item => item.id), [2]);
    assert.equal(first.body.count, 2);
    assert.equal(first.body.reset, false);
    assert.deepEqual(calls, []);
    const exhausted = await request(baseFilters({ draw: true, allListed: true, list: 'watching', excludeIds: [1, 2] }));
    assert.equal(exhausted.body.reset, true);
    assert.equal([1, 2].includes(exhausted.body.items[0].id), true);
    const weighted = await request(baseFilters({ draw: true, allListed: true, list: 'watching', weighted: true }));
    assert.equal(weighted.code, 200);
    assert.equal([1, 2].includes(weighted.body.items[0].id), true);
});

function viewHarness() {
    const handlers = new Map();
    const router = { use() {} };
    for (const method of ['get', 'put', 'post', 'patch', 'delete']) {
        router[method] = (path, ...list) => { handlers.set(method.toUpperCase() + ' ' + path, list.at(-1)); };
    }
    const rows = new Map();
    const key = (accountId, name) => accountId + ':' + name;
    const matches = (row, where) => Object.entries(where).every(([column, value]) => row[column] === value);
    let order = 0;
    const wrap = row => ({
        get accountId() { return row.accountId; },
        get name() { return row.name; },
        get filters() { return row.filters; },
        get isDefault() { return row.isDefault; },
        async update(values) {
            const previous = key(row.accountId, row.name);
            Object.assign(row, values);
            const next = key(row.accountId, row.name);
            if (next !== previous) { rows.delete(previous); rows.set(next, row); }
        }
    });
    const AnimeView = {
        async findAll({ where }) {
            return [...rows.values()].filter(row => matches(row, where))
                .sort((a, b) => a.createdAt - b.createdAt || a.name.localeCompare(b.name)).map(wrap);
        },
        async findOne({ where }) { const row = [...rows.values()].find(item => matches(item, where)); return row ? wrap(row) : null; },
        findByPk() { throw new Error('Las vistas tienen clave compuesta: usa findOne.'); },
        async count({ where }) { return [...rows.values()].filter(row => matches(row, where)).length; },
        async create(values) {
            const row = { ...values, createdAt: ++order };
            rows.set(key(row.accountId, row.name), row);
            return wrap(row);
        },
        async update(values, { where }) {
            for (const row of rows.values()) if (matches(row, where)) {
                const previous = key(row.accountId, row.name);
                Object.assign(row, values);
                const next = key(row.accountId, row.name);
                if (next !== previous) { rows.delete(previous); rows.set(next, row); }
            }
        },
        async destroy({ where }) {
            for (const [entryKey, row] of [...rows]) if (matches(row, where)) rows.delete(entryKey);
        }
    };
    const mal = {
        clientId: () => 'fixture', oauthConfig: () => ({}), accessToken: async () => null,
        userAnimeList: async () => new Map(), discover: async () => ({ items: [] }),
        statuses: new Set(['watching', 'completed', 'on_hold', 'dropped', 'plan_to_watch'])
    };
    loadModule('../routes/mal', {
        express: { Router: () => router },
        'express-rate-limit': { rateLimit: () => () => {} },
        '../middleware/session': () => {},
        '../middleware/rol': () => () => {},
        '../models/malConnection': {},
        '../models/animeDismissal': { findAll: async () => [] },
        '../models/animeView': AnimeView,
        '../config/mysql': { sequelize: { transaction: async run => run({}) } },
        '../utils/metadataCache': { load: async (_type, _key, _ttl, generate) => generate() },
        '../utils/mal': mal,
        '../controllers/thumbnail': { recommendationLibrary: async () => new Map(), calendarEpisodes: async () => new Map(), playbackMalEpisode: async () => null },
        '../utils/accessPolicy': { canAccessCategory: async () => true }
    });
    async function call(method, path, { params = {}, body, user = { id: 1 } } = {}) {
        const handler = handlers.get(method + ' ' + path);
        assert.equal(typeof handler, 'function', 'Ruta registrada: ' + method + ' ' + path);
        const response = {
            code: 200,
            status(code) { this.code = code; return this; },
            json(payload) { this.body = JSON.parse(JSON.stringify(payload)); return this; },
            sendStatus(code) { this.code = code; return this; }
        };
        let failure;
        await handler({ method, params, body, user, query: {} }, response, error => { failure = error; });
        if (failure) throw failure;
        return response;
    }
    return { call };
}

test('saved views routes create, default, rename, delete and validate views', async () => {
    const { call } = viewHarness();
    const filters = (extra = {}) => baseFilters({ include: [1], sort: 'score', ...extra });

    const created = await call('PUT', '/views/:name', { params: { name: 'Joyas' }, body: { filters: filters(), makeDefault: true } });
    assert.equal(created.code, 200);
    assert.equal(created.body.views.length, 1);
    assert.equal(created.body.views[0].name, 'Joyas');
    assert.equal(created.body.views[0].isDefault, true);
    assert.deepEqual(created.body.views[0].filters.include, [1]);
    assert.equal(created.body.views[0].filters.sort, 'score');

    const invalid = await call('PUT', '/views/:name', { params: { name: 'con/barras' }, body: { filters: filters() } });
    assert.equal(invalid.code, 400);
    const badRange = await call('PUT', '/views/:name', { params: { name: 'Larga' }, body: { filters: { from: 2010, to: 2021 } } });
    assert.equal(badRange.code, 400);
    const badDefault = await call('PUT', '/views/:name', { params: { name: 'Mala' }, body: { filters: filters(), makeDefault: 'sí' } });
    assert.equal(badDefault.code, 400);

    const second = await call('PUT', '/views/:name', { params: { name: 'Cortos' }, body: { filters: filters({ maxMinutes: 120 }), makeDefault: true } });
    assert.equal(second.code, 200);
    assert.deepEqual(second.body.views.map(view => [view.name, view.isDefault]), [['Joyas', false], ['Cortos', true]]);

    const dup = await call('POST', '/views/:name/rename', { params: { name: 'Cortos' }, body: { to: 'Joyas' } });
    assert.equal(dup.code, 409);
    const renamed = await call('POST', '/views/:name/rename', { params: { name: 'Cortos' }, body: { to: 'Cortos nuevos' } });
    assert.equal(renamed.code, 200);
    assert.deepEqual(renamed.body.views.map(view => [view.name, view.isDefault]), [['Joyas', false], ['Cortos nuevos', true]]);

    const missingDefault = await call('PUT', '/views/:name/default', { params: { name: 'No existe' } });
    assert.equal(missingDefault.code, 404);
    const setDefault = await call('PUT', '/views/:name/default', { params: { name: 'Joyas' } });
    assert.equal(setDefault.code, 200);
    assert.deepEqual(setDefault.body.views.map(view => [view.name, view.isDefault]), [['Joyas', true], ['Cortos nuevos', false]]);

    const removed = await call('DELETE', '/views/:name', { params: { name: 'Joyas' } });
    assert.equal(removed.code, 200);
    assert.deepEqual(removed.body.views.map(view => view.name), ['Cortos nuevos']);

    for (let index = 1; index < 30; index++) {
        const extra = await call('PUT', '/views/:name', { params: { name: 'Vista ' + index }, body: { filters: filters() } });
        assert.equal(extra.code, 200);
    }
    const tooMany = await call('PUT', '/views/:name', { params: { name: 'Vista 30' }, body: { filters: filters() } });
    assert.equal(tooMany.code, 409);
    const listed = await call('GET', '/views');
    assert.equal(listed.body.views.length, 30);
});

test('explore searches by title with details, ignores years and combines filters and dismissals', async () => {
    const searchCalls = [];
    const { request } = routeHarness({
        token: 'fixture',
        dismissals: [{ animeId: 2 }],
        recommendationLibrary: items => new Map(items.filter(item => item.id === 1)
            .map(item => [item.id, { inLibrary: true, localEpisodeCount: 4 }])),
        search: async (q, offset, token, detailed) => {
            searchCalls.push([q, offset, token, detailed]);
            if (offset === 0) {
                return {
                    items: [
                        anime(1, { title: 'Frieren', year: '2023', mean: 9.1 }),
                        anime(2, { title: 'Frieren descartado', year: '2023', mean: 9.5 })
                    ],
                    more: true
                };
            }
            return { items: [anime(3, { title: 'Frieren bajo', year: '2023', mean: 5 })], more: false };
        }
    });
    const response = await request(baseFilters({ q: '  Frieren  ', from: 2024, to: 2024, minScore: 8 }));
    assert.equal(response.code, 200);
    assert.deepEqual(searchCalls, [['Frieren', 0, 'fixture', true], ['Frieren', 24, 'fixture', true]]);
    assert.deepEqual(response.body.items.map(item => item.id), [1]);
    assert.equal(response.body.items[0].inLibrary, true);
    assert.equal(response.body.items[0].localEpisodeCount, 4);
    assert.equal(response.body.total, 1);
});

test('explore title search retries without token after a 401 and reports partial pages', async () => {
    const searchCalls = [];
    const { request } = routeHarness({
        token: 'expired',
        search: async (q, offset, token) => {
            searchCalls.push([q, offset, token || '']);
            if (token) throw Object.assign(new Error('invalid token'), { status: 401 });
            if (offset === 0) return { items: [anime(4, { title: 'Búsqueda' })], more: true };
            throw Object.assign(new Error('rate limit'), { status: 429 });
        }
    });
    const response = await request(baseFilters({ q: 'Búsqueda' }));
    assert.equal(response.code, 200);
    assert.deepEqual(searchCalls[0], ['Búsqueda', 0, 'expired']);
    assert.deepEqual(searchCalls[1], ['Búsqueda', 0, '']);
    assert.deepEqual(response.body.items.map(item => item.id), [4]);
    assert.equal(response.body.partial, true);
    assert.match(response.body.warning, /incompletos/);
});

test('related route validates ids, hides dismissals and enriches library and tracking', async () => {
    const tracked = new Map([[1, { ...anime(1), tracking: { status: 'watching', episodes: 3, score: 8 } }]]);
    const { requestRelated } = routeHarness({
        token: 'fixture',
        tracked,
        dismissals: [{ animeId: 2 }],
        relatedAnime: async () => [anime(1), anime(2)],
        recommendationLibrary: items => new Map(items.filter(item => item.id === 1)
            .map(item => [item.id, { inLibrary: true, localEpisodeCount: 6 }]))
    });
    const response = await requestRelated('1');
    assert.equal(response.code, 200);
    assert.deepEqual(response.body.items.map(item => item.id), [1]);
    assert.equal(response.body.items[0].inLibrary, true);
    assert.equal(response.body.items[0].localEpisodeCount, 6);
    assert.equal(response.body.items[0].tracking.status, 'watching');
    const invalid = await requestRelated('abc');
    assert.equal(invalid.code, 400);
});

test('draw from catalogue supports weighted picks and filters', async () => {
    const { request } = routeHarness({
        discover: (_year, season) => ({ items: season === 'winter' ? [
            anime(10, { mean: 9.5, episodes: 12 }), anime(11, { mean: 5, episodes: 12 })
        ] : [] })
    });
    const response = await request(baseFilters({ draw: true, weighted: true, excludeIds: [11] }));
    assert.equal(response.code, 200);
    assert.deepEqual(response.body.items.map(item => item.id), [10]);
    assert.equal(response.body.count, 2);
    const bad = await request(baseFilters({ draw: true, allListed: true, list: 'watching' }));
    assert.equal(bad.code, 409);
});
