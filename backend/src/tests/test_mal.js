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
    await mal.discover({ kind: 'popular' });
    assert.equal(calls.at(-1).pathname, '/v2/anime/ranking');
    assert.equal(calls.at(-1).searchParams.get('limit'), '24');
});

test('seasonal discovery follows pagination and keeps unique titles in popularity order', async () => {
    const offsets = [];
    const items = ids => ids.map(id => ({ node: { id, title: 'Anime ' + id } }));
    const mal = loadModule('../utils/mal', { '../models/malConnection': {}, '../config/mysql': {}, './malSettings': { read: () => ({ id: 'fixture' }) } }, {
        process: { env: { MAL_CLIENT_ID: 'fixture' } },
        async fetch(url) {
            assert.equal(url.pathname, '/v2/anime/season/2024/winter');
            assert.equal(url.searchParams.get('limit'), '500');
            const offset = Number(url.searchParams.get('offset'));
            offsets.push(offset);
            return offset === 0
                ? Response.json({ data: items([10, 4]), paging: { next: 'https://api.myanimelist.net/v2/anime/season/2024/winter?offset=2' } })
                : Response.json({ data: items([4, 7]) });
        }
    });
    const result = await mal.discover({ kind: 'season', year: 2024, season: 'winter' });
    assert.deepEqual(offsets, [0, 2]);
    assert.deepEqual(Array.from(result.items, item => item.id), [10, 4, 7]);
    assert.equal(result.more, false);
});

test('Para ti explains recommendations and only shows unwatched sequels', async () => {
    const anime = id => ({ node: { id, title: 'Anime ' + id } });
    const tracked = (id, status, score = 0, episodes = 0) => ({
        ...anime(id), list_status: { status, score, num_episodes_watched: episodes }
    });
    const sequel = id => ({ ...anime(id), relation_type: 'sequel' });
    const mal = loadModule('../utils/mal', { '../models/malConnection': {}, '../config/mysql': {}, './malSettings': { read: () => ({ id: 'fixture' }) } }, {
        async fetch(url) {
            if (url.pathname.endsWith('/animelist')) {
                if (url.searchParams.get('offset') === '1000') {
                    return Response.json({ data: [tracked(4, 'completed', 4), tracked(6, 'dropped')] });
                }
                return Response.json({
                    data: [tracked(1, 'completed', 9), tracked(2, 'watching', 0, 3)],
                    paging: { next: 'more' }
                });
            }
            if (url.pathname.endsWith('/suggestions')) return Response.json({ data: [anime(2), anime(7), anime(8)] });
            if (url.pathname.endsWith('/1')) {
                assert.match(url.searchParams.get('fields'), /recommendations\{node\{[^}]*num_episodes[^}]*status/);
                return Response.json({
                    related_anime: [sequel(2), sequel(3), sequel(4), sequel(6), { ...anime(11), relation_type: 'prequel' }],
                    recommendations: [anime(3), {
                        node: { ...anime(7).node, num_episodes: 12, media_type: 'tv', status: 'finished_airing' },
                        num_recommendations: 8
                    }]
                });
            }
            if (url.pathname.endsWith('/4')) return Response.json({ recommendations: [anime(9)] });
            throw new Error('Unexpected MAL request');
        }
    });
    const result = await mal.forYou('token');
    assert.deepEqual(Array.from(result.sequels, entry => entry.id), [2, 3]);
    assert.equal(result.sequels[0].tracking.episodes, 3);
    assert.deepEqual(Array.from(result.recommendations, entry => entry.id), [7, 8]);
    assert.equal(result.recommendations[0].reason.title, 'Anime 1');
    assert.equal(result.recommendations[0].reason.score, 9);
    assert.equal(result.recommendations[0].episodes, 12);
    assert.equal(result.recommendations[0].format, 'tv');
    assert.equal(result.recommendations[0].airingStatus, 'finished_airing');
    assert.equal(result.recommendations[1].reason, null);
});

