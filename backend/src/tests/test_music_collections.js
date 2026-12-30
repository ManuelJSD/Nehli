const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { test } = require('node:test');
const express = require('express');

const trackId = 'a'.repeat(64);
const playlistId = '11111111-1111-4111-8111-111111111111';

async function setup(options = {}) {
    const state = {
        collections: options.collections || [],
        listening: options.listening || [],
        youtube: options.youtube || [],
        votes: options.votes || [],
        recommendationArgs: []
    };
    const match = (row, where) => Object.entries(where).every(([key, value]) => row[key] === value);
    const RadioVotes = {
        async findAll({ where }) {
            return state.votes.filter(row => match(row, where)).map(row => ({ ...row }));
        },
        async upsert(row) {
            const index = state.votes.findIndex(item => match(item, row));
            if (index >= 0) state.votes[index] = { ...row };
            else state.votes.push({ ...row });
        },
        async destroy({ where }) {
            const before = state.votes.length;
            state.votes = state.votes.filter(row => !match(row, where));
            return before - state.votes.length;
        }
    };
    const Collections = {
        async destroy({ where }) {
            const before = state.collections.length;
            state.collections = state.collections.filter(row => !match(row, where));
            return before - state.collections.length;
        },
        async create(row) {
            state.collections.push({ ...row });
            return { ...row };
        },
        async upsert(row) {
            const index = state.collections.findIndex(item =>
                item.accountId === row.accountId && item.id === row.id && item.kind === row.kind);
            if (index >= 0) state.collections[index] = { ...state.collections[index], ...row };
            else state.collections.push({ ...row });
        },
        async findOne({ where }) {
            const row = state.collections.find(item => match(item, where));
            return row ? { ...row, update: async changes => Object.assign(row, changes) } : null;
        },
        async findAll({ where }) {
            return state.collections.filter(row => match(row, where)).map(row => ({ ...row }));
        }
    };
    const module = { exports: {} };
    const session = (req, res, next) => {
        const id = Number(req.get('test-account'));
        if (!id) return res.sendStatus(401);
        req.user = { id };
        next();
    };
    session.mediaSession = (req, res, next) => next();
    const dependencies = {
        express,
        '../middleware/session': session,
        '../middleware/rol': () => (req, res, next) => next(),
        '../utils/accessPolicy': {
            canAccessMusic: async () => true,
            requireMusic: (req, res, next) => next(),
            setMediaCookie: () => {}
        },
        '../utils/metadataCache': { notePlayback: (req, res, next) => next() },
        '../utils/youtubeAudio': { streamYoutubeAudio: (req, res) => res.sendStatus(200) },
        '../controllers/musica': {
            getCatalog: (req, res) => res.json({ albums: [], scanning: false }),
            getMusicas: async () => [],
            searchArtwork: async () => {},
            selectArtwork: async () => {},
            previewArtwork: async () => {},
            sendArtwork: (req, res) => res.sendStatus(404),
            playTrack: (req, res) => res.sendStatus(404),
            downloadTrack: (req, res) => res.sendStatus(404),
            hasLocalTrack: async id => id === trackId,
            localRecommendationTracks: async () => options.localTracks || [],
            lyricsInfo: async id => options.lyricsInfo?.(id)
        },
        '../utils/youtubeMetadata': {
            youtubeMetadata: () => ({ artist: '', duration: null }),
            enrichYoutubeTracks: async tracks => options.enrichTracks?.(tracks) || tracks
        },
        '../models/musicCollection': Collections,
        '../models/musicListening': { findAll: async () => state.listening },
        '../models/musicYoutubeListening': { findAll: async () => state.youtube },
        '../models/musicRadioVote': RadioVotes,
        '../config/mysql': { sequelize: { literal: value => value } },
        '../utils/musicRecommendations': {
            recommendMusic: (...args) => { state.recommendationArgs.push(args); return []; },
            youtubeArtistQueries: (...args) => { state.recommendationArgs.push(args); return []; },
            parseRadioVotes: rows => Object.fromEntries(rows.map(row => [row.key, row.score]))
        },
        '../utils/musicLyrics': {
            parseLrc: text => ({ synced: true, lines: [{ time: 0, text }] }),
            lookupLrclib: async info => options.lookupLrclib?.(info)
        }
    };
    vm.runInNewContext(fs.readFileSync(require.resolve('../routes/musica'), 'utf8'), {
        module, require: name => dependencies[name] || require(name)
    });
    const app = express();
    app.use(express.json());
    app.use('/api/musica', module.exports);
    const server = await new Promise(resolve => {
        const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    });
    const request = (account, endpoint, method = 'GET', body) => fetch(
        'http://127.0.0.1:' + server.address().port + endpoint,
        {
            method,
            headers: { 'test-account': String(account), 'content-type': 'application/json' },
            ...(body !== undefined && { body: JSON.stringify(body) })
        }
    );
    return { state, request, close: () => new Promise(resolve => server.close(resolve)) };
}

