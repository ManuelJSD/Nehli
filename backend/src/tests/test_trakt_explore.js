const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');
const explore = require('../utils/traktExplore');
const library = require('../utils/traktLibrary');

function loadModule(filename, dependencies, extra = {}) {
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(require.resolve(filename), 'utf8'), {
        module, URL, URLSearchParams, AbortSignal, Buffer, process, ...extra,
        require: name => Object.hasOwn(dependencies, name) ? dependencies[name] : require(name)
    });
    return module.exports;
}

function title(id, extra = {}) {
    return {
        id, type: 'movie', title: 'Título ' + id, year: 2024, rating: 7, votes: 1000, runtime: 100,
        genres: ['drama'], status: 'released', certification: 'PG-13', language: 'en',
        country: 'us', network: 'Nehli', rank: id, ...extra
    };
}

function baseFilters(extra = {}) {
    return { kind: 'movie', ...extra };
}

test('parseExploreFilters normalizes defaults, nested configs and validation errors', () => {
    const parsed = explore.parseExploreFilters(baseFilters(), 2026);
    assert.equal(parsed.kind, 'movie');
    assert.equal(parsed.chart, 'popular');
    assert.equal(parsed.query, '');
    assert.equal(parsed.sort, 'popular');
    assert.equal(parsed.hideDismissed, true);
    assert.equal(parsed.from, 0);
    assert.equal(parsed.to, 0);
    assert.equal(parsed.minScore, 0);
    assert.equal(parsed.maxScore, 0);
    assert.equal(parsed.limit, 0);
    assert.deepEqual(parsed.excludeIds, []);

    const extended = explore.parseExploreFilters({
        kind: 'show', chart: 'trending', query: '  Lost  ',
        filters: {
            include: ['drama', 'drama', 'mystery'], exclude: ['horror'], match: 'any',
            from: 2000, to: 2010, minScore: 7.5, maxScore: 9.2, minVotes: 100, maxVotes: 5000,
            minRuntime: 30, maxRuntime: 90, status: 'ended', certification: 'TV-MA',
            language: 'ES', country: 'US', network: ' HBO ', list: 'watchlist', library: true,
            hideDismissed: false, sort: 'votes', seed: 7, excludeIds: [3, 3, 4],
            limit: 24, offset: 24
        }
    }, 2026);
    assert.equal(extended.kind, 'show');
    assert.equal(extended.chart, 'trending');
    assert.equal(extended.query, 'Lost');
    assert.deepEqual(extended.include, ['drama', 'mystery']);
    assert.deepEqual(extended.exclude, ['horror']);
    assert.equal(extended.match, 'any');
    assert.equal(extended.from, 2000);
    assert.equal(extended.to, 2010);
    assert.equal(extended.minScore, 7.5);
    assert.equal(extended.maxScore, 9.2);
    assert.equal(extended.minVotes, 100);
    assert.equal(extended.maxVotes, 5000);
    assert.equal(extended.minRuntime, 30);
    assert.equal(extended.maxRuntime, 90);
    assert.equal(extended.status, 'ended');
    assert.equal(extended.certification, 'TV-MA');
    assert.equal(extended.language, 'es');
    assert.equal(extended.country, 'us');
    assert.equal(extended.network, 'HBO');
    assert.equal(extended.list, 'watchlist');
    assert.equal(extended.library, true);
    assert.equal(extended.hideDismissed, false);
    assert.equal(extended.sort, 'votes');
    assert.deepEqual(extended.excludeIds, [3, 4]);
    assert.equal(extended.limit, 24);
    assert.equal(extended.offset, 24);
    assert.equal(extended.seed, 7);

    const nestedControls = explore.parseExploreFilters({
        kind: 'movie', chart: 'popular', query: '', limit: 12, offset: 12, draw: true,
        filters: { include: ['drama'], seed: 3, draw: false }
    }, 2026);
    assert.equal(nestedControls.limit, 12);
    assert.equal(nestedControls.offset, 12);
    assert.equal(nestedControls.seed, 3);
    assert.equal(nestedControls.draw, true);

    const config = explore.parseViewConfig({
        kind: 'show', chart: 'popular', query: '',
        filters: { include: ['drama'], status: 'ended', list: 'watched', sort: 'score' }
    });
    assert.deepEqual(config, {
        kind: 'show', chart: 'popular', query: '',
        filters: {
            include: ['drama'], exclude: [], match: 'all', from: 0, to: 0,
            minScore: 0, maxScore: 0, minVotes: 0, maxVotes: 0, minRuntime: 0, maxRuntime: 0,
            status: 'ended', certification: '', language: '', country: '', network: '',
            list: 'watched', library: false, hideDismissed: true, sort: 'score'
        }
    });

    const invalid = [
        baseFilters({ kind: 'book' }),
        baseFilters({ chart: 'unknown' }),
        baseFilters({ query: 'x'.repeat(121) }),
        baseFilters({ include: ['drama', 'not-a-genre'] }),
        baseFilters({ include: 'drama' }),
        baseFilters({ exclude: Array.from({ length: 41 }, () => 'drama') }),
        baseFilters({ match: 'none' }),
        baseFilters({ from: 2020, to: 2010 }),
        baseFilters({ minScore: 8, maxScore: 7 }),
        baseFilters({ minVotes: 10, maxVotes: 5 }),
        baseFilters({ minRuntime: 120, maxRuntime: 90 }),
        baseFilters({ minScore: 11 }),
        baseFilters({ language: 'eng' }),
        baseFilters({ country: 'españa' }),
        baseFilters({ certification: '<script>' }),
        baseFilters({ list: 'favorites' }),
        baseFilters({ sort: 'unknown' }),
        baseFilters({ kind: 'movie', status: 'ended' }),
        baseFilters({ kind: 'show', status: 'airing' }),
        baseFilters({ limit: 101 }),
        baseFilters({ offset: -1 }),
        baseFilters({ excludeIds: Array.from({ length: 501 }, (_, index) => index + 1) }),
        baseFilters({ excludeIds: [0] }),
        null,
        []
    ];
    for (const body of invalid) assert.equal(explore.parseExploreFilters(body, 2026), null);
    assert.equal(explore.parseExploreFilters(baseFilters({ from: 1990 }), 2026).to, 0);
    assert.equal(explore.parseExploreFilters(baseFilters({ kind: 'show', status: 'ended' }), 2026).status, 'ended');
});