test('calendar reads airing list entries across pages and suggestions exclude tracked titles', async () => {
    const calls = [];
    const watching = { status: 'watching', num_episodes_watched: 3 };
    const planned = { status: 'plan_to_watch', num_episodes_watched: 0 };
    const anime = (id, status, broadcast) => ({ id, title: 'Anime ' + id, status, broadcast });
    const monday = { day_of_the_week: 'monday', start_time: '01:30' };
    const mal = loadModule('../utils/mal', { '../models/malConnection': {}, '../config/mysql': {}, './malSettings': {} }, {
        async fetch(url, options) {
            assert.equal(options.headers.Authorization, 'Bearer fixture');
            calls.push(url);
            if (url.pathname === '/v2/anime/suggestions') {
                assert.ok(url.searchParams.get('fields').includes('my_list_status'));
                return Response.json({
                    data: [
                        { node: { ...anime(1), my_list_status: watching } },
                        { node: anime(6) }
                    ],
                    paging: { next: 'more' }
                });
            }
            assert.equal(url.pathname, '/v2/users/@me/animelist');
            assert.ok(url.searchParams.get('fields').includes('broadcast'));
            if (url.searchParams.get('status') === 'plan_to_watch') {
                return Response.json({ data: [
                    { node: anime(1, 'currently_airing', monday), list_status: planned },
                    { node: anime(4, 'currently_airing', { day_of_the_week: 'friday', start_time: '24:05' }), list_status: planned }
                ] });
            }
            if (url.searchParams.get('offset') === '1000') {
                return Response.json({ data: [{ node: anime(3, 'currently_airing'), list_status: watching }] });
            }
            return Response.json({ data: [
                { node: anime(1, 'currently_airing', monday), list_status: watching },
                { node: anime(2, 'finished_airing', monday), list_status: watching },
                { node: anime(5, 'not_yet_aired'), list_status: planned }
            ], paging: { next: 'more' } });
        }
    });
    const entries = await mal.calendar('fixture');
    assert.deepEqual(Array.from(entries, item => item.id), [1, 3, 4]);
    assert.equal(entries[0].tracking.episodes, 3);
    assert.equal(entries[0].broadcast.day, 'monday');
    assert.equal(entries[1].broadcast, null);
    assert.equal(entries[2].broadcast.time, '24:05');
    const page = await mal.suggestions(24, 'fixture');
    assert.deepEqual(Array.from(page.items, item => item.id), [6]);
    assert.equal(page.more, true);
});

test('calendar links only an unambiguous episode with a matching MAL ID in accessible anime folders', async () => {
    const video = name => ({ name: name + '.mkv', relPath: Buffer.from(name).toString('base64') });
    const folder = (...names) => ({ videos: names.map(video), folders: {} });
    const catalog = {
        Anime: {
            'Pinned title': folder('[Group] Serie - 04v2 [1080p]'),
            'Cached title': { videos: [], folders: { 'Season 2': folder('Other Show S02E04') } },
            'Pinned season': { videos: [], folders: { 'Season 1': folder('Show S01E04'), 'Season 2': folder('Show S02E04') } },
            'Multiple seasons': { videos: [], folders: { 'Season 1': folder('Show S01E04'), 'Season 2': folder('Show S02E02') } },
            'Duplicate files': folder('Show S01E04', 'Show 1x04'),
            'Double episode': folder('Show S01E04-E05'),
            'Ambiguous A': folder('Show EP04'),
            'Ambiguous B': folder('Show EP03'),
            'No correspondence': folder('Show EP04')
        },
        Series: { 'Forbidden title': folder('Show EP04') }
    };
    const ids = { 'Pinned title': 1, 'Multiple seasons': 3, 'Duplicate files': 4, 'Double episode': 5, 'Ambiguous A': 6, 'Ambiguous B': 6 };
    const thumbnail = loadModule('../controllers/thumbnail', {
        'node:fs/promises': { realpath: async () => { throw new Error('No directory'); } },
        './video': { onCatalogRefresh() {}, getVideos: async () => catalog },
        '../utils/metadataCache': {
            read: async (_format, key) => JSON.parse(key)[2] === 'Cached title' ? Buffer.from('{"id":2,"provider":"mal"}') : undefined
        },
        '../utils/metadataOverrides': {
            read: async (_category, title) => {
                if (title === 'Pinned season') return { match: { id: 8, provider: 'mal', title: 'Season two', season: 2 } };
                return ids[title] ? { match: { id: ids[title], provider: 'mal' } } : {};
            }
        },
        '../utils/mal': {}
    });
    const entries = [1, 2, 3, 4, 5, 6, 7, 8].map(id => ({ id, episodes: 12, tracking: { episodes: 3 } }));
    assert.equal((await thumbnail.calendarEpisodes(entries, () => false)).size, 0);
    const links = await thumbnail.calendarEpisodes(entries, category => category === 'Anime');
    assert.equal(links.get(1).number, 4);
    assert.equal(links.get(1).name, '[Group] Serie - 04v2 [1080p].mkv');
    assert.equal(links.get(2).title, 'Cached title');
    assert.equal(links.get(8).name, 'Show S02E04.mkv');
    const playback = await thumbnail.playbackMalEpisode('Anime', 'Pinned season', video('Show S02E04').relPath);
    assert.equal(playback.id, 8);
    assert.equal(playback.number, 4);
    assert.equal(await thumbnail.playbackMalEpisode('Anime', 'Pinned season', video('Show S01E04').relPath), undefined);
    assert.equal(await thumbnail.playbackMalEpisode('Anime', 'Cached title', video('Other Show S02E04').relPath), undefined);
    for (const id of [3, 4, 5, 6, 7]) assert.equal(links.get(id), undefined);
    assert.equal((await thumbnail.recommendationLibrary(entries, () => false)).size, 0);
    const recommendations = await thumbnail.recommendationLibrary(entries, category => category === 'Anime');
    assert.equal(recommendations.get(1).inLibrary, true);
    assert.equal(recommendations.get(1).localEpisode.number, 4);
    assert.equal(recommendations.get(6).inLibrary, true);
    assert.equal(recommendations.get(6).localEpisode, undefined);
    assert.equal(recommendations.has(7), false);
});

