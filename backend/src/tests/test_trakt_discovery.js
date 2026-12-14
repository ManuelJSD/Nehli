const assert = require('node:assert/strict');
const { test } = require('node:test');
const { discoverTitles } = require('../utils/trakt');

test('Trakt discovery paginates title search and keeps the metadata used by filters', async t => {
    const title = {
        ids: { trakt: 123 }, title: 'Arrival', year: 2016, rating: 8,
        runtime: 116, genres: ['science-fiction', 'drama', 'drama'], status: 'released'
    };
    const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify([{ movie: title }]), {
        headers: { 'x-pagination-page-count': '3' }
    }));
    const result = await discoverTitles({ type: 'movie', chart: 'popular', page: 2, clientId: 'test', query: 'Arrival' });
    const [url] = fetch.mock.calls[0].arguments;
    assert.equal(url.pathname, '/search/movie');
    assert.equal(url.searchParams.get('query'), 'Arrival');
    assert.equal(url.searchParams.get('page'), '2');
    assert.equal(result.more, true);
    assert.deepEqual(result.items[0].genres, ['science-fiction', 'drama']);
    assert.equal(result.items[0].status, 'released');
    assert.equal(result.items[0].runtime, 116);
});
