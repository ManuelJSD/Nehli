const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

test('scanner status exposes live progress while scanning and clears it when finished', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'nehli-scanner-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const scanner = require('../utils/scannerStatus').createScannerStatus(root, '');

    assert.equal((await scanner.read(true)).progress, null);

    scanner.setProgress('reading', 0, 4);
    scanner.advance();
    scanner.advance(2);
    const running = await scanner.read(true);
    assert.equal(running.scanning, true);
    assert.equal(running.available, true);
    assert.deepEqual(running.progress, { phase: 'reading', processed: 3, total: 4 });
    assert.equal((await scanner.read(false)).progress, null);

    scanner.seed(['existing'], 123);
    assert.equal(scanner.advance(), undefined);
    assert.equal((await scanner.read(true)).progress, null);

    scanner.setProgress('scanning');
    scanner.advance();
    scanner.complete(['existing', 'new']);
    const completed = await scanner.read(true);
    assert.equal(completed.progress, null);
    assert.equal(completed.files, 2);
    assert.equal(completed.added, 1);
    assert.equal(completed.failed, false);

    scanner.setProgress('discovering');
    scanner.advance();
    scanner.fail();
    const failed = await scanner.read(true);
    assert.equal(failed.progress, null);
    assert.equal(failed.failed, true);
});
