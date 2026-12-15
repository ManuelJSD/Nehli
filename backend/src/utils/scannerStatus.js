const fs = require('node:fs/promises');
const { constants } = require('node:fs');

const { record } = require('./activityLog');

function createScannerStatus(root, label) {
    let snapshot = { lastScan: null, files: 0, added: 0, failed: false };
    let previous = new Set();

    async function checkDirectory() {
        try {
            await fs.access(root, constants.R_OK | constants.X_OK);
            return (await fs.stat(root)).isDirectory();
        } catch { return false; }
    }

    return {
        checkDirectory,
        seed(ids, lastScan) {
            previous = new Set(ids);
            snapshot = { lastScan, files: previous.size, added: 0, failed: false };
        },
        complete(ids) {
            const first = snapshot.lastScan === null || snapshot.failed;
            const current = new Set(ids);
            const added = [...current].filter(id => !previous.has(id)).length;
            snapshot = { lastScan: Date.now(), files: current.size, added, failed: false };
            previous = current;
            if (label && (added || first)) {
                record('nehli', 'info', 'Escaneo completado · ' + label, { count: added });
            }
        },
        fail() {
            if (label && !snapshot.failed) record('nehli', 'error', 'Falló el escaneo · ' + label);
            snapshot = { ...snapshot, failed: true };
        },
        async read(scanning) { return { ...snapshot, scanning, available: await checkDirectory() }; }
    };
}

module.exports = { createScannerStatus };
