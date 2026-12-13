const assert = require('node:assert/strict');
const { test } = require('node:test');
const { youtubeMaxMinutes, youtubeImportFailure } = require('../utils/youtubeImportFailure');

test('accepts a 65-minute past live session and reports longer videos precisely', () => {
    assert.equal(youtubeMaxMinutes, 120);
    const fixture = seconds => ({ stdout: 'NEHLI_INFO:' + seconds + ':was_live\n' });
    assert.match(youtubeImportFailure(fixture(3906))[1], /sin guardar/);
    assert.match(youtubeImportFailure(fixture(7200))[1], /sin guardar/);
    assert.match(youtubeImportFailure(fixture(7201))[1], /120 min 1 s/);
    assert.match(youtubeImportFailure({ stdout: 'NEHLI_INFO:NA:is_live\n' })[1], /directo/);
});

test('separates download size, time, signature, unavailable video and disk errors', () => {
    assert.equal(youtubeImportFailure({ stdout: '[download] File is larger than max-filesize' })[0], 413);
    assert.equal(youtubeImportFailure({ killed: true })[0], 504);
    assert.equal(youtubeImportFailure({ stderr: 'No space left on device' })[0], 507);
    assert.match(youtubeImportFailure({ stderr: '[youtube] Signature solving failed' })[1], /firma/);
    assert.match(youtubeImportFailure({ stderr: 'ERROR: Private video' })[1], /privado/);
    assert.match(youtubeImportFailure({ stderr: 'ERROR: Postprocessing: ffmpeg not found' })[1], /FFmpeg/);
});
