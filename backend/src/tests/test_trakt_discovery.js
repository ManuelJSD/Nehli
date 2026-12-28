const assert = require('node:assert/strict');
const { test } = require('node:test');
const { discoverTitles, discoverAllTitles } = require('../utils/trakt');

test('Trakt discovery paginates title search and keeps the metadata used by filters', async t => {
    const title = {
        ids: { trakt: 123 }, title: 'Arrival', year: 2016, rating: 8, votes: 1234, runtime: 116,
        genres: ['science-fiction', 'drama', 'drama'], status: 'released', certification: 'PG-13',
        language: 'en', country: 'us', network: 'Paramount', released: '2016-11-10',
        first_aired: '2016-11-10T00:00:00.000Z'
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
    assert.equal(result.items[0].votes, 1234);
    assert.equal(result.items[0].certification, 'PG-13');
    assert.equal(result.items[0].language, 'en');
    assert.equal(result.items[0].country, 'us');
    assert.equal(result.items[0].network, 'Paramount');
    assert.equal(result.items[0].released, '2016-11-10');
    assert.equal(result.items[0].firstAired, '2016-11-10T00:00:00.000Z');
    assert.equal(result.items[0].rank, 25);
});

test('filtered discovery collects matches beyond the first Trakt page', async t => {
    const fetch = t.mock.method(globalThis, 'fetch', async url => {
        const page = Number(url.searchParams.get('page'));
        return new Response(JSON.stringify([{ ids: { trakt: page }, title: 'Title ' + page, rating: 6 + page }]), {
            headers: { 'x-pagination-page-count': '2', 'x-pagination-item-count': '2' }
        });
    });
    const filters = { genres: 'drama', years: '2021-2026', ratings: '70-100' };
    const result = await discoverAllTitles({ type: 'movie', chart: 'popular', clientId: 'filtered-test', filters });
    assert.deepEqual(result.items.map(item => item.rating), [7, 8]);
    assert.equal(result.more, false);
    assert.equal(result.partial, false);
    assert.equal(result.warning, '');
    assert.deepEqual(fetch.mock.calls.map(call => call.arguments[0].searchParams.get('page')), ['1', '2']);
    for (const { arguments: [url] } of fetch.mock.calls) {
        for (const [filter, value] of Object.entries(filters)) assert.equal(url.searchParams.get(filter), value);
    }
});

test('discovery reports an oversized query as partial results with a warning', async t => {
    const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('[]', {
        headers: { 'x-pagination-page-count': '11', 'x-pagination-item-count': '1001' }
    }));
    const result = await discoverAllTitles({ type: 'show', chart: 'popular', clientId: 'oversized-test' });
    assert.deepEqual(result.items, []);
    assert.equal(result.more, false);
    assert.equal(result.total, 1001);
    assert.equal(result.partial, true);
    assert.match(result.warning, /parciales/);
    assert.equal(fetch.mock.callCount(), 1);
});

test('discovery keeps collected titles and flags partial results when a later page fails', async t => {
    t.mock.method(globalThis, 'fetch', async url => {
        const page = Number(url.searchParams.get('page'));
        if (page === 2) return new Response('error', { status: 502 });
        return new Response(JSON.stringify([{ ids: { trakt: 900 + page }, title: 'Title', rating: 8 }]), {
            headers: { 'x-pagination-page-count': '2', 'x-pagination-item-count': '2' }
        });
    });
    const result = await discoverAllTitles({ type: 'movie', chart: 'popular', clientId: 'later-failure-test' });
    assert.deepEqual(result.items.map(item => item.id), [901]);
    assert.equal(result.partial, true);
    assert.match(result.warning, /incompletos/);
});
