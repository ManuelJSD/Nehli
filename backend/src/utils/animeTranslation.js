async function translateSynopsis(synopsis) {
    const paragraphs = [];
    const signal = AbortSignal.timeout(15_000);
    for (const paragraph of synopsis.split(/\n\s*\n/)) {
        const segments = [];
        let segment = '';
        for (const word of paragraph.trim().split(/\s+/)) {
            const next = segment ? segment + ' ' + word : word;
            if (Buffer.byteLength(next) <= 500) {
                segment = next;
            } else {
                if (!segment || Buffer.byteLength(word) > 500) throw new Error('Invalid synopsis segment');
                segments.push(segment);
                segment = word;
            }
        }
        if (segment) segments.push(segment);
        const translations = [];
        for (const text of segments) {
            const url = new URL('https://api.mymemory.translated.net/get');
            const params = new URLSearchParams({ q: text, langpair: 'en|es' });
            if (process.env.MYMEMORY_EMAIL?.trim()) params.set('de', process.env.MYMEMORY_EMAIL.trim());
            url.search = params;
            const response = await fetch(url, { signal });
            if (!response.ok) throw new Error('Translation unavailable');
            const data = await response.json();
            const translation = data.responseData?.translatedText;
            if (Number(data.responseStatus) !== 200 || typeof translation !== 'string' || !translation.trim()) {
                throw new Error('Translation unavailable');
            }
            translations.push(translation);
        }
        paragraphs.push(translations.join(' '));
    }
    return paragraphs.join('\n\n');
}

module.exports = { translateSynopsis };
