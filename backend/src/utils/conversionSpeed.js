// FFmpeg writes one progress record per interval, including values such as "speed= 1.25x".
function parseConversionSpeed(line) {
    const match = /^speed=\s*(\d+(?:\.\d+)?)x\s*$/.exec(line);
    const speed = match ? Number(match[1]) : NaN;
    return Number.isFinite(speed) && speed > 0 && speed <= 10000 ? speed : null;
}

function averageConversionSpeed(previous, sample) {
    if (!Number.isFinite(sample) || sample <= 0 || sample > 10000) return previous ?? null;
    return Number.isFinite(previous) && previous > 0 ? previous * 0.7 + sample * 0.3 : sample;
}

module.exports = { parseConversionSpeed, averageConversionSpeed };
