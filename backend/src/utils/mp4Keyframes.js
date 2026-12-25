const fs = require('node:fs/promises');

function boxes(buffer, start = 0, end = buffer.length) {
    const result = [];
    for (let offset = start; offset + 8 <= end;) {
        let size = buffer.readUInt32BE(offset);
        const type = buffer.toString('ascii', offset + 4, offset + 8);
        let header = 8;
        if (size === 1) {
            if (offset + 16 > end) throw new Error('Invalid MP4 box');
            size = Number(buffer.readBigUInt64BE(offset + 8));
            header = 16;
        } else if (size === 0) size = end - offset;
        if (!Number.isSafeInteger(size) || size < header || offset + size > end) throw new Error('Invalid MP4 box');
        result.push({ type, start: offset + header, end: offset + size });
        offset += size;
    }
    return result;
}

function videoKeyframes(moov) {
    const child = (box, type) => boxes(moov, box.start, box.end).find(item => item.type === type);
    for (const track of boxes(moov).filter(item => item.type === 'trak')) {
        const mdia = child(track, 'mdia');
        if (!mdia) continue;
        const handler = child(mdia, 'hdlr');
        if (!handler || moov.toString('ascii', handler.start + 8, handler.start + 12) !== 'vide') continue;
        const header = child(mdia, 'mdhd');
        const minf = child(mdia, 'minf');
        const table = minf && child(minf, 'stbl');
        const sync = table && child(table, 'stss');
        const timing = table && child(table, 'stts');
        const sizes = table && child(table, 'stsz');
        const chunks = table && (child(table, 'stco') || child(table, 'co64'));
        const mapping = table && child(table, 'stsc');
        if (!header || !sync || !timing || !sizes || !chunks || !mapping) return;
        const scale = moov.readUInt32BE(header.start + (moov[header.start] === 1 ? 20 : 12));
        if (!scale) return;
        const count = moov.readUInt32BE(sync.start + 4);
        const runs = moov.readUInt32BE(timing.start + 4);
        if (sync.start + 8 + count * 4 > sync.end || timing.start + 8 + runs * 8 > timing.end) return;
        let sample = 1, ticks = 0, run = 0;
        const samples = [];
        for (let i = 0; i < count; i++) {
            const target = moov.readUInt32BE(sync.start + 8 + i * 4);
            if (target < sample || run >= runs) return;
            while (run < runs) {
                const offset = timing.start + 8 + run * 8;
                const samples = moov.readUInt32BE(offset);
                const delta = moov.readUInt32BE(offset + 4);
                if (!samples || !delta) return;
                if (target < sample + samples) break;
                sample += samples;
                ticks += samples * delta;
                run++;
            }
            if (run >= runs) return;
            const delta = moov.readUInt32BE(timing.start + 12 + run * 8);
            samples.push({ sample: target, time: (ticks + (target - sample) * delta) / scale });
        }
        if (!samples.length || samples[0].time !== 0) return;
        const chunkCount = moov.readUInt32BE(chunks.start + 4);
        const chunkWidth = chunks.type === 'co64' ? 8 : 4;
        const mapCount = moov.readUInt32BE(mapping.start + 4);
        const fixedSize = moov.readUInt32BE(sizes.start + 4);
        const sizeCount = moov.readUInt32BE(sizes.start + 8);
        if (!mapCount || chunks.start + 8 + chunkCount * chunkWidth > chunks.end ||
            mapping.start + 8 + mapCount * 12 > mapping.end ||
            (!fixedSize && sizes.start + 12 + sizeCount * 4 > sizes.end)) return;
        let current = 1, mapIndex = 0, candidate = 0;
        for (let chunk = 1; chunk <= chunkCount && candidate < samples.length; chunk++) {
            while (mapIndex + 1 < mapCount && moov.readUInt32BE(mapping.start + 8 + (mapIndex + 1) * 12) <= chunk) mapIndex++;
            const perChunk = moov.readUInt32BE(mapping.start + 12 + mapIndex * 12);
            if (!perChunk || current + perChunk > sizeCount + 1) return;
            const offsetPosition = chunks.start + 8 + (chunk - 1) * chunkWidth;
            let position = chunkWidth === 8 ? Number(moov.readBigUInt64BE(offsetPosition)) : moov.readUInt32BE(offsetPosition);
            if (!Number.isSafeInteger(position)) return;
            for (let index = 0; index < perChunk; index++, current++) {
                const size = fixedSize || moov.readUInt32BE(sizes.start + 12 + (current - 1) * 4);
                if (samples[candidate]?.sample === current) {
                    Object.assign(samples[candidate++], { offset: position, size });
                }
                position += size;
            }
        }
        return candidate === samples.length ? samples : undefined;
    }
}

async function mp4Keyframes(filename) {
    const file = await fs.open(filename, 'r');
    try {
        const { size: length } = await file.stat();
        const header = Buffer.alloc(16);
        for (let offset = 0; offset + 8 <= length;) {
            const { bytesRead } = await file.read(header, 0, 16, offset);
            if (bytesRead < 8) return;
            const type = header.toString('ascii', 4, 8);
            let size = header.readUInt32BE(0);
            const prefix = size === 1 ? 16 : 8;
            if (size === 1) size = Number(header.readBigUInt64BE(8));
            if (size === 0) size = length - offset;
            if (!Number.isSafeInteger(size) || size < prefix || offset + size > length) return;
            if (type === 'moov') {
                const bytes = size - prefix;
                if (bytes > 32 * 1024 ** 2) return;
                const buffer = Buffer.alloc(bytes);
                const read = await file.read(buffer, 0, bytes, offset + prefix);
                if (read.bytesRead !== bytes) return;
                const samples = videoKeyframes(buffer);
                if (!samples) return;
                const times = [];
                const nalHeader = Buffer.alloc(5);
                for (const sample of samples) {
                    if (times.length && sample.time < times.at(-1) + 6) continue;
                    // MP4 sync samples can include non-IDR I-frames. Check the
                    // length-prefixed H.264 NALs before using a segment boundary.
                    let offset = 0;
                    let idr = false;
                    while (offset + 5 <= sample.size) {
                        const part = await file.read(nalHeader, 0, 5, sample.offset + offset);
                        if (part.bytesRead !== 5) return;
                        const length = nalHeader.readUInt32BE(0);
                        if (!length || offset + 4 + length > sample.size) return;
                        const type = nalHeader[4] & 31;
                        if (type === 5) { idr = true; break; }
                        if (type === 1) break;
                        offset += 4 + length;
                    }
                    if (idr) times.push(sample.time);
                }
                return times[0] === 0 ? times : undefined;
            }
            offset += size;
        }
    } finally { await file.close(); }
}

module.exports = { mp4Keyframes };
