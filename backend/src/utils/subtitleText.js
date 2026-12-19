// FFmpeg can leave ASS hard spaces and line breaks in WebVTT cue text.
function normalizeAssEscapes(text) {
    return text.replace(/(\\+)([hNn])/g, (match, slashes, code) => {
        if (slashes.length % 2 === 0) return match;
        return slashes.slice(0, -1) + (code === 'h' ? '\u00a0' : '\n');
    });
}

module.exports = { normalizeAssEscapes };