test('normalizeViewName trims valid names and rejects unsafe ones', () => {
    assert.equal(explore.normalizeViewName('  Joyas ocultas  '), 'Joyas ocultas');
    assert.equal(explore.normalizeViewName('   '), null);
    assert.equal(explore.normalizeViewName('a'.repeat(61)), null);
    assert.equal(explore.normalizeViewName('con/barras'), null);
    assert.equal(explore.normalizeViewName(42), null);
});

test('nativeFilters maps filters to Trakt query parameters', () => {
    const filters = explore.parseExploreFilters({
        kind: 'show', chart: 'popular', include: ['drama', 'mystery'], from: 2000, to: 2010,
        minScore: 7.25, maxScore: 8.25, minRuntime: 30, maxRuntime: 90, status: 'ended',
        certification: 'TV-MA', language: 'es', country: 'mx', network: 'HBO'
    }, 2026);
    assert.deepEqual(explore.nativeFilters(filters), {
        genres: 'drama,mystery',
        years: '2000-2010',
        ratings: '73-82',
        runtimes: '30-90',
        status: 'ended',
        certifications: 'TV-MA',
        languages: 'es',
        countries: 'mx',
        networks: 'HBO'
    });
    const minimal = explore.parseExploreFilters({ kind: 'movie', chart: 'popular', minRuntime: 90 }, 2026);
    assert.deepEqual(explore.nativeFilters(minimal), { runtimes: '90-10000' });
    assert.deepEqual(explore.nativeFilters(explore.parseExploreFilters({ kind: 'movie' }, 2026)), {});
});

