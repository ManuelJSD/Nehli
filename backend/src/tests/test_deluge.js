const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const deluge = require('../utils/deluge');

test('accepts private Deluge Web addresses and BitTorrent magnets', () => {
    assert.equal(deluge.endpoint('http://localhost:8112'), 'http://127.0.0.1:8112/json');
    assert.equal(deluge.endpoint('https://192.168.1.25/deluge/json/'), 'https://192.168.1.25/deluge/json');
    assert.equal(deluge.endpoint('http://169.254.169.254'), null);
    assert.equal(deluge.endpoint('https://example.com'), null);
    assert.equal(deluge.endpoint('http://user:pass@127.0.0.1'), null);
    assert.equal(deluge.endpoint('http://127.0.0.1?redirect=1'), null);
    const link = 'magnet:?xt=urn:btih:' + 'a'.repeat(40);
    assert.equal(deluge.magnet(link), link);
    assert.equal(deluge.magnet('https://example.com/a.torrent'), null);
    assert.equal(deluge.magnet('magnet:?dn=missing-hash'), null);
});

test('connects to Deluge Web, lists downloads and submits a magnet with its session cookie', async t => {
    const calls = [];
    const hash = 'a'.repeat(40);
    const link = 'magnet:?xt=urn:btih:' + hash;
    const server = http.createServer(async (req, res) => {
        let body = '';
        for await (const chunk of req) body += chunk;
        const { method, params, id } = JSON.parse(body);
        calls.push({ method, params, cookie: req.headers.cookie, url: req.url });
        let result;
        if (method === 'auth.login') {
            result = params[0] === 'fixture-password';
            if (result) res.setHeader('Set-Cookie', '_session_id=1234abcd; Path=/json; HttpOnly');
        } else if (method === 'web.connected') {
            result = true;
        } else if (method === 'web.update_ui') {
            result = { torrents: { [hash]: { name: 'Archivo de prueba', progress: 50, state: 'Downloading',
                download_payload_rate: 2048, upload_payload_rate: 128, total_size: 5000 } } };
        } else if (method === 'core.add_torrent_magnet' || method === 'core.add_torrent_file') {
            result = hash;
        } else if (method === 'core.pause_torrents' || method === 'core.resume_torrents') {
            result = null;
        }
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ id, result, error: null }));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const settings = { url: 'http://127.0.0.1:' + server.address().port + '/json', password: 'fixture-password' };
    await assert.rejects(deluge.test({ ...settings, password: 'incorrect' }), { status: 422 });
    await deluge.test(settings);
    assert.deepEqual((await deluge.list(settings))[0], {
        id: hash, name: 'Archivo de prueba', state: 'Downloading', progress: 50, downloadRate: 2048, uploadRate: 128, size: 5000
    });
    assert.equal(await deluge.add(settings, link), hash);
    assert.deepEqual(calls.at(-1), { method: 'core.add_torrent_magnet', params: [link, {}], cookie: '_session_id=1234abcd', url: '/json' });
    const contents = Buffer.from('d4:infodee');
    assert.equal(await deluge.addTorrent(settings, contents), hash);
    assert.deepEqual(calls.at(-1), { method: 'core.add_torrent_file', params: ['archivo.torrent', contents.toString('base64'), {}],
        cookie: '_session_id=1234abcd', url: '/json' });
    await deluge.setPaused(settings, hash, true);
    await deluge.setPaused(settings, hash, false);
    assert.deepEqual(calls.filter(call => /^core\.(pause|resume)_torrents$/.test(call.method))
        .map(({ method, params }) => [method, params]),
    [['core.pause_torrents', [[hash]]], ['core.resume_torrents', [[hash]]]]);
    assert.equal(calls.filter(call => call.method === 'auth.login').length, 2);
});

test('stores the Deluge password encrypted on disk', async t => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'nehli-deluge-test-'));
    const previous = process.env.DELUGE_SETTINGS_FOLDER;
    process.env.DELUGE_SETTINGS_FOLDER = directory;
    t.after(async () => {
        if (previous === undefined) delete process.env.DELUGE_SETTINGS_FOLDER;
        else process.env.DELUGE_SETTINGS_FOLDER = previous;
        await fs.rm(directory, { recursive: true, force: true });
    });
    const settings = require('../utils/delugeSettings');
    const config = { url: 'http://127.0.0.1:8112/json', password: 'fixture-password' };
    assert.equal(await settings.read(), null);
    await settings.write(config);
    assert.deepEqual(await settings.read(), config);
    assert.doesNotMatch(await fs.readFile(path.join(directory, 'settings.enc'), 'utf8'), /fixture-password/);
});