test('playlists can be created empty, updated, listed and deleted per account', async t => {
    const { state, request, close } = await setup({
        collections: [{ accountId: 2, id: playlistId, kind: 'playlist', name: 'Ajena', tracks: [] }]
    });
    t.after(close);

    const createdResponse = await request(1, '/api/musica/playlists/new', 'PUT', { name: '  Favoritas  ', tracks: [] });
    assert.equal(createdResponse.status, 200);
    const created = await createdResponse.json();
    assert.equal(created.name, 'Favoritas');
    assert.deepEqual(created.tracks, []);
    assert.equal(state.collections.length, 2);

    const invalid = await request(1, '/api/musica/playlists/new', 'PUT', { name: 'Mala', tracks: ['not-a-track'] });
    assert.equal(invalid.status, 400);
    const unnamed = await request(1, '/api/musica/playlists/new', 'PUT', { name: '   ', tracks: [] });
    assert.equal(unnamed.status, 400);

    const updated = await request(1, '/api/musica/playlists/' + created.id, 'PUT', {
        name: 'Favoritas 2', tracks: [trackId]
    });
    assert.equal(updated.status, 200);
    assert.deepEqual(await updated.json(), { id: created.id, name: 'Favoritas 2', tracks: [trackId] });

    assert.equal((await request(2, '/api/musica/playlists/' + created.id, 'DELETE')).status, 404);
    assert.equal((await request(1, '/api/musica/playlists/not-valid', 'DELETE')).status, 400);
    assert.equal((await request(1, '/api/musica/playlists/' + created.id, 'DELETE')).status, 204);
    assert.equal((await request(1, '/api/musica/playlists/' + created.id, 'DELETE')).status, 404);

    const collection = await (await request(1, '/api/musica/collection')).json();
    assert.deepEqual(collection.playlists, []);
    const other = await (await request(2, '/api/musica/collection')).json();
    assert.deepEqual(other.playlists.map(item => item.name), ['Ajena']);
});

test('history exposes recent local and YouTube plays with counts', async t => {
    const lastLocal = new Date('2026-12-27T10:00:00.000Z');
    const lastYoutube = new Date('2026-12-28T09:30:00.000Z');
    const { request, close } = await setup({
        listening: [{ accountId: 1, trackId, plays: 7, lastPlayed: lastLocal }],
        youtube: [{ accountId: 1, videoId: 'abc123def45', artist: 'Lena Vela', plays: 3, lastPlayed: lastYoutube }]
    });
    t.after(close);

    assert.equal((await request(0, '/api/musica/history')).status, 401);
    const response = await request(1, '/api/musica/history');
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
        local: [{ id: trackId, plays: 7, lastPlayed: lastLocal.toISOString() }],
        youtube: [{ id: 'abc123def45', artist: 'Lena Vela', plays: 3, lastPlayed: lastYoutube.toISOString() }]
    });
});

test('favorites and playlists accept YouTube references with origin and migrate legacy rows', async t => {
    const { state, request, close } = await setup({
        collections: [
            { accountId: 1, id: 'abc123def45', kind: 'favorite', name: null, tracks: null },
            { accountId: 1, id: playlistId, kind: 'playlist', name: 'Antigua', tracks: JSON.stringify([
                { id: 'abc123def45', origin: 'youtube' }, trackId, 'not-a-track'
            ]) }
        ]
    });
    t.after(close);

    assert.equal((await request(1, '/api/musica/favorites/youtube:abc123def45', 'PUT', { favorite: true })).status, 204);
    assert.equal((await request(1, '/api/musica/favorites/youtube:short', 'PUT', { favorite: true })).status, 400);
    const stored = state.collections.find(row => row.kind === 'favorite' && row.id === 'abc123def45');
    assert.equal(stored.origin, 'youtube');

    const response = await request(1, '/api/musica/collection');
    const collection = await response.json();
    assert.deepEqual(collection.favorites, ['youtube:abc123def45']);
    assert.deepEqual(collection.playlists, [{ id: playlistId, name: 'Antigua', tracks: ['youtube:abc123def45', trackId] }]);

    assert.equal((await request(1, '/api/musica/favorites/abc123def45', 'PUT', { favorite: false })).status, 204);
    assert.equal(state.collections.some(row => row.kind === 'favorite' && row.id === 'abc123def45'), false);

    const created = await request(1, '/api/musica/playlists/new', 'PUT', {
        name: 'Mixta', tracks: [trackId, 'youtube:abc123def45']
    });
    assert.equal(created.status, 200);
    assert.deepEqual((await created.json()).tracks, [trackId, 'youtube:abc123def45']);
    const bare = await request(1, '/api/musica/playlists/new', 'PUT', { name: 'Mala', tracks: ['abc123def45'] });
    assert.equal(bare.status, 400);
});