test('matchesFilters applies lists, genres, metadata ranges and dismissals', () => {
    const filters = explore.parseExploreFilters({
        kind: 'show', chart: 'popular', include: ['drama', 'mystery'], match: 'all',
        exclude: ['horror'], from: 2015, to: 2020, minScore: 7, maxScore: 9,
        minVotes: 500, maxVotes: 5000, minRuntime: 40, maxRuntime: 60,
        status: 'ended', certification: 'TV-MA', language: 'es', country: 'mx',
        network: 'hbo', list: 'watchlist', library: true, hideDismissed: true
    }, 2026);
    const good = title(1, {
        type: 'show', year: 2018, rating: 8.1, votes: 1000, runtime: 50,
        genres: ['drama', 'mystery'], status: 'ended', certification: 'TV-MA',
        language: 'es', country: 'mx', network: 'HBO España'
    });
    const context = {
        personal: { watched: new Set([3]), inWatchlist: new Set([1]) },
        dismissed: new Set(['show:2'])
    };
    assert.equal(explore.matchesFilters(good, filters, context), true);
    assert.equal(explore.matchesFilters({ ...good, type: 'movie' }, filters, context), false);
    assert.equal(explore.matchesFilters({ ...good, genres: ['drama'] }, filters, context), false);
    assert.equal(explore.matchesFilters({ ...good, genres: ['drama', 'mystery', 'horror'] }, filters, context), false);
    assert.equal(explore.matchesFilters({ ...good, year: 2010 }, filters, context), false);
    assert.equal(explore.matchesFilters({ ...good, year: null }, filters, context), true);
    assert.equal(explore.matchesFilters({ ...good, status: 'returning series' }, filters, context), false);
    assert.equal(explore.matchesFilters({ ...good, rating: 6.9 }, filters, context), false);
    assert.equal(explore.matchesFilters({ ...good, rating: 9.5 }, filters, context), false);
    assert.equal(explore.matchesFilters({ ...good, rating: null }, filters, context), false);
    assert.equal(explore.matchesFilters({ ...good, votes: 100 }, filters, context), false);
    assert.equal(explore.matchesFilters({ ...good, votes: 9000 }, filters, context), false);
    assert.equal(explore.matchesFilters({ ...good, runtime: 20 }, filters, context), false);
    assert.equal(explore.matchesFilters({ ...good, runtime: null }, filters, context), false);
    assert.equal(explore.matchesFilters({ ...good, runtime: 90 }, filters, context), false);
    assert.equal(explore.matchesFilters({ ...good, certification: 'TV-14' }, filters, context), false);
    assert.equal(explore.matchesFilters({ ...good, language: 'en' }, filters, context), false);
    assert.equal(explore.matchesFilters({ ...good, country: 'us' }, filters, context), false);
    assert.equal(explore.matchesFilters({ ...good, network: 'Netflix' }, filters, context), false);
    assert.equal(explore.matchesFilters({ ...good, id: 2, title: 'Dos' }, filters, context), false);
    assert.equal(explore.matchesFilters({ ...good, id: 2 }, {
        ...filters, hideDismissed: false
    }, context), false);
    assert.equal(explore.matchesFilters({ ...good, id: 2 }, {
        ...filters, hideDismissed: false, sort: 'popular'
    }, { ...context, personal: { watched: new Set(), inWatchlist: new Set([2]) } }), true);
    assert.equal(explore.matchesFilters(good, { ...filters, list: 'watched' }, context), false);
    assert.equal(explore.matchesFilters(good, { ...filters, list: 'watched' }, {
        ...context, personal: { watched: new Set([1]), inWatchlist: new Set() }
    }), true);
    assert.equal(explore.matchesFilters(good, { ...filters, list: 'unwatched', library: false, match: 'any' }, {
        ...context, personal: { watched: new Set([1]), inWatchlist: new Set() }
    }), false);
    const maxOnly = explore.parseExploreFilters(baseFilters({ maxVotes: 5000, maxRuntime: 60 }), 2026);
    assert.equal(explore.matchesFilters(title(3, { votes: null, runtime: null }), maxOnly, {}), false);
    assert.equal(explore.matchesFilters(title(3, { votes: null, runtime: 60 }), maxOnly, {}), true);
    const outside = title(4, { year: 2010 });
    const yearRange = explore.parseExploreFilters(baseFilters({ from: 2015, to: 2020 }), 2026);
    assert.equal(explore.matchesFilters(outside, yearRange, {}), false);
    assert.equal(explore.matchesFilters(outside, yearRange, { ignoreYears: true }), true);
});

