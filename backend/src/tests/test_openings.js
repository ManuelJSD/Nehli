const assert = require('node:assert/strict');
const { test } = require('node:test');
const { matchPair, consensus } = require('../utils/openingMatch');
const { seasons } = require('../utils/openingAnalysis');

function fingerprint(seed, size) {
    return Uint32Array.from({ length: size }, () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed;
    });
}

test('finds an opening at different offsets and requires agreement from two other episodes', async () => {
    const shared = fingerprint(42, 320);
    const episode = (seed, offset) => {
        const data = fingerprint(seed, 720);
        data.set(shared, offset);
        return data;
    };
    const first = episode(5, 120);
    const a = await matchPair(first, episode(7, 40));
    const b = await matchPair(first, episode(9, 250));
    assert.equal(a.offset, -80);
    assert.equal(b.offset, 130);
    assert.equal(consensus([a]), undefined);
    const opening = consensus([a, b]);
    assert.ok(opening.start > 14 && opening.start < 16);
    assert.ok(opening.end > 53 && opening.end < 55);
    const ending = consensus([a, b], 850);
    assert.ok(ending.start > 864 && ending.start < 866);
    assert.ok(ending.end > 903 && ending.end < 905);
    assert.equal(await matchPair(first, fingerprint(11, 720)), undefined);
    assert.equal(await matchPair(new Uint32Array(400), new Uint32Array(400)), undefined);
});

test('groups by season in filenames or folders and keeps unclassified episodes separate', () => {
    const file = (name, relPath) => ({ name, relPath });
    const nested = file('Chapter 1.mkv', 'one');
    const groups = seasons({ videos: [nested, file('Show S03E02.mkv', 'two'), file('Unknown.mkv', 'three')],
        folders: { 'Temporada 2': { folders: { Extra: { videos: [nested] } } } } });
    assert.deepEqual([...groups].map(([season, files]) => [season, files.map(entry => entry.relPath)]),
        [['2', ['one']], ['3', ['two']], ['unclassified', ['three']]]);
});
