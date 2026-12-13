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
    const variety = body.variety === true;
    return { prompts: prompts.map(text => text.trim()), filters, shown: new Set(shown), previousReply, recent, variety };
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
    if (prompts.length > 1 && (excludesMovies(latest) || excludesSequels(latest) || episodeLimit(latest)) &&
        wantsRecommendations({ prompts: prompts.slice(0, -1) })) return true;
    const request = /\b(?:recom[a-z]+|suger[a-z]*|sugier[a-z]*|busco|(?:estoy |ando )?buscando|mejores|que (?:animes?|series) (?:ver|me))\b/;
    return request.test(latest) || (/\b(?:algun[oa]s?|quiero|dame)\b/.test(latest) &&
        Object.values(genresByName).some(pattern => pattern.test(latest))) ||
        (/\b(?:mas|otr[oa]s?|siguientes?|mismo genero)\b/.test(latest) &&
        (prompts.slice(0, -1).some(text => request.test(normalize(text))) ||
            Object.values(genresByName).some(pattern => pattern.test(latest))));
}

function excludesMovies(text) {
    return /\b(?:sin|no quiero|no incluyas|excepto)\s+(?:las\s+)?peliculas?\b/.test(text);
}

function excludesSequels(text) {
    return /\b(?:sin|no quiero|tampoco|excepto|no incluyas)\s+(?:las\s+)?(?:segundas temporadas|secuelas|continuaciones)\b|\bsolo(?: las)? primeras temporadas\b/.test(text);
}

function episodeLimit(text) {
    const match = /\b(?:hasta|maximo(?: de)?|como mucho|no mas de)\s+(\d{1,3})(?:\s*[/–-]\s*(\d{1,3}))?\s*(?:episodios|capitulos)\b/.exec(text);
    if (match) return Math.max(Number(match[1]), Number(match[2] || 0));
    const approximate = /\b(?:unos?|unas?|aproximadamente|alrededor de)\s+(\d{1,3})\s*(?:episodios|capitulos)\b|\b(\d{1,3})\s*(?:episodios|capitulos)\s+mas o menos\b/.exec(text);
    return approximate ? Number(approximate[1] || approximate[2]) + 1 : 0;
}

function restrictsRecommendations(text) {
    return excludesMovies(text) || excludesSequels(text) || episodeLimit(text);
}

function hasSequelTitle(item) {
    const marker = /\b(?:season|temporada|part|parte|cour)\s*(?:[2-9]|[1-9]\d+)\b|\b(?:[2-9](?:nd|rd|th)|[1-9]\d+th)\s+(?:season|temporada)\b|\s(?:II|III|IV|VI|VII|VIII|IX|XI|XII)$/;
    return [item.title, item.alternativeTitle].some(title => title &&
        (marker.test(title) || marker.test(title.toLowerCase())));
}

function generalMessages({ prompts, previousReply, recent }, detail, username) {
    return [{
        role: 'system',
        content: 'Eres el asistente de anime de Nehli. Responde en español sobre anime, manga relacionado, historias, personajes, producción y autores. ' +
            'Evita spoilers salvo que el usuario los pida. Si no sabes un dato, dilo. Usa Markdown básico cuando ayude a leer la respuesta. ' +
            'Si te piden detalles sobre un título, céntrate en ese título y usa su ficha si está incluida. ' +
            'Para temas ajenos al anime, orienta la conversación de vuelta al anime. Usa la fecha indicada y no afirmes estados de emisión actuales sin datos del catálogo. ' +
            'Nehli es la aplicación. Si te diriges al usuario por su nombre, usa el campo username.'
    }, {
        role: 'user',
        content: JSON.stringify({ today: new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid' }).format(new Date()),
            username, previousQuestions: prompts.slice(0, -1), previousReply,
            recentTitles: recent.map(item => item.title), detail, question: prompts.at(-1) })
    }];
}

