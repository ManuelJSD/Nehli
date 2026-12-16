const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { test } = require('node:test');
const express = require('express');

test('a guest with access follows a room while only the host controls it', async t => {
    const module = { exports: {} };
    const dependencies = {
        '../middleware/session': (req, res, next) => {
            const id = Number(req.get('test-account'));
            if (!id) return res.sendStatus(401);
            req.user = { id };
            next();
        },
        '../controllers/stream': { findVideo: async () => ({ categories: ['Series'] }) },
        '../utils/accessPolicy': { canAccessCategory: req => req.user.id !== 3 }
    };
    vm.runInNewContext(fs.readFileSync(require.resolve('../routes/watch-party'), 'utf8'), {
        module, require: name => dependencies[name] || require(name)
    });
    const app = express();
    app.use(express.json(), module.exports);
    const server = await new Promise(resolve => {
        const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    });
    t.after(() => new Promise(resolve => server.close(resolve)));
    const request = (account, endpoint, method = 'GET', body) => fetch(
        'http://127.0.0.1:' + server.address().port + endpoint,
        { method, headers: { 'test-account': String(account), 'content-type': 'application/json' },
            ...(body && { body: JSON.stringify(body) }) }
    );
    const initial = { position: 15, paused: true, rate: 1, path: 'example' };
    const created = await request(1, '/', 'POST', initial);
    assert.equal(created.status, 201);
    const { id } = await created.json();
    const room = '/' + id;
    const episode = room + '?path=example';
    assert.equal((await request(0, episode)).status, 401);
    assert.equal((await request(3, episode)).status, 403);
    assert.equal((await request(2, room + '?path=other')).status, 409);
    assert.deepEqual(await (await request(2, episode)).json(), { position: 15, paused: true, rate: 1 });
    assert.equal((await request(2, room, 'PUT', initial)).status, 403);
    assert.equal((await request(1, room, 'PUT', { ...initial, position: 23, paused: false })).status, 204);
    const playing = await (await request(2, episode)).json();
    assert.equal(playing.paused, false);
    assert.ok(playing.position >= 23);
    assert.equal((await request(1, room, 'DELETE')).status, 204);
    assert.equal((await request(2, episode)).status, 404);
});