test('playback advances only the next episode and leaves the MAL score intact', async () => {
    let watched = 2;
    let total = 4;
    let dates = {};
    const writes = [];
    const mal = loadModule('../utils/mal', {
        '../models/malConnection': {}, '../config/mysql': {}, './malSettings': {}
    }, {
        async fetch(url, options) {
            assert.equal(options.headers.Authorization, 'Bearer fixture');
            if (options.method === 'PATCH') {
                assert.equal(url.pathname, '/v2/anime/22/my_list_status');
                writes.push(Object.fromEntries(options.body));
                watched = Number(options.body.get('num_watched_episodes'));
                return Response.json({ status: options.body.get('status'), num_episodes_watched: watched, score: 9 });
            }
            assert.equal(url.pathname, '/v2/anime/22');
            return Response.json({ num_episodes: total, my_list_status: { status: 'watching', num_episodes_watched: watched, score: 9, ...dates } });
        }
    });
    const episode = number => ({ id: 22, title: 'Anime', number });
    assert.equal(await mal.episodeProgress(episode(4), 'fixture', true), null);
    assert.equal(await mal.episodeProgress(episode(2), 'fixture', true), null);
    assert.equal((await mal.episodeProgress(episode(3), 'fixture')).number, 3);
    assert.equal(writes.length, 0);
    await mal.episodeProgress(episode(3), 'fixture', true);
    assert.equal(await mal.episodeProgress(episode(3), 'fixture', true), null);
    await mal.episodeProgress(episode(4), 'fixture', true);
    const { finish_date: finished, ...lastWrite } = writes[1];
    assert.match(finished, /^\d{4}-\d{2}-\d{2}$/);
    assert.deepEqual([writes[0], lastWrite], [
        { status: 'watching', num_watched_episodes: '3' },
        { status: 'completed', num_watched_episodes: '4' }
    ]);

    watched = 0;
    total = 1;
    await mal.episodeProgress(episode(1), 'fixture', true);
    assert.match(writes[2].start_date, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(writes[2].finish_date, writes[2].start_date);

    watched = 0;
    dates = { start_date: '2024-01-01', finish_date: '2024-01-02' };
    await mal.update(22, { status: 'completed', episodes: 1 }, 'fixture');
    assert.deepEqual(writes[3], { status: 'completed', num_watched_episodes: '1' });
});

test('episode details expose the MAL tracking and total episodes', async () => {
    const mal = loadModule('../utils/mal', {
        '../models/malConnection': {}, '../config/mysql': {}, './malSettings': {}
    }, {
        async fetch(url, options) {
            assert.equal(options.headers.Authorization, 'Bearer fixture');
            if (url.pathname === '/v2/anime/22') {
                assert.equal(url.searchParams.get('fields'), 'num_episodes,my_list_status');
                return Response.json({ num_episodes: 12, my_list_status: { status: 'watching', num_episodes_watched: 3, score: 8 } });
            }
            assert.equal(url.pathname, '/v2/anime/23');
            return Response.json({ num_episodes: 0 });
        }
    });
    const details = await mal.episodeDetails({ id: 22, title: 'Anime', number: 4 }, 'fixture');
    assert.deepEqual({ ...details, tracking: details.tracking && { ...details.tracking } }, {
        id: 22, title: 'Anime', number: 4, watched: false, totalEpisodes: 12,
        tracking: { status: 'watching', episodes: 3, score: 8 }
    });
    const absent = await mal.episodeDetails({ id: 23, title: 'Otro', number: 1 }, 'fixture');
    assert.deepEqual({ ...absent }, {
        id: 23, title: 'Otro', number: 1, watched: null, totalEpisodes: 0, tracking: null
    });
});

test('remaining episode sort uses all pages and places unknown totals last', async () => {
    const calls = [];
    const entry = (id, total, watched) => ({
        node: { id, title: 'Anime ' + id, num_episodes: total },
        list_status: { status: 'watching', num_episodes_watched: watched }
    });
    const mal = loadModule('../utils/mal', {
        '../models/malConnection': {}, '../config/mysql': {}, './malSettings': {}
    }, {
        async fetch(url) {
            calls.push(url.searchParams);
            return url.searchParams.get('offset') === '1000'
                ? Response.json({ data: [entry(3, 12, 11)] })
                : Response.json({ data: [entry(1, 0, 3), entry(2, 12, 2)], paging: { next: 'more' } });
        }
    });
    const page = await mal.list('watching', 0, 'fixture', 'remaining');
    assert.deepEqual(Array.from(page.items, item => item.id), [3, 2, 1]);
    assert.equal(page.more, false);
    await mal.list('watching', 24, 'fixture', 'list_score');
    assert.deepEqual(calls.map(query => query.get('offset')), ['0', '1000', '24']);
    assert.equal(calls.at(-1).get('sort'), 'list_score');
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

test('statistics aggregate the full MAL list without counting duplicate entries or guessing durations', async () => {
    const calls = [];
    const action = { id: 1, name: 'Action' };
    const drama = { id: 2, name: 'Drama' };
    const studio = { id: 3, name: 'Studio' };
    const completed = {
        node: { id: 1, title: 'Completed', start_date: '1998-01-08', mean: 7.5, num_episodes: 12, media_type: 'tv', genres: [action, action], studios: [studio], average_episode_duration: 1200 },
        list_status: { status: 'completed', num_episodes_watched: 12, score: 9 }
    };
    const watching = {
        node: { id: 2, title: 'Watching', start_date: '2024', mean: 8, num_episodes: 4, media_type: 'tv', genres: [action, drama], studios: [studio] },
        list_status: { status: 'watching', num_episodes_watched: 3, score: 7 }
    };
    const planned = {
        node: { id: 3, title: 'Planned', media_type: 'movie', genres: [drama] },
        list_status: { status: 'plan_to_watch', num_episodes_watched: 0, score: 0 }
    };
    const mal = loadModule('../utils/mal', {
        '../models/malConnection': {}, '../config/mysql': {}, './malSettings': {}
    }, {
        async fetch(url, options) {
            assert.equal(url.pathname, '/v2/users/@me/animelist');
            assert.equal(options.headers.Authorization, 'Bearer fixture');
            const offset = url.searchParams.get('offset');
            calls.push(offset);
            return offset === '0' ? Response.json({ data: [completed, watching], paging: { next: 'more' } })
                : Response.json({ data: [watching, planned] });
        }
    });
    const stats = await mal.statistics('fixture');
    assert.deepEqual(calls, ['0', '1000']);
    assert.equal(stats.total, 3);
    assert.equal(stats.episodes, 15);
    assert.equal(stats.durationEpisodes, 12);
    assert.equal(stats.seconds, 14400);
    assert.equal(stats.rated, 2);
    assert.equal(stats.mean, 8);
    assert.equal(stats.byStatus.completed, 1);
    assert.equal(stats.byStatus.plan_to_watch, 1);
    assert.equal(stats.scores[8].titles[0].id, 1);
    assert.equal(stats.scores[6].titles.length, 1);
    assert.equal(stats.genres.find(group => group.name === 'Action').mean, 8);
    assert.equal(stats.genres.find(group => group.name === 'Drama').count, 1);
    assert.equal(stats.studios[0].rated, 2);
    assert.equal(stats.years.find(group => group.label === 'unknown').count, 1);
    assert.equal(stats.formats.find(group => group.label === 'tv').count, 2);
    const tv = stats.formats.find(group => group.label === 'tv');
    assert.equal(tv.episodes, 15);
    assert.equal(tv.durationEpisodes, 12);
    assert.equal(tv.seconds, 14400);
    assert.equal(stats.formats.find(group => group.label === 'movie').seconds, 0);
    assert.equal(stats.comparison.count, 2);
    assert.equal(stats.comparison.meanDifference, 0.25);
    assert.equal(stats.comparison.higher[0].difference, 1.5);
    assert.equal(stats.comparison.lower[0].difference, -1);
    assert.deepEqual(Array.from(stats.pending, item => item.remaining), [1, null]);
    assert.equal(stats.pending[0].tracking.episodes, 3);
    assert.deepEqual(Array.from(stats.decades, group => group.decade), [2020, 1990]);
    assert.equal(stats.decades[1].genres[0].mean, 9);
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

test('saga opened from a special follows the parent story and joins personal progress', async () => {
    const anime = (id, info = {}) => ({ id, title: 'Anime ' + id, num_episodes: 12, ...info });
    const relation = (type, id) => ({ relation_type: type, node: anime(id) });
    const details = {
        1: anime(1, { related_anime: [relation('sequel', 2)] }),
        2: anime(2, { related_anime: [relation('prequel', 1), relation('sequel', 3), relation('side_story', 4)] }),
        3: anime(3, { status: 'not_yet_aired', related_anime: [relation('prequel', 2)] }),
        4: anime(4, { media_type: 'special', related_anime: [relation('parent_story', 2), relation('alternative_version', 5)] })
    };
    const calls = [];
    let listUnavailable = false;
    const mal = loadModule('../utils/mal', {
        '../models/malConnection': {}, '../config/mysql': {}, './malSettings': { read: () => ({ id: 'fixture' }) }
    }, {
        async fetch(url) {
            calls.push(url.pathname);
            if (url.pathname === '/v2/users/@me/animelist') {
                if (listUnavailable) return Response.json({}, { status: 401 });
                return Response.json({ data: [
                    { node: anime(1), list_status: { status: 'completed', num_episodes_watched: 12 } },
                    { node: anime(2), list_status: { status: 'watching', num_episodes_watched: 3 } }
                ] });
            }
            return Response.json(details[url.pathname.split('/').at(-1)]);
        }
    });
    const guide = await mal.franchise(4, 'fixture-token');
    assert.deepEqual(Array.from(guide.items.filter(item => item.group === 'main'), item => item.id), [1, 2, 3]);
    assert.deepEqual(Array.from(guide.items.filter(item => item.group !== 'main'), item => item.group), ['extra', 'alternative']);
    assert.equal(guide.items.find(item => item.id === 2).tracking.episodes, 3);
    assert.equal(guide.items.find(item => item.id === 3).airingStatus, 'not_yet_aired');
    assert.equal(guide.nextId, 2);
    assert.equal(guide.trackingState, 'available');
    assert.equal(guide.partial, false);
    assert.equal(calls.filter(path => path === '/v2/anime/2').length, 1);

    listUnavailable = true;
    const fallback = await mal.franchise(4, 'fixture-token');
    assert.equal(fallback.trackingState, 'unavailable');
    assert.equal(fallback.nextId, undefined);
    assert.equal(fallback.items.length, guide.items.length);
});

test('detailed search requests extra fields and relatedAnime merges recommendations without duplicates', async () => {
    const calls = [];
    const node = (id, extra = {}) => ({
        id, title: 'Anime ' + id, start_date: '2024-01-01', media_type: 'tv', num_episodes: 12,
        average_episode_duration: 1440, mean: 8, source: 'manga', rating: 'pg_13',
        genres: [{ id: 1, name: 'Action' }], studios: [{ id: 2, name: 'Estudio' }], ...extra
    });
    const mal = loadModule('../utils/mal', { '../models/malConnection': {}, '../config/mysql': {}, './malSettings': { read: () => ({ id: 'fixture' }) } }, {
        process: { env: { MAL_CLIENT_ID: 'fixture' } },
        async fetch(url, options) {
            calls.push({ url, options });
            if (url.pathname === '/v2/anime') {
                return Response.json({ data: [{ node: node(5) }], paging: { next: 'more' } });
            }
            if (url.pathname === '/v2/anime/9001') {
                const entries = Array.from({ length: 20 }, (_, index) => ({ node: node(index + 1) }));
                return Response.json({
                    recommendations: [{ node: node(9001) }, ...entries.slice(0, 15)],
                    related_anime: entries.slice(10)
                });
            }
            throw new Error('Petición inesperada: ' + url.pathname);
        }
    });
    const detailed = await mal.search('Frieren', 24, 'fixture-token', true);
    const searchCall = calls.at(-1);
    const fields = searchCall.url.searchParams.get('fields').split(',');
    for (const field of ['status', 'genres', 'studios', 'average_episode_duration', 'source', 'rating', 'broadcast', 'my_list_status']) {
        assert.ok(fields.includes(field), 'Campo solicitado: ' + field);
    }
    assert.equal(searchCall.url.searchParams.get('offset'), '24');
    assert.equal(searchCall.options.headers.Authorization, 'Bearer fixture-token');
    assert.equal(detailed.more, true);
    assert.equal(detailed.items[0].studios[0], 'Estudio');

    const related = await mal.relatedAnime(9001, 'fixture-token');
    assert.equal(related.length, 18);
    assert.deepEqual(Array.from(related.slice(0, 3), item => item.id), [1, 2, 3]);
    assert.ok(related.every(item => item.id !== 9001));
    assert.equal(new Set(related.map(item => item.id)).size, related.length);
    assert.equal(related[0].studios[0], 'Estudio');
    assert.equal(related[0].source, 'manga');
    const detailCall = calls.find(call => call.url.pathname === '/v2/anime/9001');
    assert.match(detailCall.url.searchParams.get('fields'), /related_anime\{node\{/);
    assert.match(detailCall.url.searchParams.get('fields'), /recommendations\{node\{/);
    assert.equal(detailCall.options.headers.Authorization, 'Bearer fixture-token');
});

test('random draw uses the requested MAL list and avoids the preceding pick when possible', async () => {
    const router = { use() {} };
    for (const method of ['get', 'put', 'patch', 'delete']) router[method] = () => {};
    let explore;
    router.post = (path, ...handlers) => { if (path === '/explore') explore = handlers.at(-1); };
    const anime = id => ({ id, title: 'Anime ' + id, genreIds: [], studios: [], format: 'tv', episodes: 12 });
    const tracked = new Map([
        [1, { ...anime(1), tracking: { status: 'plan_to_watch', episodes: 0 } }],
        [2, { ...anime(2), tracking: { status: 'plan_to_watch', episodes: 0 } }],
        [3, { ...anime(3), tracking: { status: 'completed', episodes: 12 } }]
    ]);
    let token = 'fixture';
    let seasonCalls = 0;
    loadModule('../routes/mal', {
        express: { Router: () => router },
        'express-rate-limit': { rateLimit: () => () => {} },
        '../middleware/session': () => {},
        '../middleware/rol': () => () => {},
        '../models/malConnection': {},
        '../models/animeDismissal': { findAll: async () => [] },
        '../models/animeView': {},
        '../config/mysql': { sequelize: { transaction: async run => run({}) } },
        '../utils/metadataCache': { load: async (_type, _key, _ttl, generate) => generate() },
        '../utils/mal': {
            statuses: new Set(['plan_to_watch', 'completed']),
            clientId: () => 'fixture', oauthConfig: () => ({}), accessToken: async () => token,
            userAnimeList: async () => tracked,
            discover: async () => { seasonCalls++; return { items: [1, 2, 3, 4].map(anime) }; }
        },
        '../controllers/thumbnail': {
            recommendationLibrary: async () => new Map([[2, { inLibrary: true }]])
        },
        '../utils/accessPolicy': { canAccessCategory: async () => true }
    });
    async function draw(options) {
        const response = { code: 200, status(code) { this.code = code; return this; },
            json(body) { this.body = JSON.parse(JSON.stringify(body)); } };
        await explore({ user: { id: 1 }, body: { from: 2024, to: 2024, draw: true, ...options } }, response);
        return response;
    }
    const pending = await draw({ list: 'plan_to_watch', allPending: true, previousId: 1 });
    assert.equal(pending.body.count, 2);
    assert.equal(pending.body.items[0].id, 2);
    assert.equal(pending.body.items[0].inLibrary, true);
    assert.equal(seasonCalls, 0);
    const unlisted = await draw({ list: 'unlisted' });
    assert.deepEqual(unlisted.body.items.map(item => item.id), [4]);
    const local = await draw({ library: true });
    assert.deepEqual(local.body.items.map(item => item.id), [2]);
    token = null;
    assert.equal((await draw({ list: 'unlisted' })).code, 409);
});