test('sortItems supports every ordering with stable ties and seeded random', () => {
    const items = [
        title(1, { rank: 3, year: 2010, runtime: 120, rating: 8, votes: 300, title: 'Zeta' }),
        title(2, { rank: 1, year: 2024, runtime: 90, rating: 9, votes: 900, title: 'alfa' }),
        title(3, { rank: 4, year: null, runtime: null, rating: null, votes: null, title: 'Beta' }),
        title(4, { rank: 2, year: 2020, runtime: 180, rating: 7, votes: 100, title: 'Nab' })
    ];
    assert.deepEqual(explore.sortItems(items, 'popular').map(item => item.id), [2, 4, 1, 3]);
    assert.deepEqual(explore.sortItems(items, 'score').map(item => item.id), [2, 1, 4, 3]);
    assert.deepEqual(explore.sortItems(items, 'score_asc').map(item => item.id), [4, 1, 2, 3]);
    assert.deepEqual(explore.sortItems(items, 'newest').map(item => item.id), [2, 4, 1, 3]);
    assert.deepEqual(explore.sortItems(items, 'oldest').map(item => item.id), [1, 4, 2, 3]);
    assert.deepEqual(explore.sortItems(items, 'runtime').map(item => item.id), [4, 1, 2, 3]);
    assert.deepEqual(explore.sortItems(items, 'runtime_asc').map(item => item.id), [2, 1, 4, 3]);
    assert.deepEqual(explore.sortItems(items, 'votes').map(item => item.id), [2, 1, 4, 3]);
    assert.deepEqual(explore.sortItems(items, 'title').map(item => item.id), [2, 3, 4, 1]);
    assert.deepEqual(explore.sortItems(items, 'random', 42).map(item => item.id),
        explore.sortItems(items, 'random', 42).map(item => item.id));
    assert.deepEqual([...explore.sortItems(items, 'random', 42)].map(item => item.id).sort(), [1, 2, 3, 4]);
});

test('paginate and pickWeighted behave deterministically', () => {
    const items = [1, 2, 3, 4, 5];
    assert.deepEqual(explore.paginate(items, 2, 2), { items: [3, 4], total: 5, more: true });
    assert.deepEqual(explore.paginate(items, 2, 4), { items: [5], total: 5, more: false });
    assert.deepEqual(explore.paginate(items), { items, total: 5, more: false });
    const pool = [title(1, { rating: 9 }), title(2, { rating: 5 })];
    assert.equal(explore.pickWeighted(pool, false, () => 0.99).id, 2);
    assert.equal(explore.pickWeighted(pool, true, () => 0.5).id, 1);
    assert.equal(explore.pickWeighted([], true, () => 0.5), undefined);
});

test('traktLibrary matches local titles by normalized identity, year and type', () => {
    const catalog = {
        peliculas: {
            'El viaje de Chihiro (2001)': {},
            'Dune.2021.1080p.mkv': {},
            'Dune (1984)': {}
        },
        series: {
            'Dark (2017)': {},
            'Breaking.Bad.S01.1080p': {}
        },
        anime: { 'Naruto': {} }
    };
    assert.equal(library.displayName('Breaking.Bad.S01.1080p'), 'Breaking Bad S01');
    assert.deepEqual(library.libraryIdentity('Dune.2021.1080p.mkv', 'movie'), { key: 'dune', year: 2021 });
    assert.deepEqual(library.libraryIdentity('Breaking.Bad.S01.1080p', 'show'), { key: 'breaking bad', year: null });
    const index = library.buildTraktLibrary(catalog);
    assert.deepEqual(library.findLocalMatch(index, { type: 'movie', title: 'El viaje de Chihiro', year: 2001 }),
        { category: 'peliculas', title: 'El viaje de Chihiro (2001)' });
    assert.deepEqual(library.findLocalMatch(index, { type: 'movie', title: 'Dune', year: 2021 }),
        { category: 'peliculas', title: 'Dune.2021.1080p.mkv' });
    assert.equal(library.findLocalMatch(index, { type: 'movie', title: 'Dune', year: 2020 }), undefined);
    assert.deepEqual(library.findLocalMatch(index, { type: 'show', title: 'Dark', year: 2017 }),
        { category: 'series', title: 'Dark (2017)' });
    assert.equal(library.findLocalMatch(index, { type: 'show', title: 'Naruto' }), undefined);
    const allowed = library.buildTraktLibrary(catalog, category => category !== 'peliculas');
    assert.equal(library.findLocalMatch(allowed, { type: 'movie', title: 'Dune', year: 2021 }), undefined);
});

