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
        youtube: options.youtube || []
    };
    const match = (row, where) => Object.entries(where).every(([key, value]) => row[key] === value);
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
            localRecommendationTracks: async () => []
        },
        '../utils/youtubeMetadata': {
            youtubeMetadata: () => ({ artist: '', duration: null }),
            enrichYoutubeTracks: async tracks => tracks
        },
        '../models/musicCollection': Collections,
        '../models/musicListening': { findAll: async () => state.listening },
        '../models/musicYoutubeListening': { findAll: async () => state.youtube },
        '../config/mysql': { sequelize: { literal: value => value } },
        '../utils/musicRecommendations': {
            recommendMusic: () => [],
            youtubeArtistQueries: () => []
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
