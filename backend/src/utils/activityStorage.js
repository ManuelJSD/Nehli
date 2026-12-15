const { stat } = require('node:fs/promises');
const path = require('node:path');
const { disk } = require('./serverHealth');
const { storageLocation } = require('./videoPreparation');
const { record } = require('./activityLog');

const gib = 1024 ** 3;
let active;
let volumes = [];
const last = new Map();

async function inspect(location) {
    const mount = process.platform === 'linux' && /^\/(?:media|mnt)\/[^/]+(?=\/|$)/.exec(location)?.[0];
    if (mount) {
        const parent = await stat(path.dirname(mount)).catch(() => null);
        const device = await stat(mount).catch(() => null);
        if (!device || !parent || device.dev === parent.dev) return null;
    }
    return disk(location);
}

function locations() {
    return [
        ['Sistema', path.parse(process.cwd()).root],
        ['Biblioteca de vídeo', path.resolve(process.env.VIDEO_FOLDER || './videos')],
        ['Biblioteca de música', path.resolve(process.env.MUSIC_FOLDER || './musica')],
        ['Copias preparadas', storageLocation().directory]
    ];
}

function sample() {
    active ??= (async () => {
        volumes = await Promise.all(locations().map(async ([name, location]) => {
            const usage = await inspect(location);
            const state = !usage ? 'unavailable' : usage.free < 5 * gib ? 'low' : 'ok';
            const previous = last.get(name);
            if (state !== previous && (previous || state !== 'ok')) {
                const message = { unavailable: 'Disco no disponible', low: 'Queda poco espacio en el disco', ok: 'Disco recuperado' }[state];
                record('disk', state === 'ok' ? 'info' : 'warning', message + ' · ' + name, { free: usage?.free });
            }
            last.set(name, state);
            return { name, state, ...usage };
        }));
        return volumes;
    })().finally(() => { active = undefined; });
    return active;
}

function start() {
    const tick = () => void sample().catch(() => {});
    tick();
    setInterval(tick, 60_000).unref();
}

module.exports = { start, current: () => volumes, sample, locations };
