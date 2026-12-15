const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createMySqlHealth } = require('../config/mysqlHealth');

test('readiness reflects MySQL health and detects recovery', async () => {
    let available = false;
    const health = createMySqlHealth(async () => {
        if (!available) throw new Error('connection failed');
    });
    assert.equal(await health(), false);
    available = true;
    assert.equal(await health(), true);
});

test('readiness times out and shares the current MySQL probe', async () => {
    let calls = 0;
    let complete;
    const health = createMySqlHealth(() => {
        calls++;
        return new Promise(resolve => { complete = resolve; });
    }, 20);
    assert.deepEqual(await Promise.all([health(), health()]), [false, false]);
    assert.equal(calls, 1);

    const next = health();
    complete();
    assert.equal(await next, true);
    assert.equal(calls, 1);
});

test('the HTTP listener waits for MySQL and readiness returns a sanitized 503', async () => {
    const fs = require('node:fs');
    const vm = require('node:vm');
    const endpoints = new Map();
    const app = {
        use() {},
        get(path, handler) { endpoints.set(path, handler); },
        listen(_port, _host, callback) {
            listening = true;
            callback();
            return { once() {} };
        }
    };
    let listening = false;
    let available = true;
    let initialized;
    const startup = new Promise(resolve => { initialized = resolve; });
    const dependencies = {
        'dotenv': { config() {} },
        'express': Object.assign(() => app, { json() {} }),
        'cors': () => {},
        'helmet': () => {},
        'express-rate-limit': () => {},
        'swagger-ui-express': { setup() {} },
        './docs/swagger': {},
        './routes': {},
        './utils/activityLog': { observe() {}, record() {} },
        './utils/activityStorage': { start() {} },
        './utils/activitySystem': { start() {} },
        './config/mysql': {
            dbConnectMySql: () => startup,
            mysqlHealth: createMySqlHealth(async () => {
                if (!available) throw new Error('internal connection details');
            })
        }
    };

    vm.runInNewContext(fs.readFileSync(require.resolve('../app'), 'utf8'), {
        __dirname: require('node:path').dirname(require.resolve('../app')),
        process: { env: {} }, console: { log() {}, error() {} },
        require: name => Object.hasOwn(dependencies, name) ? dependencies[name] : require(name)
    });
    assert.equal(listening, false);
    initialized();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(listening, true);

    async function readiness() {
        let status;
        let body;
        const response = {
            set() { return this; },
            status(code) { status = code; return this; },
            json(value) { body = JSON.parse(JSON.stringify(value)); }
        };
        await endpoints.get('/api/health/ready')({}, response);
        return { status, body };
    }

    assert.deepEqual(await readiness(), { status: 200, body: { status: 'ready', mysql: 'up' } });
    available = false;
    assert.deepEqual(await readiness(), { status: 503, body: { status: 'unavailable', mysql: 'down' } });
});
