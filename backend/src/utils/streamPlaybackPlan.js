function directPlayback(media, start, bitmapSubtitle, standardQuality) {
    if (start !== 0 || bitmapSubtitle || !standardQuality) return undefined;
    if (media.directPlay) return 'original';
    if (media.audioStreams.length <= 1) return 'prepared';
}

function canUseUnfilteredHls(standardQuality, bitmapSubtitle) {
    return standardQuality && !bitmapSubtitle;
}

function segmentCut(index, totalDuration, segmentLength, remuxCuts) {
    if (remuxCuts) return remuxCuts[index];
    const start = index * segmentLength;
    if (start < totalDuration) return { start, duration: Math.min(segmentLength, totalDuration - start) };
}

module.exports = { directPlayback, canUseUnfilteredHls, segmentCut };
