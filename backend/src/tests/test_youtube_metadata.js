const test = require('node:test');
const assert = require('node:assert/strict');
const { youtubeMetadata, createYoutubeMetadataEnricher } = require('../utils/youtubeMetadata');

test('normalizes title, artist and duration from YouTube metadata', () => {
    assert.deepEqual(youtubeMetadata({ title: '  Canción ', artists: ['Lena', 'Sol'], duration: 123.6 }), { title: 'Canción', artist: 'Lena, Sol', duration: 124 });
    assert.deepEqual(youtubeMetadata({ uploader: 'Lena - Topic', duration_string: '1:02:03' }), { title: '', artist: 'Lena', duration: 3723 });
    assert.deepEqual(youtubeMetadata({ duration: -1 }), { title: '', artist: '', duration: null });
});

test('enriches missing fields, shares lookups and caches results', async () => {
    let calls = 0;
    const enrich = createYoutubeMetadataEnricher({ readMetadata: async () => {
        calls++;
        return { channel: 'Lena - Topic', duration: 205 };
    } });
    const tracks = [{ id: 'abcdefghij1', title: 'Uno', artist: '', duration: null },
        { id: 'abcdefghij1', title: 'Dos', artist: 'Otro', duration: null },
        { id: 'abcdefghij2', title: 'Tres', artist: 'Completo', duration: 80 }];
    const result = await enrich(tracks);
    assert.deepEqual(result.map(({ artist, duration }) => [artist, duration]), [['Lena', 205], ['Otro', 205], ['Completo', 80]]);
    await enrich(tracks);
    assert.equal(calls, 1);
});

test('limits concurrent metadata lookups and preserves results when lookup fails', async () => {
    let running = 0, peak = 0;
    const enrich = createYoutubeMetadataEnricher({ concurrency: 2, readMetadata: async id => {
        running++; peak = Math.max(peak, running);
        await new Promise(resolve => setTimeout(resolve, 5));
        running--;
        if (id.endsWith('3')) throw new Error('unavailable');
        return { artist: 'Artista', duration: 90 };
    } });
    const tracks = [1, 2, 3, 4].map(n => ({ id: 'abcdefghij' + n, title: 'Tema', artist: '', duration: null }));
    const result = await enrich(tracks);
    assert.equal(peak, 2);
    assert.equal(result[2].duration, null);
    assert.equal(result[3].duration, 90);
});
