const frameSeconds = 1365 / 11025;
const minimum = Math.ceil(24 / frameSeconds);
const maximum = Math.floor(150 / frameSeconds);
const block = 8;

function bitCount(n) {
    n -= (n >>> 1) & 0x55555555;
    n = (n & 0x33333333) + ((n >>> 2) & 0x33333333);
    return (((n + (n >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

async function matchPair(a, b, checkpoint = async () => {}) {
    let best;
    for (let offset = minimum - a.length; offset <= b.length - minimum; offset++) {
        if (offset % 64 === 0) await checkpoint();
        const limit = Math.min(a.length, b.length - offset);
        let start = Math.max(0, -offset);
        for (let index = start; index + block <= limit; index += block) {
            let distance = 0;
            for (let step = 0; step < block; step++) {
                distance += bitCount(a[index + step] ^ b[index + step + offset]);
            }
            if (distance <= block * 7) continue;
            best = consider(start, index, offset, best, a);
            start = index + block;
        }
        best = consider(start, limit - (limit - start) % block, offset, best, a);
    }
    return best;
}

function consider(start, end, offset, best, fingerprint) {
    const length = end - start;
    if (length < minimum || length > maximum || length <= (best?.length ?? 0)) return best;
    if (new Set(fingerprint.subarray(start, end)).size < 32) return best;
    return { start, end, length, offset };
}

function consensus(matches, offsetSeconds = 0) {
    for (const first of matches) {
        const second = matches.find(other => other !== first &&
            Math.abs(first.start - other.start) * frameSeconds <= 5 &&
            Math.abs(first.end - other.end) * frameSeconds <= 5);
        if (!second) continue;
        // Use the shared interior so a boundary error cannot skip extra dialogue.
        const start = offsetSeconds + Math.max(first.start, second.start) * frameSeconds;
        const end = offsetSeconds + Math.min(first.end, second.end) * frameSeconds;
        if (end - start >= 20) return { start: Math.round(start * 10) / 10, end: Math.round(end * 10) / 10 };
    }
}

module.exports = { matchPair, consensus };
