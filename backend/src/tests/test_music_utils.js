const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
    isTrackRef, splitTrackRef, normalizePlaylistTracks, migrateMusicCollections
} = require('../utils/musicTracks');
const { parseLrc, lookupLrclib } = require('../utils/musicLyrics');
const { recommendMusic, parseRadioVotes } = require('../utils/musicRecommendations');

const localId = 'b'.repeat(64);
const youtubeId = 'abc123def45';

test('track references accept local hashes and prefixed YouTube ids', () => {
    assert.equal(isTrackRef(localId), true);
    assert.equal(isTrackRef('youtube:' + youtubeId), true);
    assert.equal(isTrackRef(youtubeId), false);
    assert.equal(isTrackRef('youtube:bad'), false);
    assert.deepEqual(splitTrackRef(localId), { id: localId, origin: 'local' });
    assert.deepEqual(splitTrackRef('youtube:' + youtubeId), { id: youtubeId, origin: 'youtube' });
    assert.equal(splitTrackRef('youtube:bad'), undefined);
});

test('playlist tracks normalize legacy objects and drop invalid values', () => {
    assert.deepEqual(normalizePlaylistTracks(JSON.stringify([
        localId, 'youtube:' + youtubeId, youtubeId, 'invalid',
        { id: youtubeId, origin: 'youtube' }, { id: localId }, { id: 'bad', origin: 'youtube' }
    ])), [localId, 'youtube:' + youtubeId, 'youtube:' + youtubeId, localId]);
    assert.deepEqual(normalizePlaylistTracks('not json'), []);
    assert.deepEqual(normalizePlaylistTracks(null), []);
});

test('migration adds origin and rewrites legacy favorites and playlists', async () => {
    const queries = [];
    const columns = [];
    const sequelize = {
        getQueryInterface: () => ({
            describeTable: async () => ({}),
            addColumn: async (table, column, options) => columns.push([table, column, options])
        }),
        query: async (sql, options) => {
            queries.push({ sql, options });
            if (sql.startsWith('SELECT')) return [[
                { accountId: 1, id: youtubeId, kind: 'favorite', origin: 'local', tracks: null },
                { accountId: 1, id: localId, kind: 'favorite', origin: 'local', tracks: null },
                { accountId: 1, id: 'list', kind: 'playlist', origin: 'local', tracks: JSON.stringify(['youtube:' + youtubeId, 'bad']) },
                { accountId: 1, id: 'clean', kind: 'playlist', origin: 'local', tracks: JSON.stringify([localId]) }
            ]];
            return [[], []];
        }
    };
    await migrateMusicCollections(sequelize);
    assert.deepEqual(columns, [['music_collections', 'origin',
        { type: 'VARCHAR(16)', allowNull: false, defaultValue: 'local' }]]);
    assert.equal(queries.filter(query => query.sql.startsWith('UPDATE')).length, 2);
    assert.deepEqual(queries[1].options.replacements, ['youtube', 1, youtubeId, 'favorite']);
    assert.deepEqual(queries[2].options.replacements,
        [JSON.stringify(['youtube:' + youtubeId]), 1, 'list', 'playlist']);

    const withoutTable = { getQueryInterface: () => ({ describeTable: async () => { throw new Error('missing'); } }) };
    await migrateMusicCollections(withoutTable);
});

test('parseLrc handles metadata, offsets, multiple timestamps and plain fallback', () => {
    const parsed = parseLrc('\uFEFF[ar:Lena Vela]\n[offset:-500]\n[00:01.50][00:10]Hola\n[00:05.25]Mundo\n');
    assert.equal(parsed.synced, true);
    assert.deepEqual(parsed.lines, [
        { time: 1, text: 'Hola' },
        { time: 4.75, text: 'Mundo' },
        { time: 9.5, text: 'Hola' }
    ]);
    const plain = parseLrc('Primera línea\n\nSegunda línea');
    assert.equal(plain.synced, false);
    assert.deepEqual(plain.lines, [
        { time: null, text: 'Primera línea' },
        { time: null, text: 'Segunda línea' }
    ]);
});

