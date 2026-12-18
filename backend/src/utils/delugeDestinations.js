const fs = require('node:fs/promises');
const path = require('node:path');
const { fail } = require('./deluge');

const root = path.resolve(process.env.DELUGE_COMPLETED_FOLDER || '/media/HDD/Torrents/Completados');

function validName(name) {
    return typeof name === 'string' && name.length <= 120 && name.trim() === name &&
        name !== '.' && name !== '..' && !/[\\/:*?"<>|\x00-\x1f\x7f]/.test(name) && name.length > 0;
}

async function baseDirectory() {
    try {
        const info = await fs.lstat(root);
        if (!info.isDirectory()) throw new Error();
        return await fs.realpath(root);
    } catch { throw fail(503, 'La carpeta de descargas completadas no está disponible. Comprueba el disco.'); }
}

async function safeDirectory(base, name, create) {
    if (!validName(name)) throw fail(400, 'Introduce un nombre de carpeta válido, sin barras ni caracteres especiales.');
    const directory = path.join(base, name);
    try {
        if (create) await fs.mkdir(directory).catch(error => { if (error.code !== 'EEXIST') throw error; });
        const info = await fs.lstat(directory);
        if (!info.isDirectory() || await fs.realpath(directory) !== directory) {
            throw fail(409, 'El destino seleccionado no es una carpeta válida.');
        }
        return directory;
    } catch (error) {
        if (error.status) throw error;
        if (error.code === 'ENOENT') throw fail(404, 'La carpeta de destino ya no existe.');
        throw fail(409, 'Nehli no pudo abrir o crear la carpeta de destino. Comprueba los permisos del disco.');
    }
}

async function list(categories) {
    const base = await baseDirectory();
    const entries = await fs.readdir(base, { withFileTypes: true });
    const onDisk = new Set(entries.filter(entry => entry.isDirectory() && validName(entry.name)).map(entry => entry.name));
    const occupied = new Set(entries.map(entry => entry.name));
    const options = new Set([...categories.filter(name => validName(name) && (!occupied.has(name) || onDisk.has(name))), ...onDisk]);
    return { base: root, folders: [...options].sort((a, b) => a.localeCompare(b, 'es', { numeric: true })) };
}

async function create(name) {
    if (typeof name !== 'string') throw fail(400, 'Introduce el nombre de la carpeta.');
    const folder = name.trim();
    await safeDirectory(await baseDirectory(), folder, true);
    return folder;
}

async function resolve(name, categories) {
    const base = await baseDirectory();
    if (name === '') return base;
    return safeDirectory(base, name, categories.includes(name));
}

module.exports = { list, create, resolve };