function seasonalStatusQuestion(prompt, now = new Date()) {
    const text = normalize(prompt);
    const seasons = { invierno: 'winter', primavera: 'spring', verano: 'summer', otono: 'fall' };
    const named = /\b(invierno|primavera|verano|otono)\b/.exec(text)?.[1];
    if (!named && !/\btemporada (?:actual|en curso)\b|\besta temporada\b/.test(text)) return null;
    const status = /\b(?:termin\w*|finaliz\w*|acabad\w*|conclu\w*)\b/.test(text) ? 'finished_airing' :
        /\b(?:en emision|se est\w* emitiendo|siguen emitiendo)\b/.test(text) ? 'currently_airing' : null;
    if (!status || wantsRecommendations({ prompts: [prompt] })) return null;
    const [year, month] = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit' })
        .format(now).split('-').map(Number);
    return { year: Number(/\b(?:19|20)\d{2}\b/.exec(text)?.[0] || year), season: named ? seasons[named] : Object.values(seasons)[Math.floor((month - 1) / 3)], status };
}

function seasonalStatusReply(query, catalog) {
    const label = { winter: 'invierno', spring: 'primavera', summer: 'verano', fall: 'otoño' }[query.season];
    const season = label + ' de ' + query.year;
    const series = catalog.filter(item => ['tv', 'ona', 'ova'].includes(item.format));
    const matches = series.filter(item => item.airingStatus === query.status);
    const state = query.status === 'finished_airing' ? 'finalizadas' : 'en emisión';
    const reply = matches.length
        ? 'MyAnimeList registra ' + matches.length + ' series ' + state + ' de ' + season +
          (matches.length > 8 ? '. Algunos ejemplos:' : ':') + '\n' +
          matches.slice(0, 8).map(item => '• ' + item.title + (item.episodes ? ' (' + item.episodes + ' episodios)' : '')).join('\n')
        : 'No encontré series marcadas como ' + state + ' en MyAnimeList para ' + season + '.';
    return { reply, items: [] };
}

