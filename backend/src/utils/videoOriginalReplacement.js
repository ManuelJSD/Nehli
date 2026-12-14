const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const backupName = filename => filename + '.nehli-original';
const sameInode = (a, b) => a.dev === b.dev && a.ino === b.ino;

function trackSignature(stream) {
    const tags = Object.fromEntries(Object.entries(stream.tags || {}).map(([key, value]) => [key.toLowerCase(), value]));
    const flags = Object.keys(stream.disposition || {}).filter(key => stream.disposition[key] === 1).sort();
    return [stream.codec_name, (tags.language || 'und').toLowerCase(), tags.title || '',
        stream.codec_type === 'audio' ? [stream.channels, stream.channel_layout || '', stream.sample_rate || ''] : null, flags];
}

function matchingTracks(original, copy) {
    const signatures = tracks => tracks.map(trackSignature).map(value => JSON.stringify(value));
    return JSON.stringify(signatures(original)) === JSON.stringify(signatures(copy));
}

async function replaceOriginal({ job, resolveFile, probe, action, copyFilename, output, isBusy, isCurrent, persist }) {
    if (!job) return { state: 'unavailable', reason: 'No hay una copia preparada disponible.' };
    let file;
    try { file = await resolveFile(job.path); }
    catch (error) {
        if (error.status !== 404) throw error;
        return { state: 'unavailable', reason: 'No se encontró el vídeo original.' };
    }
    const filename = await copyFilename(job, resolveFile);
    const backup = backupName(file.filename);
    const statIfPresent = name => {
        try { return fs.lstatSync(name); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
    };
    const source = statIfPresent(file.filename);
    const candidate = filename && statIfPresent(filename);
    const saved = statIfPresent(backup);
    if (!source?.isFile() || !candidate?.isFile() || !candidate.size) {
        return { state: 'unavailable', reason: 'Falta el vídeo o su copia preparada.' };
    }

    if (saved && !sameInode(source, saved)) {
        if (!saved.isFile() || !sameInode(source, candidate)) {
            return { state: 'blocked', reason: 'El vídeo cambió desde el reemplazo. Se conserva el original de respaldo.' };
        }
        if (action !== 'restore') return { state: 'replaced' };
        if (isBusy()) return { state: 'busy', reason: 'Espera a que termine la reproducción o preparación.' };
        if (!isCurrent()) return { state: 'unavailable', reason: 'La copia ya no está disponible.' };
        fs.renameSync(backup, file.filename);
        return { state: 'restored' };
    }
    if (action === 'restore') return { state: 'unavailable', reason: 'El original sigue en su ubicación.' };
    if (!['.mp4', '.m4v'].includes(path.extname(file.filename).toLowerCase())) {
        return { state: 'blocked', reason: 'Solo se pueden reemplazar originales MP4 o M4V en esta versión.' };
    }
    if (source.dev !== candidate.dev || path.basename(filename) !== path.basename(output(file)) || sameInode(source, candidate)) {
        return { state: 'blocked', reason: 'La copia debe corresponder al original actual y estar en el mismo volumen.' };
    }

    const [original, copy] = await Promise.all([probe(file),
        probe({ filename, version: candidate.mtimeMs + ':' + candidate.size })]);
    if (!original.container?.split(',').includes('mp4') || !copy.container?.split(',').includes('mp4') ||
        !original.duration || !copy.duration || Math.abs(original.duration - copy.duration) > 2 ||
        original.streams.length !== copy.streams.length || JSON.stringify(original.chapters) !== JSON.stringify(copy.chapters) ||
        !matchingTracks(original.audioStreams, copy.audioStreams) || !matchingTracks(original.subtitleStreams, copy.subtitleStreams)) {
        return { state: 'blocked', reason: 'La copia no conserva las pistas, los capítulos o la duración del original.' };
    }
    const counts = { audio: original.audioStreams.length, subtitles: original.subtitleStreams.length };
    if (action === 'check') return { state: 'eligible', ...counts };
    if (isBusy()) return { state: 'busy', reason: 'Espera a que termine la reproducción o preparación.' };

    // Complete the swap without an interval in which the video is missing from the catalog.
    const current = statIfPresent(file.filename);
    const currentCandidate = statIfPresent(filename);
    const existingBackup = statIfPresent(backup);
    const unchanged = (before, after) => after?.isFile() && sameInode(before, after) &&
        before.mtimeMs === after.mtimeMs && before.size === after.size;
    if (!isCurrent() || !unchanged(source, current) || !unchanged(candidate, currentCandidate) ||
        (existingBackup && (!existingBackup.isFile() || !sameInode(existingBackup, source)))) {
        return { state: 'blocked', reason: 'El original o la copia cambió. Vuelve a verificarla.' };
    }
    if (!job.copy) {
        job.copy = path.basename(filename);
        try { persist(); }
        catch (error) { delete job.copy; throw error; }
    }
    const temporary = file.filename + '.' + randomUUID() + '.nehli-new';
    let createdBackup = false;
    try {
        fs.linkSync(filename, temporary);
        if (!existingBackup) {
            fs.linkSync(file.filename, backup);
            createdBackup = true;
        }
        fs.renameSync(temporary, file.filename);
    } catch (error) {
        try {
            const visible = statIfPresent(file.filename);
            if (createdBackup && visible?.isFile() && sameInode(source, visible)) fs.unlinkSync(backup);
        } catch (cleanupError) {
            console.error('No se pudo limpiar el respaldo del reemplazo:', cleanupError.code);
        }
        try {
            fs.rmSync(temporary, { force: true });
        } catch (cleanupError) {
            console.error('No se pudo limpiar el archivo temporal del reemplazo:', cleanupError.code);
        }
        throw error;
    }
    return { state: 'replaced', ...counts };
}

module.exports = { backupName, replaceOriginal };