function routeHarness(options = {}) {
    const handlers = new Map();
    const router = {
        use() {},
        get(path, ...list) { handlers.set('GET ' + path, list.at(-1)); },
        post(path, ...list) { handlers.set('POST ' + path, list.at(-1)); },
        put(path, ...list) { handlers.set('PUT ' + path, list.at(-1)); },
        delete(path, ...list) { handlers.set('DELETE ' + path, list.at(-1)); },
        patch(path, ...list) { handlers.set('PATCH ' + path, list.at(-1)); }
    };
    const calls = [];
    const dismissals = (options.dismissals || []).map(row => ({ ...row }));
    const modelKey = (accountId, name) => accountId + ':' + name;
    const viewRows = new Map();
    let viewOrder = 0;
    const matchesWhere = (row, where) => Object.entries(where).every(([column, value]) => row[column] === value);
    const wrapView = row => ({
        get accountId() { return row.accountId; },
        get name() { return row.name; },
        get config() { return row.config; },
        get isDefault() { return row.isDefault; },
        async update(values) {
            const previous = modelKey(row.accountId, row.name);
            Object.assign(row, values);
            const next = modelKey(row.accountId, row.name);
            if (next !== previous) { viewRows.delete(previous); viewRows.set(next, row); }
        }
    });
    const TraktView = {
        async findAll({ where }) {
            return [...viewRows.values()].filter(row => matchesWhere(row, where))
                .sort((a, b) => a.createdAt - b.createdAt || a.name.localeCompare(b.name)).map(wrapView);
        },
        async findOne({ where }) {
            const row = [...viewRows.values()].find(item => matchesWhere(item, where));
            return row ? wrapView(row) : null;
        },
        async count({ where }) { return [...viewRows.values()].filter(row => matchesWhere(row, where)).length; },
        async create(values) {
            const row = { ...values, createdAt: ++viewOrder };
            viewRows.set(modelKey(row.accountId, row.name), row);
            return wrapView(row);
        },
        async update(values, { where }) {
            for (const row of viewRows.values()) if (matchesWhere(row, where)) {
                const previous = modelKey(row.accountId, row.name);
                Object.assign(row, values);
                const next = modelKey(row.accountId, row.name);
                if (next !== previous) { viewRows.delete(previous); viewRows.set(next, row); }
            }
        },
        async destroy({ where }) {
            for (const [key, row] of [...viewRows]) if (matchesWhere(row, where)) viewRows.delete(key);
        }
    };
    const TraktDismissal = {
        async findAll({ where }) {
            return dismissals.filter(row => row.accountId === where.accountId &&
                (where.type === undefined || row.type === where.type) &&
                (!where.traktId || where.traktId[Object.getOwnPropertySymbols(where.traktId)[0]] === undefined ||
                    row.traktId > where.traktId[Object.getOwnPropertySymbols(where.traktId)[0]])).map(row => ({ ...row }));
        },
        async upsert(key) {
            if (!dismissals.some(row => row.accountId === key.accountId && row.type === key.type && row.traktId === key.traktId)) {
                dismissals.push({ ...key });
            }
        },
        async destroy({ where }) {
            for (let index = dismissals.length - 1; index >= 0; index--) {
                if (matchesWhere(dismissals[index], where)) dismissals.splice(index, 1);
            }
        }
    };
    const trakt = {
        searchTitles: async () => [],
        discoverTitles: async () => ({ items: [], more: false }),
        discoverAllTitles: options.discoverAllTitles || (async () => ({ items: [], more: false, partial: false, warning: '' })),
        loadPoster: async () => null,
        mediaPoster: () => null,
        mapTitle: (item, type, { clientId, rank } = {}) => item && {
            id: item.ids.trakt, type, title: item.title, year: item.year ?? null, rank,
            rating: item.rating ?? null, overview: '', votes: null, runtime: null, genres: [], poster: null
        },
        TraktError: class extends Error {
            constructor(status, retryAfter) { super('Trakt'); this.status = status; this.retryAfter = retryAfter; }
        }
    };
    const oauth = options.oauth || {
        config: () => options.config === undefined ? { clientId: 'fixture', key: Buffer.alloc(32) } : options.config,
        accessToken: async () => options.token === undefined ? null : options.token,
        clearAuthorization() {}, startDevice: async () => ({}), pollDevice: async () => ({})
    };
    const fetchMock = async (url, init) => {
        calls.push({ url: String(url), init });
        return options.fetch ? options.fetch(String(url), init) : new Response('{}', { status: 200 });
    };
    loadModule('../routes/trakt', {
        'express': { Router: () => router },
        'express-rate-limit': { rateLimit: () => (req, res, next) => next() },
        '../middleware/session': () => {},
        '../models/traktConnection': options.Connection || { findByPk: async () => null },
        '../models/traktView': TraktView,
        '../models/traktDismissal': TraktDismissal,
        '../config/mysql': { sequelize: { transaction: async run => run({}) } },
        '../utils/trakt': trakt,
        '../utils/traktStatistics': { statistics: async () => ({}) },
        '../utils/traktOAuth': oauth,
        '../utils/traktExplore': explore,
        '../utils/traktLibrary': {
            matchTraktLibrary: options.matchTraktLibrary || (async () => new Map())
        },
        '../utils/accessPolicy': { canAccessCategory: () => true }
    }, {
        process: { env: { ...process.env, TRAKT_CLIENT_ID: options.clientId === undefined ? 'fixture' : options.clientId } },
        fetch: fetchMock,
        Response
    });
    async function request(method, path, { params = {}, query = {}, body, user = { id: 1 } } = {}) {
        const handler = handlers.get(method.toUpperCase() + ' ' + path);
        assert.equal(typeof handler, 'function', 'Ruta registrada: ' + method + ' ' + path);
        const response = {
            code: 200,
            status(code) { this.code = code; return this; },
            set() { return this; },
            json(payload) { this.body = JSON.parse(JSON.stringify(payload)); return this; },
            sendStatus(code) { this.code = code; return this; }
        };
        let failure;
        await handler({ method: method.toUpperCase(), params, query, body, user }, response, error => { failure = error; });
        if (failure) throw failure;
        return response;
    }
    return { request, calls, dismissals, viewRows };
}

