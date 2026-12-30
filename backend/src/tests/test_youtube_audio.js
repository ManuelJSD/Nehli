const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { isYoutubeId, resolveYoutubeAudio, forgetYoutubeAudio } = require('../utils/youtubeAudio');
const { youtubeDownloadFilename, fetchYoutubeMp3 } = require('../utils/youtubeDownload');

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

test('builds safe MP3 filenames for YouTube downloads', () => {
    assert.equal(youtubeDownloadFilename('"Tema: prueba / demo"', id), 'Tema prueba demo [dQw4w9WgXcQ].mp3');
    assert.equal(youtubeDownloadFilename('', id), 'YouTube-dQw4w9WgXcQ.mp3');
    assert.equal(youtubeDownloadFilename('"..."', id), 'YouTube-dQw4w9WgXcQ.mp3');
});

test('downloads YouTube audio as MP3 and removes temporary files', async t => {
    const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'nehli-download-test-'));
    t.after(() => fs.rm(tempRoot, { recursive: true, force: true }));
    let received;
    const result = await fetchYoutubeMp3(id, {
        tempRoot,
        run: async (command, args) => {
            received = { command, args };
            const output = args[args.indexOf('--output') + 1];
            await fs.writeFile(output.replace('%(ext)s', 'mp3'), 'audio');
            return { stdout: 'NEHLI_INFO:180:not_live\n"Tema: prueba / demo"\n', stderr: '' };
        }
    });
    assert.match(received.args.at(-1), new RegExp('watch\\?v=' + id + '$'));
    assert.ok(received.args.includes('mp3'));
    assert.equal(result.filename, 'Tema prueba demo [dQw4w9WgXcQ].mp3');
    assert.equal(path.basename(result.file), 'track.mp3');
    assert.equal(await fs.readFile(result.file, 'utf8'), 'audio');
    await result.cleanup();
    await assert.rejects(fs.stat(result.file));
});

test('maps YouTube download failures and cleans its staging folder', async t => {
    const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'nehli-download-test-'));
    t.after(() => fs.rm(tempRoot, { recursive: true, force: true }));
    let staging;
    await assert.rejects(fetchYoutubeMp3(id, {
        tempRoot,
        run: async (command, args) => {
            staging = path.dirname(args[args.indexOf('--output') + 1]);
            throw Object.assign(new Error('failed'), { stderr: 'ERROR: Private video' });
        }
    }), error => error.status === 422 && /privado/.test(error.message));
    assert.ok(staging);
    await assert.rejects(fs.stat(staging));
    await assert.rejects(fetchYoutubeMp3('bad'), error => error.status === 400);
});
