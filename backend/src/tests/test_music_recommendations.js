const test = require('node:test');
const assert = require('node:assert/strict');
const { recommendMusic, youtubeArtistQueries } = require('../utils/musicRecommendations');

const tracks = [
    { id: 'a', artist: 'Música A' },
    { id: 'b', artist: ' música a ' },
    { id: 'c', artist: 'Otro' },
    { id: 'd', artist: 'Sin relación' }
];

test('favorites suggest other tracks by the same artist without repeating favorites', () => {
    const result = recommendMusic(tracks, [], ['a'], []);
    assert.deepEqual(result.map(item => item.id), ['b']);
});

test('listening history and playlists provide recommendations', () => {
    const now = Date.now();
    const result = recommendMusic(tracks, [{ trackId: 'a', plays: 3, lastPlayed: new Date(now) }],
        [], [['a', 'c']], 10, now);
    assert.deepEqual(new Set(result.map(item => item.id)), new Set(['b', 'c']));
    assert.equal(result.find(item => item.id === 'c').reason, 'En tus listas');
});

test('no history or favorites yields an empty result and missing tracks are ignored', () => {
    assert.deepEqual(recommendMusic(tracks, [], [], []), []);
    assert.deepEqual(recommendMusic(tracks, [{ trackId: 'missing' }], ['missing'], []), []);
});

test('unknown artists do not match one another', () => {
    assert.deepEqual(recommendMusic([{ id: 'a', artist: 'Artista desconocido' },
        { id: 'b', artist: 'Artista desconocido' }], [], ['a'], []), []);
});
test('YouTube suggestions combine listening and favorites across sources', () => {
    const now = Date.now();
    const queries = youtubeArtistQueries(tracks, [{ trackId: 'c', plays: 2, lastPlayed: now }],
        ['a', 'b'], [{ artist: ' música a ', plays: 2, lastPlayed: now },
            { artist: 'Artista de YouTube', plays: 3, lastPlayed: now }], 3, now);
    assert.deepEqual(queries, ['Música A', 'Artista de YouTube', 'Otro']);
});

test('YouTube suggestions ignore unknown artists and missing tracks', () => {
    assert.deepEqual(youtubeArtistQueries([], [{ trackId: 'missing' }], ['missing'],
        [{ artist: 'Artista desconocido', plays: 2, lastPlayed: Date.now() }]), []);
});

test('YouTube suggestions respect the limit and recent listening', () => {
    const now = Date.now();
    assert.deepEqual(youtubeArtistQueries([], [], [], [
        { artist: 'Antiguo', plays: 1, lastPlayed: now - 100 * 86400000 },
        { artist: 'Reciente', plays: 1, lastPlayed: now }
    ], 1, now), ['Reciente']);
});