test('explore endpoint paginates, filters, hides dismissals and reports partial results', async () => {
    const items = [
        title(1, { rating: 7.5, rank: 2 }),
        title(2, { rating: 9.8, rank: 1 }),
        title(3, { rating: 8.2, rank: 3, genres: ['comedy'] })
    ];
    let collected = { items, more: false, partial: true, warning: 'Aviso parcial' };
    const { request } = routeHarness({
        discoverAllTitles: async () => collected,
        dismissals: [{ accountId: 1, type: 'movie', traktId: 2 }]
    });
    const response = await request('POST', '/explore', {
        body: baseFilters({ sort: 'score', limit: 2, offset: 0, include: ['drama'] })
    });
    assert.equal(response.code, 200);
    assert.deepEqual(response.body.items.map(item => item.id), [1]);
    assert.equal(response.body.total, 1);
    assert.equal(response.body.more, false);
    assert.equal(response.body.partial, true);
    assert.equal(response.body.warning, 'Aviso parcial');

    const withHidden = await request('POST', '/explore', {
        body: baseFilters({ hideDismissed: false, sort: 'score', limit: 10 })
    });
    assert.deepEqual(withHidden.body.items.map(item => item.id), [2, 3, 1]);

    const invalid = await request('POST', '/explore', { body: baseFilters({ kind: 'book' }) });
    assert.equal(invalid.code, 400);

    const missingList = await request('POST', '/explore', { body: baseFilters({ list: 'watchlist' }) });
    assert.equal(missingList.code, 409);

    const unmatched = await routeHarness({ clientId: '', discoverAllTitles: async () => collected });
    const unavailable = await unmatched.request('POST', '/explore', { body: baseFilters() });
    assert.equal(unavailable.code, 503);
});

