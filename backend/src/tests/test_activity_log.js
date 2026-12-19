const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');

test('activity records only safe request fields and pages persisted results newest first', async t => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'nehli-activity-'));
    const filename = path.join(directory, 'activity.jsonl');
    const previous = process.env.ACTIVITY_LOG_FILE;
    process.env.ACTIVITY_LOG_FILE = filename;
    const activity = require('../utils/activityLog');
    t.after(async () => {
        if (previous === undefined) delete process.env.ACTIVITY_LOG_FILE;
        else process.env.ACTIVITY_LOG_FILE = previous;
        await fs.rm(directory, { recursive: true, force: true });
    });

    function finish(role, status) {
        const response = Object.assign(new EventEmitter(), { statusCode: status });
        activity.observe({
            path: '/api/access/accounts/42', method: 'PATCH', route: { path: '/accounts/:id' },
            params: { id: '42' }, user: { id: 1, role, username: 'Admin' },
            body: { secret: 'private-body' }, headers: { authorization: 'private-token' },
            originalUrl: '/api/access/accounts/42?token=private-query'
        }, response, () => response.emit('finish'));
    }

    finish('admin', 204);
    finish('user', 204);
    finish('admin', 500);
    finish('admin', 500);
    const audit = await activity.list({ category: 'admin' });
    assert.equal(audit.entries.length, 1);
    assert.equal(audit.entries[0].target, 42);
    assert.equal(audit.entries[0].actor, 'Admin');
    assert.equal(audit.entries[0].endpoint, '/api/access/accounts/:id');
    assert.equal((await activity.list({ level: 'error' })).entries.length, 1);
    assert.doesNotMatch(await fs.readFile(filename, 'utf8'), /private-/);

    for (let index = 0; index < 41; index++) activity.record('disk', 'info', 'Estado ' + index);
    const first = await activity.list({ category: 'disk' });
    const second = await activity.list({ category: 'disk', before: first.next });
    assert.equal(first.entries.length, 40);
    assert.equal(first.entries[0].message, 'Estado 40');
    assert.deepEqual(second.entries.map(entry => entry.message), ['Estado 0']);
    assert.equal(second.next, null);
    const event = { key: 'kernel:source-1', category: 'system', level: 'warning', at: Date.now() - 10_000,
        message: 'Desconexión USB' };
    await activity.importEvents([event]);
    await activity.importEvents([event]);
    const system = await activity.list({ category: 'system' });
    assert.equal(system.entries.length, 1);
    assert.equal(system.entries[0].at, new Date(event.at).toISOString());
    assert.doesNotMatch(await fs.readFile(filename, 'utf8'), /kernel:source-1/);

    assert.ok(await activity.clear() > 0);
    assert.equal((await activity.list({})).entries.length, 0);
    await assert.rejects(fs.access(filename));
    await activity.importEvents([event]);
    assert.equal((await activity.list({ category: 'system' })).entries.length, 0);
});
