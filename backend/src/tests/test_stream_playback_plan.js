const assert = require('node:assert/strict');
const { test } = require('node:test');
const { directPlayback, canUseUnfilteredHls, segmentCut } = require('../utils/streamPlaybackPlan');

test('direct playback prefers the original and only falls back to a prepared single-audio file', () => {
    const original = { directPlay: true, audioStreams: [{}] };
    const incompatible = { ...original, directPlay: false };
    assert.equal(directPlayback(original, 0, undefined, true), 'original');
    assert.equal(directPlayback(incompatible, 0, undefined, true), 'prepared');
    assert.equal(directPlayback({ ...incompatible, audioStreams: [{}, {}] }, 0, undefined, true), undefined);
    assert.equal(directPlayback(original, 5, undefined, true), undefined);
    assert.equal(directPlayback(original, 0, { index: 2 }, true), undefined);
    assert.equal(directPlayback(original, 0, undefined, false), undefined);
});

test('HLS shares segment boundaries between the playlist and segment requests', () => {
    assert.equal(canUseUnfilteredHls(true, undefined), true);
    assert.equal(canUseUnfilteredHls(false, undefined), false);
    assert.equal(canUseUnfilteredHls(true, { index: 2 }), false);
    assert.deepEqual(segmentCut(2, 14, 6), { start: 12, duration: 2 });
    assert.equal(segmentCut(3, 14, 6), undefined);
    const remux = [{ start: 0, duration: 7 }, { start: 7, duration: 7 }];
    assert.deepEqual(segmentCut(1, 14, 6, remux), { start: 7, duration: 7 });
    assert.equal(segmentCut(2, 14, 6, remux), undefined);
});