test('explore endpoint filters by local library, draws with history and resets', async () => {
    const items = [title(1, { rating: 9, rank: 1 }), title(2, { rating: 5, rank: 2 })];
    const { request } = routeHarness({
        discoverAllTitles: async () => ({ items, more: false, partial: false, warning: '' }),
        matchTraktLibrary: async () => new Map([[1, { category: 'peliculas', title: 'Título 1' }]])
    });
    const library = await request('POST', '/explore', { body: baseFilters({ library: true, sort: 'score' }) });
    assert.equal(library.code, 200);
    assert.deepEqual(library.body.items.map(item => item.id), [1]);
    assert.equal(library.body.items[0].inLibrary, true);
    assert.deepEqual(library.body.items[0].local, { category: 'peliculas', title: 'Título 1' });

    const draw = await request('POST', '/explore', {
        body: baseFilters({ draw: true, excludeIds: [1] })
    });
    assert.deepEqual(draw.body.items.map(item => item.id), [2]);
    assert.equal(draw.body.count, 2);
    assert.equal(draw.body.reset, false);

    const reset = await request('POST', '/explore', {
        body: baseFilters({ draw: true, excludeIds: [1, 2] })
    });
    assert.equal(reset.body.reset, true);
    assert.equal([1, 2].includes(reset.body.items[0].id), true);

    const weighted = await request('POST', '/explore', {
        body: baseFilters({ draw: true, weighted: true })
    });
    assert.equal(weighted.code, 200);
    assert.equal([1, 2].includes(weighted.body.items[0].id), true);
});

test('explore endpoint uses connected Trakt lists and personal flags', async () => {
    const items = [title(1), title(2)];
    const { request, calls } = routeHarness({
        token: 'token',
        discoverAllTitles: async () => ({ items, more: false, partial: false, warning: '' }),
        fetch: async url => {
            if (url.includes('/sync/watchlist/movies')) {
                return new Response(JSON.stringify([{ movie: { ids: { trakt: 1 } } }]), {
                    status: 200, headers: { 'x-pagination-page-count': '1' }
                });
            }
            if (url.includes('/sync/watched/movies')) {
                return new Response(JSON.stringify([{ movie: { ids: { trakt: 2 } } }]), { status: 200 });
            }
            return new Response('[]', { status: 200 });
        }
    });
    const response = await request('POST', '/explore', {
        body: baseFilters({ list: 'watchlist' })
    });
    assert.equal(response.code, 200);
    assert.deepEqual(response.body.items.map(item => item.id), [1]);
    assert.equal(response.body.items[0].personal.inWatchlist, true);
    assert.equal(response.body.items[0].personal.watched, false);
    assert.equal(calls.length, 2);
});

test('saved views routes create, default, rename, delete and validate configs', async () => {
    const { request } = routeHarness();
    const config = (extra = {}) => ({
        kind: 'show', chart: 'popular', query: '',
        filters: { include: ['drama'], sort: 'score', ...extra }
    });

    const created = await request('PUT', '/views/:name', {
        params: { name: 'Joyas' }, body: { config: config(), makeDefault: true }
    });
    assert.equal(created.code, 200);
    assert.equal(created.body.views.length, 1);
    assert.equal(created.body.views[0].name, 'Joyas');
    assert.equal(created.body.views[0].isDefault, true);
    assert.deepEqual(created.body.views[0].config.filters.include, ['drama']);
    assert.equal(created.body.views[0].config.filters.sort, 'score');

    const invalid = await request('PUT', '/views/:name', {
        params: { name: 'con/barras' }, body: { config: config() }
    });
    assert.equal(invalid.code, 400);
    const badConfig = await request('PUT', '/views/:name', {
        params: { name: 'Mala' }, body: { config: { kind: 'book' } }
    });
    assert.equal(badConfig.code, 400);
    const badDefault = await request('PUT', '/views/:name', {
        params: { name: 'Mala' }, body: { config: config(), makeDefault: 'sí' }
    });
    assert.equal(badDefault.code, 400);

    const second = await request('PUT', '/views/:name', {
        params: { name: 'Cortos' }, body: { config: config({ maxRuntime: 90 }), makeDefault: true }
    });
    assert.deepEqual(second.body.views.map(view => [view.name, view.isDefault]), [['Joyas', false], ['Cortos', true]]);

    const duplicate = await request('POST', '/views/:name/rename', {
        params: { name: 'Cortos' }, body: { to: 'Joyas' }
    });
    assert.equal(duplicate.code, 409);
    const renamed = await request('POST', '/views/:name/rename', {
        params: { name: 'Cortos' }, body: { to: 'Cortos nuevos' }
    });
    assert.equal(renamed.code, 200);
    assert.deepEqual(renamed.body.views.map(view => [view.name, view.isDefault]), [['Joyas', false], ['Cortos nuevos', true]]);

    const missingDefault = await request('PUT', '/views/:name/default', { params: { name: 'No existe' } });
    assert.equal(missingDefault.code, 404);
    const setDefault = await request('PUT', '/views/:name/default', { params: { name: 'Joyas' } });
    assert.equal(setDefault.code, 200);
    assert.deepEqual(setDefault.body.views.map(view => [view.name, view.isDefault]), [['Joyas', true], ['Cortos nuevos', false]]);

    const removed = await request('DELETE', '/views/:name', { params: { name: 'Joyas' } });
    assert.equal(removed.code, 200);
    assert.deepEqual(removed.body.views.map(view => view.name), ['Cortos nuevos']);

    for (let index = 1; index < 30; index++) {
        const extra = await request('PUT', '/views/:name', {
            params: { name: 'Vista ' + index }, body: { config: config() }
        });
        assert.equal(extra.code, 200);
    }
    const tooMany = await request('PUT', '/views/:name', {
        params: { name: 'Vista 30' }, body: { config: config() }
    });
    assert.equal(tooMany.code, 409);
    const listed = await request('GET', '/views');
    assert.equal(listed.body.views.length, 30);
});

