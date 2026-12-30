const assert = require('node:assert/strict');
const { test } = require('node:test');
const { isYoutubeId, resolveYoutubeAudio, forgetYoutubeAudio } = require('../utils/youtubeAudio');

const id = 'dQw4w9WgXcQ';
const future = Math.floor(Date.now() / 1000) + 3600;
const stream = 'https://rr1---sn-test.googlevideo.com/videoplayback?expire=' + future + '&itag=140';

test('validates YouTube video identifiers', () => {
    assert.equal(isYoutubeId(id), true);
    assert.equal(isYoutubeId('short'), false);
    assert.equal(isYoutubeId('dQw4w9WgXcQ&x=1'), false);
    assert.equal(isYoutubeId(undefined), false);
});

test('resolves audio URLs with yt-dlp and reuses the cache', async () => {
    let calls = 0;
    const run = async (command, args) => {
        calls++;
        assert.match(args.at(-1), /^https:\/\/music\.youtube\.com\/watch\?v=/);
        return { stdout: 'warning line\n' + stream + '\n' };
    };
    forgetYoutubeAudio(id);
    assert.equal(await resolveYoutubeAudio(id, { run }), stream);
    assert.equal(await resolveYoutubeAudio(id, { run }), stream);
    assert.equal(calls, 1);
    forgetYoutubeAudio(id);
    assert.equal(await resolveYoutubeAudio(id, { run }), stream);
    assert.equal(calls, 2);
});

test('rejects non-googlevideo output and reports yt-dlp failures', async () => {
    forgetYoutubeAudio('aaaaaaaaaaa');
    await assert.rejects(resolveYoutubeAudio('aaaaaaaaaaa', { run: async () => ({ stdout: 'https://example.com/file\n' }) }),
        error => error.status === 422 && /audio reproducible/.test(error.message));

    forgetYoutubeAudio('bbbbbbbbbbb');
    await assert.rejects(resolveYoutubeAudio('bbbbbbbbbbb', {
        run: async () => { throw Object.assign(new Error('private'), { stderr: 'ERROR: Private video' }); }
    }), error => error.status === 422 && /privado/.test(error.message));

    forgetYoutubeAudio('ccccccccccc');
    await assert.rejects(resolveYoutubeAudio('ccccccccccc', {
        run: async () => { throw Object.assign(new Error('missing'), { code: 'ENOENT' }); }
    }), error => error.status === 503 && /yt-dlp/.test(error.message));
});