test('radio votes are stored, listed, deleted and passed to recommendations with exclusions', async t => {
    const { state, request, close } = await setup({
        localTracks: [{ id: trackId, artist: 'Lena Vela', albumId: 'album-1', year: 1994 }],
        votes: [
            { accountId: 1, key: 'artist:Lena Vela', score: 3 },
            { accountId: 2, key: 'artist:Otra', score: -2 }
        ]
    });
    t.after(close);

    assert.equal((await request(1, '/api/musica/radio-votes', 'PUT', { key: 'artist:Lena Vela', score: 1.5 })).status, 400);
    assert.equal((await request(1, '/api/musica/radio-votes', 'PUT', { key: 'local:' + trackId, score: -1 })).status, 204);
    assert.equal((await request(1, '/api/musica/radio-votes', 'PUT', { key: 'youtube:abc123def45', score: 2 })).status, 204);
    assert.equal((await request(1, '/api/musica/radio-votes', 'PUT', { key: 'artist:Otra', score: 0 })).status, 204);
    assert.equal((await request(1, '/api/musica/radio-votes', 'PUT', { key: 'bad:key', score: 1 })).status, 400);

    const votes = await (await request(1, '/api/musica/radio-votes')).json();
    assert.deepEqual(votes.votes, { 'artist:Lena Vela': 3, ['local:' + trackId]: -1, 'youtube:abc123def45': 2 });
    assert.deepEqual(await (await request(2, '/api/musica/radio-votes')).json(), {
        votes: { 'artist:Otra': -2 }
    });

    assert.equal((await request(1, '/api/musica/radio-votes', 'PUT', { key: 'youtube:abc123def45', score: 0 })).status, 204);
    assert.equal(state.votes.some(row => row.key === 'youtube:abc123def45'), false);

    const recommendations = await request(1, '/api/musica/recommendations?exclude=' + trackId + ',invalid');
    assert.equal(recommendations.status, 200);
    const [, , , , , , radio, excluded] = state.recommendationArgs[0];
    assert.deepEqual(JSON.parse(JSON.stringify(radio)), { 'artist:Lena Vela': 3, ['local:' + trackId]: -1 });
    assert.deepEqual(Array.from(excluded), [trackId]);
});

test('lyrics endpoint serves local .lrc, falls back to LRCLIB and validates YouTube metadata', async t => {
    let lookups = 0;
    const { request, close } = await setup({
        lyricsInfo: async id => id === trackId
            ? { text: '[00:01.50]Hola', title: 'Tema', artist: 'Lena Vela', duration: 180 }
            : id === 'f'.repeat(64) ? { title: 'Sin letra', artist: 'Lena Vela', duration: 200 } : undefined,
        lookupLrclib: async info => {
            lookups++;
            return info.title === 'Sin letra' ? undefined : { source: 'lrclib', synced: false, lines: [{ time: null, text: info.title }] };
        }
    });
    t.after(close);

    const local = await request(1, '/api/musica/lyrics/' + trackId);
    assert.equal(local.status, 200);
    assert.deepEqual(await local.json(), { source: 'local', synced: true, lines: [{ time: 0, text: '[00:01.50]Hola' }] });

    const missing = await request(1, '/api/musica/lyrics/' + 'f'.repeat(64));
    assert.equal(missing.status, 404);
    assert.equal(lookups, 1);
    assert.equal((await request(1, '/api/musica/lyrics/' + 'f'.repeat(64))).status, 404);
    assert.equal(lookups, 1);

    assert.equal((await request(1, '/api/musica/lyrics/unknown')).status, 400);
    assert.equal((await request(1, '/api/musica/lyrics/abc123def45')).status, 400);
    const youtube = await request(1, '/api/musica/lyrics/abc123def45?title=Hola&artist=Lena%20Vela');
    assert.equal(youtube.status, 200);
    assert.deepEqual(await youtube.json(), { source: 'lrclib', synced: false, lines: [{ time: null, text: 'Hola' }] });
    assert.equal((await request(1, '/api/musica/lyrics/abc123def45?title=Hola&artist=Lena%20Vela')).status, 200);
    assert.equal(lookups, 2);
});

test('YouTube download endpoint validates identifiers', async t => {
    const { request, close } = await setup();
    t.after(close);

    const response = await request(1, '/api/musica/youtube-download/not-an-id');
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /identificador/);
});

test('YouTube metadata endpoint groups batch lookups and filters invalid or duplicate ids', async t => {
    let received;
    const { request, close } = await setup({
        enrichTracks: async tracks => {
            received = tracks;
            return tracks.map(track => ({ id: track.id, title: 'Tema ' + track.id.slice(0, 3), artist: 'Lena Vela', duration: 210 }));
        }
    });
    t.after(close);

    const response = await request(1, '/api/musica/youtube-metadata?ids=abc123def45,bad,abc123def45,zyxwvutsrqp');
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { tracks: [
        { id: 'abc123def45', title: 'Tema abc', artist: 'Lena Vela', duration: 210 },
        { id: 'zyxwvutsrqp', title: 'Tema zyx', artist: 'Lena Vela', duration: 210 }
    ] });
    assert.deepEqual(Array.from(received, track => track.id), ['abc123def45', 'zyxwvutsrqp']);
    assert.deepEqual(await (await request(1, '/api/musica/youtube-metadata?ids=bad')).json(), { tracks: [] });
});