test('dismissals persist and the for-you feed filters them out', async () => {
    const fetch = async (url, init) => {
        if (url.includes('/recommendations/movies')) {
            return new Response(JSON.stringify([
                { title: 'Movie 1', year: 2020, ids: { trakt: 10 } },
                { title: 'Movie 2', year: 2021, ids: { trakt: 11 } }
            ]), { status: 200 });
        }
        if (url.includes('/recommendations/shows')) {
            return new Response(JSON.stringify([{ title: 'Show 1', year: 2022, ids: { trakt: 12 } }]), { status: 200 });
        }
        return new Response('{}', { status: 200 });
    };
    const { request, dismissals } = routeHarness({
        token: 'token',
        fetch,
        matchTraktLibrary: async items => new Map(items.filter(item => item.id === 12)
            .map(item => [item.id, { category: 'series', title: 'Show 1' }]))
    });
    const before = await request('GET', '/for-you');
    assert.equal(before.code, 200);
    assert.deepEqual(before.body.items.map(item => item.id), [10, 11, 12]);
    assert.equal(before.body.incomplete, false);
    assert.equal(before.body.items[2].inLibrary, true);

    const added = await request('PUT', '/for-you/dismissals/:type/:id', {
        params: { type: 'movie', id: '11' }
    });
    assert.equal(added.code, 204);
    assert.deepEqual(dismissals, [{ accountId: 1, type: 'movie', traktId: 11 }]);
    const after = await request('GET', '/for-you');
    assert.deepEqual(after.body.items.map(item => item.id), [10, 12]);

    const bad = await request('PUT', '/for-you/dismissals/:type/:id', {
        params: { type: 'book', id: '11' }
    });
    assert.equal(bad.code, 400);
    const removed = await request('DELETE', '/for-you/dismissals/:type/:id', {
        params: { type: 'movie', id: '11' }
    });
    assert.equal(removed.code, 204);
    assert.deepEqual(dismissals, []);
});

test('watchlist route adds and removes titles with the connected token', async () => {
    const fetch = async (url, init) => {
        assert.equal(url, 'https://api.trakt.tv/sync/watchlist');
        return new Response(JSON.stringify({ added: { movies: 1 } }), { status: 201 });
    };
    const { request, calls } = routeHarness({ token: 'secret-token', fetch });
    const added = await request('POST', '/watchlist', { body: { id: 42, type: 'movie' } });
    assert.equal(added.code, 204);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].init.method, 'POST');
    assert.equal(calls[0].init.headers.Authorization, 'Bearer secret-token');
    assert.deepEqual(JSON.parse(calls[0].init.body), { movies: [{ ids: { trakt: 42 } }] });

    const removed = await request('DELETE', '/watchlist', { body: { id: 42, type: 'movie' } });
    assert.equal(removed.code, 204);
    assert.equal(calls[1].init.method, 'DELETE');
    const invalid = await request('POST', '/watchlist', { body: { id: 0, type: 'movie' } });
    assert.equal(invalid.code, 400);
    const noToken = routeHarness({ token: null });
    const disconnected = await noToken.request('POST', '/watchlist', { body: { id: 42, type: 'movie' } });
    assert.equal(disconnected.code, 409);
});
