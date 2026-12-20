const fs = require('node:fs/promises');
const { constants } = require('node:fs');

const { record } = require('./activityLog');

function createScannerStatus(root, label) {
    let snapshot = { lastScan: null, files: 0, added: 0, failed: false };
    let previous = new Set();
    let activeProgress = null;

    async function checkDirectory() {
        try {
            await fs.access(root, constants.R_OK | constants.X_OK);
            return (await fs.stat(root)).isDirectory();
        } catch { return false; }
    }

    return {
        checkDirectory,
        setProgress(phase, processed = 0, total = null) {
            activeProgress = { phase, processed, total };
        },
        advance(count = 1) {
            if (activeProgress) activeProgress = { ...activeProgress, processed: activeProgress.processed + count };
        },
        seed(ids, lastScan) {
            previous = new Set(ids);
            activeProgress = null;
            snapshot = { lastScan, files: previous.size, added: 0, failed: false };
        },
        complete(ids) {
            const first = snapshot.lastScan === null || snapshot.failed;
            const current = new Set(ids);
            const added = [...current].filter(id => !previous.has(id)).length;
            activeProgress = null;
            snapshot = { lastScan: Date.now(), files: current.size, added, failed: false };
            previous = current;
            if (label && (added || first)) {
                record('nehli', 'info', 'Escaneo completado · ' + label, { count: added });
            }
        },
        fail() {
            if (label && !snapshot.failed) record('nehli', 'error', 'Falló el escaneo · ' + label);
            activeProgress = null;
            snapshot = { ...snapshot, failed: true };
        },
        async read(scanning) {
            const progress = scanning && activeProgress ? { ...activeProgress } : null;
            return { ...snapshot, scanning, available: await checkDirectory(), progress };
        }
    };
}

module.exports = { createScannerStatus };