function criteriaForChat({ prompts, filters }) {
    let text = normalize(prompts.at(-1));
    const explicitLimit = episodeLimit(text);
    if (restrictsRecommendations(text) && prompts.length > 1) {
        for (const prompt of prompts.slice(0, -1).reverse()) {
            const previous = normalize(prompt);
            text += ' ' + previous;
            if (!restrictsRecommendations(previous)) break;
        }
    }
    const firstOnly = excludesSequels(text);
    const seriesOnly = firstOnly || excludesMovies(text);
    const maxEpisodes = explicitLimit || episodeLimit(text);
    const pendingRequest = /\b(?:mis\s+(?:(?:animes?|titulos|series)\s+)?pendientes|mi lista (?:de pendientes|por ver)|en mi lista (?:de) por ver|(?:los|las) que tengo pendientes)\b/;
    const oneEvening = /\b(?:en|para) (?:una|esta|la misma) noche\b|\bde una sentada\b/;
    let pending = pendingRequest.test(text);
    let evening = oneEvening.test(text);
    if (/\b(?:mas|otr[oa]s?|siguiente[s]?|mismo genero)\b/.test(text)) {
        const earlier = prompts.slice(0, -1).reverse().map(normalize);
        pending ||= pendingRequest.test(earlier[0] || '');
        evening ||= oneEvening.test(earlier[0] || '');
        const hasGenre = Object.values(genresByName).some(pattern => pattern.test(text));
        if (!hasGenre) {
            const previous = earlier.find(value => Object.values(genresByName).some(pattern => pattern.test(value)));
            if (previous) text += ' ' + Object.entries(genresByName).filter(([, pattern]) => pattern.test(previous)).map(([genre]) => genre).join(' ');
        }
        const previous = earlier.find(value => /\b(?:19|20)\d{2}\b/.test(value));
        if (previous && !/\b(?:19|20)\d{2}\b/.test(text)) text += ' ' + previous;
    }
    const latest = normalize(prompts.at(-1));
    const library = filters.library || /\b(?:en|de) (?:mi|la) biblioteca\b/.test(latest) &&
        !/\b(?:no est[ea]n?|fuera) (?:en|de) (?:mi|la) biblioteca\b/.test(latest);
    const short = filters.short || /\b(?:series cortas|(?:animes?|isekais?) cortos?)\b/.test(text);
    const finished = filters.finished || /\b(?:terminad[oa]s?|acabad[oa]s?) de emitir\b/.test(latest);
    const years = [...text.matchAll(/\b(?:19|20)\d{2}\b/g)].map(match => Number(match[0]))
        .filter(year => year >= 1917 && year <= new Date().getFullYear() + 2);
    const boundedRange = /\b(?:entre\s+|de\s+)?((?:19|20)\d{2})\s*(?:a|al|hasta|[-–]|y(?=\s+\d))\s*((?:19|20)\d{2})\b/.exec(text);
    const range = boundedRange && [Math.min(+boundedRange[1], +boundedRange[2]), Math.max(+boundedRange[1], +boundedRange[2])];
    const excludedGenres = Object.entries(genresByName).filter(([, pattern]) =>
        new RegExp('\\b(?:sin|evita|excepto|nada de)\\s+(?:el |la |de )?' + pattern.source).test(text)).map(([genre]) => genre);
    const genres = Object.entries(genresByName).filter(([genre, pattern]) => !excludedGenres.includes(genre) && pattern.test(text)).map(([genre]) => genre);
    const explicitGenre = /\b(?:genero|tematica)\s+(?:de\s+)?([a-z][a-z -]{1,39}?)(?:[?.!,;]|\s+(?:de|del|en|que)\b|$)/.exec(latest)?.[1]?.trim();
    if (explicitGenre && !genres.length && !excludedGenres.length) genres.push(explicitGenre);
    const studio = studioName(/\b(?:estudio|studio)\s+([^?!.,;]+?)(?:\s+(?:de (?:19|20)\d{2}|que\b|en\b)|[?!.,;]|$)/.exec(latest)?.[1]);
    const author = /\b(?:autor(?:a|es)?|director(?:a|es)?|mangaka|dirigid[oa]s? por|escrit[oa]s? por|cread[oa]s? por)\b/.test(latest);
    const catalogueYears = range ? (range[1] - range[0] < 5
        ? Array.from({ length: range[1] - range[0] + 1 }, (_, index) => range[0] + index) : []) : [...new Set(years)].slice(0, 5);
    const similarTo = /\b(?:parecid[oa]s? a|similar(?:es)? a|del estilo de)\s+([^?!,]+?)(?:\s+pero\b|[?!,]|$)/.exec(latest)?.[1]?.trim();
    return { library, short, finished, pending, evening: evening && !explicitLimit, seriesOnly, firstOnly, maxEpisodes,
        years: catalogueYears, range, genres, excludedGenres, studio, author, similarTo };
}

function matchesGenre(item, genre) {
    return item.genres?.some(name => normalize(name) === genre);
}