test('lookupLrclib uses exact match then ranked search with synced lyrics', async () => {
    const calls = [];
    const responses = [
        { status: 404, ok: false, json: async () => ({}) },
        { status: 200, ok: true, json: async () => ([
            { trackName: 'Otra', artistName: 'Lena Vela', duration: 180, plainLyrics: 'No' },
            { trackName: 'Hola', artistName: 'Lena Vela', duration: 181, syncedLyrics: '[00:01.00]Hola' }
        ]) }
    ];
    const fetchMock = async (url, init) => {
        calls.push({ url: url.href, init });
        return responses.shift();
    };
    const result = await lookupLrclib({ title: 'Hola', artist: 'Lena Vela', duration: 180 },
        { fetch: fetchMock, base: 'https://lyrics.test/' });
    assert.equal(result.source, 'lrclib');
    assert.equal(result.synced, true);
    assert.deepEqual(result.lines, [{ time: 1, text: 'Hola' }]);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].url, 'https://lyrics.test/api/get?track_name=Hola&artist_name=Lena+Vela&duration=180');
    assert.match(calls[1].url, /^https:\/\/lyrics\.test\/api\/search\?/);
    assert.equal(calls[0].init.redirect, 'error');
    assert.match(calls[0].init.headers['User-Agent'], /^Nehli\//);

    const exact = await lookupLrclib({ title: 'Hola', artist: 'Lena Vela', duration: 180 }, {
        fetch: async () => ({ status: 200, ok: true, json: async () => ({
            syncedLyrics: '', plainLyrics: 'Solo texto'
        }) })
    });
    assert.deepEqual(exact, { source: 'lrclib', synced: false, lines: [{ time: null, text: 'Solo texto' }] });
    assert.equal(await lookupLrclib({ title: '  ' }, { fetch: fetchMock }), undefined);
});

test('recommendations use radio votes, albums, decades, exclusions and artist variety', () => {
    const parsed = parseRadioVotes([
        { key: 'artist:Lena Vela', score: 2 },
        { key: 'youtube:abc123def45', score: 1 },
        { key: 'local:' + localId, score: -1 }
    ]);
    assert.deepEqual(parsed, { tracks: { [localId]: -1, [youtubeId]: 1 }, artists: { 'lena vela': 2 } });

    const tracks = [
        { id: 'fav', artist: 'Lena Vela', albumId: 'album-1', year: 1994 },
        { id: 'album', artist: 'Invitado', albumId: 'album-1', year: 2001 },
        { id: 'decade', artist: 'Otra Voz', albumId: 'album-2', year: 1996 },
        { id: 'radio', artist: 'Sin Relación' },
        { id: 'excluido', artist: 'Lena Vela', albumId: 'album-9', year: 2005 }
    ];
    const result = recommendMusic(tracks, [], ['fav'], [], 8, Date.now(), {
        tracks: { radio: 2 }, artists: {}
    }, ['excluido']);
    const reasons = Object.fromEntries(result.map(item => [item.id, item.reason]));
    assert.equal(reasons.album, 'Mismo álbum');
    assert.equal(reasons.radio, 'Según tus votos de radio');
    assert.equal(reasons.decade, 'Misma década');
    assert.equal(result.some(item => item.id === 'excluido'), false);

    const decadeOnly = recommendMusic([
        { id: 'fav', artist: 'Lena Vela', albumId: 'a', year: 1994 },
        { id: 'noventa', artist: 'Otro', albumId: 'b', year: 1999 }
    ], [], ['fav'], []);
    assert.deepEqual(decadeOnly, [{ id: 'noventa', reason: 'Misma década' }]);

    const diverse = ['A', 'B', 'C'].flatMap(artist => Array.from({ length: 4 }, (_, index) => ({
        id: artist + index, artist, albumId: 'album-' + artist + index, year: 2000
    })));
    const picked = recommendMusic(diverse, [], [], [], 6, Date.now(),
        { tracks: {}, artists: { A: 2, B: 2, C: 2 } });
    assert.equal(picked.length, 6);
    for (const artist of ['A', 'B', 'C']) {
        assert.equal(picked.filter(item => item.id.startsWith(artist)).length, 2);
    }

    const negativeArtist = recommendMusic([
        { id: 'evitar', artist: 'Ruido', albumId: 'c', year: 2000 }
    ], [], [], [], 10, Date.now(), { tracks: {}, artists: { ruido: -3 } });
    assert.deepEqual(negativeArtist, []);
    const positiveArtist = recommendMusic([
        { id: 'gusta', artist: 'Ruido', albumId: 'c', year: 2000 }
    ], [], [], [], 10, Date.now(), { tracks: {}, artists: { ruido: 2 } });
    assert.equal(positiveArtist.length, 1);
});

test('recommendations decay playlist affinity based on recent plays', () => {
    const now = Date.parse('2026-12-29T00:00:00Z');
    const tracks = [
        { id: 'a', artist: 'Uno', albumId: 'uno' },
        { id: 'b', artist: 'Dos', albumId: 'dos' }
    ];
    const recent = recommendMusic(tracks, [{ trackId: 'a', plays: 1, lastPlayed: new Date(now) }], [], [['a', 'b']], 5, now);
    assert.equal(recent.find(item => item.id === 'b')?.reason, 'En tus listas');
    const invalid = recommendMusic(tracks, [{ trackId: 'a', plays: 1, lastPlayed: 'fecha mala' }], [], [['a', 'b']], 5, now);
    assert.deepEqual(invalid, []);
});
