const assert = require('node:assert/strict');
const { test } = require('node:test');
const { pm2Events, mountedDisks, kernelEvent } = require('../utils/activitySystem');

test('PM2 records Nehli lifecycle and failures while excluding other apps and historical logs', () => {
    const prefix = '2026-12-15T19:00:00: PM2 log: ';
    const events = pm2Events([
        '2025-12-15T19:00:00: PM2 log: App [Nehli-backend:0] online',
        prefix + 'App [otro:1] exited with code [1] via signal [SIGKILL]',
        prefix + 'App [Nehli-backend:0] exited with code [0] via signal [SIGINT]',
        prefix + 'App [Nehli-backend:0] exited with code [1] via signal [SIGINT]',
        prefix + 'App [Nehli-backend:0] online'
    ], 'Nehli-backend', Date.parse('2026-12-15T19:01:00'));
    assert.deepEqual(events.map(event => event.level), ['info', 'error', 'info']);
    assert.ok(events.every(event => event.category === 'pm2'));
});

test('kernel events match only mounted Nehli disks or their USB ports', () => {
    const mounts = mountedDisks('1 0 8:0 / / rw - ext4 /dev/mmcblk0p2 rw\n2 1 8:1 / /media/Mi\\040Disco rw - ext4 /dev/sda1 rw');
    assert.deepEqual(mounts, [
        { target: '/media/Mi Disco', source: '/dev/sda1' },
        { target: '/', source: '/dev/mmcblk0p2' }
    ]);
    const disks = [{ name: 'Biblioteca de vídeo', device: 'sda1', parent: 'sda', usb: '1-1.2' }];
    const row = { __CURSOR: 'cursor', __REALTIME_TIMESTAMP: '1797361200000000' };
    assert.equal(kernelEvent({ ...row, MESSAGE: 'Buffer I/O error on dev sda1' }, disks).level, 'error');
    assert.equal(kernelEvent({ ...row, MESSAGE: 'usb 1-1.2: USB disconnect, device number 4' }, disks).level, 'warning');
    assert.equal(kernelEvent({ ...row, MESSAGE: 'usb 1-1.3: USB disconnect, device number 5' }, disks), undefined);
    assert.equal(kernelEvent({ ...row, MESSAGE: 'I/O error, dev sdb' }, disks), undefined);
    assert.equal(kernelEvent({ ...row, MESSAGE: 'user login on sda1' }, disks), undefined);
});
