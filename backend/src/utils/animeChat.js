const normalize = value => String(value ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const studioName = value => normalize(value).replace(/^(?:studio|estudio)\s+/, '').trim();
const genresByName = {
    action: /\b(?:accion|action)\b/, adventure: /\b(?:aventuras?|adventure)\b/, comedy: /\b(?:comedias?|comedy)\b/,
    drama: /\bdramas?\b/, fantasy: /\b(?:fantasia|fantasy)\b/, horror: /\b(?:terror|horror)\b/,
    isekai: /\bisekais?\b/, mecha: /\bmechas?\b/, mystery: /\b(?:misterio|mystery)\b/,
    psychological: /\b(?:psicologic[oa]s?|psychological)\b/, romance: /\b(?:romance|romantic[oa]s?)\b/,
    'sci-fi': /\b(?:ciencia ficcion|sci[ -]?fi)\b/, 'slice of life': /\b(?:slice of life|recuentos? de la vida)\b/,
    sports: /\b(?:deportiv[oa]s?|deportes?|sports)\b/, supernatural: /\b(?:sobrenatural|supernatural)\b/,
    suspense: /\b(?:suspense|thriller)\b/, historical: /\b(?:histor[ui]c[oa]s?|historical)\b/,
    music: /\b(?:musica|musical(?:es)?|music)\b/, school: /\b(?:escolares?|school)\b/,
    shounen: /\bshoun?e?n\b/, seinen: /\bseinen\b/, shoujo: /\bshou?jo\b/
};

function parseChat(body) {
    const prompts = body?.prompts;
    if (!Array.isArray(prompts) || !prompts.length || prompts.length > 5 ||
        prompts.some(text => typeof text !== 'string' || !text.trim() || text.length > 600)) return null;
    const filters = body.filters ?? {};
    if (!filters || typeof filters !== 'object' || Array.isArray(filters) ||
        ['library', 'short', 'finished'].some(key => filters[key] !== undefined && typeof filters[key] !== 'boolean')) return null;
    const shown = body.shown ?? [];
    if (!Array.isArray(shown) || shown.length > 300 || shown.some(id => !Number.isSafeInteger(id) || id < 1)) return null;
    const previousReply = typeof body.previousReply === 'string' ? body.previousReply.slice(0, 900) : '';
    const recent = body.recent ?? [];
    if (!Array.isArray(recent) || recent.length > 5 || recent.some(item => !Number.isSafeInteger(item?.id) ||
        item.id < 1 || typeof item.title !== 'string' || !item.title.trim() || item.title.length > 250)) return null;
    return { prompts: prompts.map(text => text.trim()), filters, shown: new Set(shown), previousReply, recent };
}

function detailsQuestion(text) {
    return /\b(?:hablame|cuentame|dime)\s+(?:un poco\s+)?(?:mas\s+)?(?:detalles?\s+)?(?:sobre|acerca de|de)\b|\b(?:mas detalles|mas informacion|de que trata|cual es la sinopsis)\b/.test(text);
}

function referencedAnime(input) {
    const latest = normalize(input.prompts.at(-1));
    if (!detailsQuestion(latest)) return undefined;
    const simplify = value => normalize(value).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const question = simplify(latest);
    const named = [...input.recent].sort((a, b) => b.title.length - a.title.length)
        .find(item => (' ' + question + ' ').includes(' ' + simplify(item.title) + ' ') && simplify(item.title));
    if (named) return named.id;
    const ordinal = /\b(primer[oa]?|segund[oa]|tercer[oa]?|cuart[oa]|quint[oa]|ultim[oa])\b/.exec(latest)?.[1];
    if (ordinal?.startsWith('ultim')) return input.recent.at(-1)?.id;
    const index = ['primer', 'segund', 'tercer', 'cuart', 'quint'].findIndex(prefix => ordinal?.startsWith(prefix));
    return input.recent[index]?.id;
}

function wantsRecommendations({ prompts }) {
    const latest = normalize(prompts.at(-1));
    if (detailsQuestion(latest)) return false;
    const request = /\b(?:recom[a-z]+|suger[a-z]*|sugier[a-z]*|busco|mejores|que (?:animes?|series) (?:ver|me))\b/;
    return request.test(latest) || (/\b(?:algun[oa]s?|quiero|dame)\b/.test(latest) &&
        Object.values(genresByName).some(pattern => pattern.test(latest))) ||
        (/\b(?:mas|otr[oa]s?|siguientes?|mismo genero)\b/.test(latest) &&
        (prompts.slice(0, -1).some(text => request.test(normalize(text))) ||
            Object.values(genresByName).some(pattern => pattern.test(latest))));
}

function generalMessages({ prompts, previousReply, recent }, detail) {
    return [{
        role: 'system',
        content: 'Eres el asistente de anime de Nehli. Responde en español sobre anime, manga relacionado, historias, personajes, producción y autores. ' +
            'Evita spoilers salvo que el usuario los pida. Si no sabes un dato, dilo. Responde brevemente en texto plano. ' +
            'Si te piden detalles sobre un título, céntrate en ese título y usa su ficha si está incluida. ' +
            'Para temas ajenos al anime, orienta la conversación de vuelta al anime.'
    }, {
        role: 'user',
        content: JSON.stringify({ previousQuestions: prompts.slice(0, -1), previousReply,
            recentTitles: recent.map(item => item.title), detail, question: prompts.at(-1) })
    }];
}

function criteriaForChat({ prompts, filters }) {
    let text = normalize(prompts.at(-1));
    if (/\b(?:mas|otr[oa]s?|siguiente[s]?|mismo genero)\b/.test(text)) {
        const earlier = prompts.slice(0, -1).reverse().map(normalize);
        const hasGenre = Object.values(genresByName).some(pattern => pattern.test(text));
        if (!hasGenre) {
            const previous = earlier.find(value => Object.values(genresByName).some(pattern => pattern.test(value)));
            if (previous) text += ' ' + Object.entries(genresByName).filter(([, pattern]) => pattern.test(previous)).map(([genre]) => genre).join(' ');
        }
        const previous = earlier.find(value => /\b(?:19|20)\d{2}\b/.test(value));
        if (previous && !/\b(?:19|20)\d{2}\b/.test(text)) text += ' ' + previous.match(/\b(?:19|20)\d{2}\b/)[0];
    }
    const latest = normalize(prompts.at(-1));
    const library = filters.library || /\b(?:en|de) (?:mi|la) biblioteca\b/.test(latest) &&
        !/\b(?:no est[ea]n?|fuera) (?:en|de) (?:mi|la) biblioteca\b/.test(latest);
    const short = filters.short || /\bseries cortas\b/.test(latest);
    const finished = filters.finished || /\b(?:terminad[oa]s?|acabad[oa]s?) de emitir\b/.test(latest);
    const years = [...text.matchAll(/\b(?:19|20)\d{2}\b/g)].map(match => Number(match[0]))
        .filter(year => year >= 1917 && year <= new Date().getFullYear() + 2);
    const genres = Object.entries(genresByName).filter(([, pattern]) => pattern.test(text)).map(([genre]) => genre);
    const explicitGenre = /\b(?:genero|tematica)\s+(?:de\s+)?([a-z][a-z -]{1,39}?)(?:[?.!,;]|\s+(?:de|del|en|que)\b|$)/.exec(latest)?.[1]?.trim();
    if (explicitGenre && !genres.length) genres.push(explicitGenre);
    const studio = studioName(/\b(?:estudio|studio)\s+([^?!.,;]+?)(?:\s+(?:de (?:19|20)\d{2}|que\b|en\b)|[?!.,;]|$)/.exec(latest)?.[1]);
    const author = /\b(?:autor(?:a|es)?|director(?:a|es)?|mangaka|dirigid[oa]s? por|escrit[oa]s? por|cread[oa]s? por)\b/.test(latest);
    return { library, short, finished, years: [...new Set(years)].slice(0, 5), genres, studio, author };
}

function matchesGenre(item, genre) {
    return item.genres?.some(name => normalize(name) === genre);
}

function matchesCriteria(item, criteria) {
    return (!criteria.years.length || criteria.years.includes(Number(item.year))) &&
        criteria.genres.every(genre => matchesGenre(item, genre)) &&
        (!criteria.studio || item.studios?.some(name => studioName(name) === criteria.studio)) &&
        (!criteria.short || (item.episodes > 0 && item.episodes <= 13 && ['tv', 'ona', 'ova'].includes(item.format))) &&
        (!criteria.finished || item.airingStatus === 'finished_airing');
}

function candidatesForChat(items, userList, excluded, criteria) {
    const affinity = new Map();
    for (const item of userList.values()) {
        const score = item.tracking?.score;
        if (item.tracking?.status !== 'completed' || !score) continue;
        for (const genre of item.genres) affinity.set(genre, (affinity.get(genre) ?? 0) + score - 6);
    }
    const weight = item => (item.mean ?? 0) + item.genres.reduce((sum, genre) =>
        sum + Math.sign(affinity.get(genre) ?? 0) * Math.log1p(Math.abs(affinity.get(genre) ?? 0)), 0) +
        (userList.get(item.id)?.tracking?.status === 'plan_to_watch' ? 1 : 0);
    return items.filter(item => !excluded.has(item.id) && matchesCriteria(item, criteria) &&
        (!userList.has(item.id) || userList.get(item.id).tracking?.status === 'plan_to_watch'))
        .map(item => ({ ...item, tracking: userList.get(item.id)?.tracking ?? null, weight: weight(item) }))
        .sort((a, b) => b.weight - a.weight);
}

function profileForChat(userList, criteria) {
    return [...userList.values()].filter(item => item.tracking?.status === 'completed' && item.tracking.score >= 7 &&
        criteria.genres.every(genre => matchesGenre(item, genre)))
        .sort((a, b) => b.tracking.score - a.tracking.score).slice(0, 8)
        .map(item => ({ title: item.title, score: item.tracking.score, genres: item.genres }));
}

function messagesForChat(candidates, profile, prompts) {
    const brief = candidates.map(item => ({
        id: item.id, title: item.title.slice(0, 140), genres: item.genres?.slice(0, 6), episodes: item.episodes || null,
        format: item.format, airing: item.airingStatus, local: item.inLibrary, year: item.year, studios: item.studios?.slice(0, 3)
    }));
    return [{
        role: 'system',
        content: 'Eres el asistente de recomendaciones de Anime de Nehli. Contesta en español al último mensaje. ' +
            'Usa las preferencias del usuario y los datos aportados. Recomienda de cero a cinco candidatos. ' +
            'Usa exclusivamente IDs de candidatos. Aplica las preferencias de la consulta y no inventes datos. ' +
            'Cada motivo debe ser breve y explicar el vínculo con la petición. Si ningún candidato encaja, deja suggestions vacío. ' +
            'Devuelve solo JSON con este esquema: {"reply":"resumen breve sin enumerar títulos","suggestions":[{"id":123,"reason":"motivo"}]}.'
    }, {
        role: 'user',
        content: JSON.stringify({ favoriteAnime: profile, candidates: brief, conversation: prompts })
    }];
}

function chatResult(content, candidates, criteria) {
    if (typeof content !== 'string') throw new Error('Respuesta vacía.');
    const json = content.trim().replace(/^<think>[\s\S]*?<\/think>\s*/i, '')
        .replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    const result = JSON.parse(json);
    if (!Array.isArray(result?.suggestions)) throw new Error('Formato de respuesta incorrecto.');
    const available = new Map(candidates.map(item => [item.id, item]));
    const items = [];
    for (const suggestion of result.suggestions) {
        const id = Number(suggestion?.id);
        const item = available.get(id);
        if (!item) continue;
        available.delete(id);
        const { weight, ...record } = item;
        const verified = [
            ...(criteria?.genres.length ? record.genres.filter(genre => criteria.genres.includes(normalize(genre))) : []),
            ...(criteria?.years.length ? [record.year] : []),
            ...(criteria?.studio ? record.studios.filter(studio => studioName(studio) === criteria.studio) : [])
        ];
        const generated = typeof suggestion.reason === 'string' ? suggestion.reason.trim().slice(0, 260) : '';
        const chatReason = verified.length ? verified.join(' · ') : generated;
        items.push({ ...record, chatReason });
        if (items.length >= 5) break;
    }
    const reply = typeof result.reply === 'string' ? result.reply.trim().slice(0, 450) : '';
    const specific = criteria?.genres.length || criteria?.years.length || criteria?.studio;
    return { items, reply: items.length ? (specific ? 'Estos títulos del catálogo cumplen los criterios que pediste.' :
        reply || 'He encontrado estas opciones para ti.') :
        'No he encontrado títulos que encajen con esa petición. Prueba con otros criterios.' };
}

module.exports = { parseChat, wantsRecommendations, referencedAnime, generalMessages, criteriaForChat, candidatesForChat, profileForChat, messagesForChat, chatResult };