function matchesCriteria(item, criteria) {
    return (criteria.range ? Number(item.year) >= criteria.range[0] && Number(item.year) <= criteria.range[1] :
        !criteria.years.length || criteria.years.includes(Number(item.year))) &&
        criteria.genres.every(genre => matchesGenre(item, genre)) &&
        !criteria.excludedGenres.some(genre => matchesGenre(item, genre)) &&
        (!criteria.studio || item.studios?.some(name => studioName(name) === criteria.studio)) &&
        (!criteria.seriesOnly || ['tv', 'ona', 'ova'].includes(item.format)) &&
        (!criteria.firstOnly || !hasSequelTitle(item)) &&
        (!criteria.maxEpisodes || (item.episodes > 0 && item.episodes <= criteria.maxEpisodes)) &&
        (!criteria.evening || (item.episodes > 0 && item.episodeDuration > 0 && item.episodes * item.episodeDuration <= 3 * 3600)) &&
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
    const anchor = criteria.similarTo && [...userList.values(), ...items].find(item =>
        [item.title, item.alternativeTitle].some(title => {
            const name = normalize(title);
            return name === criteria.similarTo || (criteria.similarTo.length >= 4 &&
                (name.startsWith(criteria.similarTo + ':') || name.startsWith(criteria.similarTo + ' ')));
        }));
    const weight = item => (item.mean ?? 0) + item.genres.reduce((sum, genre) =>
        sum + Math.sign(affinity.get(genre) ?? 0) * Math.log1p(Math.abs(affinity.get(genre) ?? 0)), 0) +
        (anchor ? item.genres.filter(genre => anchor.genres.includes(genre)).length * 5 : 0) +
        (userList.get(item.id)?.tracking?.status === 'plan_to_watch' ? 1 : 0);
    return items.filter(item => item.id !== anchor?.id && !excluded.has(item.id) && matchesCriteria(item, criteria) &&
        (!criteria.pending || userList.get(item.id)?.tracking?.status === 'plan_to_watch') &&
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

function messagesForChat(candidates, profile, prompts, variety = false, username) {
    const brief = candidates.map(item => ({
        id: item.id, title: item.title.slice(0, 140), genres: item.genres?.slice(0, 6), episodes: item.episodes || null,
        format: item.format, airing: item.airingStatus, local: item.inLibrary, year: item.year, studios: item.studios?.slice(0, 3),
        minutes: item.episodes && item.episodeDuration ? Math.round(item.episodes * item.episodeDuration / 60) : undefined
    }));
    return [{
        role: 'system',
        content: 'Eres el asistente de recomendaciones de Anime de Nehli. Contesta en español al último mensaje. ' +
            'Nehli es la aplicación. Si te diriges al usuario por su nombre, usa el campo username. ' +
            'Usa las preferencias del usuario y los datos aportados. Recomienda de cero a cinco candidatos. ' +
            'Usa exclusivamente IDs de candidatos. Aplica las preferencias de la consulta y no inventes datos. ' +
            'Cada motivo debe ser breve y explicar el vínculo con la petición. Si ningún candidato encaja, deja suggestions vacío. ' +
            (variety ? 'Prioriza distintas temáticas secundarias, épocas y estudios entre los candidatos que encajen. ' :
                'Prioriza las coincidencias con los gustos del usuario. ') +
            'Devuelve solo JSON con este esquema: {"reply":"resumen breve sin enumerar títulos","suggestions":[{"id":123,"reason":"motivo"}]}.'
    }, {
        role: 'user',
        content: JSON.stringify({ username, favoriteAnime: profile, candidates: brief, conversation: prompts })
    }];
}

function chatResult(content, candidates, criteria, profile = []) {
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
            ...(criteria?.years.length || criteria?.range ? [record.year] : []),
            ...(criteria?.studio ? record.studios.filter(studio => studioName(studio) === criteria.studio) : []),
            ...(criteria?.pending ? ['En tus pendientes'] : []),
            ...(criteria?.maxEpisodes ? [record.episodes + ' episodios'] : []),
            ...(criteria?.evening ? ['Duración estimada: ' + Math.round(record.episodes * record.episodeDuration / 60) + ' min'] : [])
        ];
        const generated = typeof suggestion.reason === 'string' ? suggestion.reason.trim().slice(0, 260) : '';
        const favorite = profile.find(source => source.genres.some(genre => record.genres.includes(genre)));
        const common = favorite && favorite.genres.find(genre => record.genres.includes(genre));
        const affinity = favorite && common ? 'Comparte ' + common + ' con ' + favorite.title + ' (' + favorite.score + '/10 en tu lista).' : '';
        const chatReason = [verified.join(' · ') || generated, affinity].filter(Boolean).join(' ');
        items.push({ ...record, chatReason });
        if (items.length >= 5) break;
    }
    const reply = typeof result.reply === 'string' ? result.reply.trim().slice(0, 450) : '';
    const specific = criteria?.genres.length || criteria?.years.length || criteria?.range || criteria?.studio ||
        criteria?.pending || criteria?.evening || criteria?.firstOnly || criteria?.maxEpisodes;
    return { items, reply: items.length ? (specific ? 'Estos títulos del catálogo cumplen los criterios que pediste.' :
        reply || 'He encontrado estas opciones para ti.') :
        'No he encontrado títulos que encajen con esa petición. Prueba con otros criterios.' };
}

module.exports = { parseChat, wantsRecommendations, referencedAnime, generalMessages, seasonalStatusQuestion, seasonalStatusReply,
    criteriaForChat, candidatesForChat, profileForChat, messagesForChat, chatResult };
