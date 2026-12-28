const { randomBytes, createHash } = require('node:crypto');
const Connection = require('../models/malConnection');
const { sequelize } = require('../config/mysql');
const settings = require('./malSettings');

const pending = new Map();
const fields = 'id,title,main_picture,alternative_titles,num_episodes,mean,start_date,media_type,num_list_users';
const statuses = new Set(['watching', 'completed', 'on_hold', 'dropped', 'plan_to_watch']);
const pageSize = 24;
const catalogFields = 'alternative_titles,start_date,synopsis,mean,genres,main_picture';

class MalError extends Error {
    constructor(status, retryAfter) {
        super('Error al consultar MyAnimeList.');
        this.status = status;
        this.retryAfter = retryAfter;
    }
}

function clientId() { return settings.read().id; }

function oauthConfig() {
    const { id, secret, redirect: value } = settings.read();
    const redirect = settings.redirectUri(value);
    const key = id && redirect && settings.tokenKey();
    return key ? { id, redirect, key, secret } : null;
}

function issuer(config) {
    return createHash('sha256').update(config.id).digest('hex');
}

function connectionTokens(config, row) {
    const current = settings.decrypt(row.credentials, config.key, row.accountId);
    if (current.issuer === issuer(config) || (!current.issuer && process.env.MAL_CLIENT_ID?.trim() === config.id)) return current;
    return null;
}

async function connectedUsername(config, id) {
    const row = await Connection.findByPk(id);
    return row && connectionTokens(config, row) ? row.username : undefined;
}

function authorize(config, session) {
    const now = Date.now();
    for (const [key, request] of pending) if (request.expires <= now) pending.delete(key);
    const state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(48).toString('base64url');
    pending.set(session, { state, verifier, id: config.id, redirect: config.redirect, expires: now + 10 * 60_000 });
    const url = new URL('https://myanimelist.net/v1/oauth2/authorize');
    url.search = new URLSearchParams({
        response_type: 'code', client_id: config.id, redirect_uri: config.redirect,
        state, code_challenge: verifier, code_challenge_method: 'plain'
    });
    return url.href;
}

function consumeAuthorization(config, session, state) {
    const request = pending.get(session);
    if (!request || request.expires <= Date.now() || request.state !== state || request.id !== config.id || request.redirect !== config.redirect) return null;
    pending.delete(session);
    return request.verifier;
}

async function tokens(config, grant, previousRefresh) {
    const form = new URLSearchParams({ client_id: config.id, ...grant });
    if (config.secret) form.set('client_secret', config.secret);
    const response = await fetch('https://myanimelist.net/v1/oauth2/token', {
        method: 'POST', body: form, redirect: 'error', signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) {
        if (response.status === 400 && (await response.json().catch(() => null))?.error === 'invalid_grant') return null;
        throw new MalError(response.status, response.headers.get('retry-after'));
    }
    const { access_token, refresh_token, expires_in } = await response.json();
    const refresh = refresh_token || previousRefresh;
    if (typeof access_token !== 'string' || !access_token || typeof refresh !== 'string' || !refresh ||
        !Number.isFinite(expires_in) || expires_in <= 0) throw new MalError(502);
    return { access: access_token, refresh, expires: Date.now() + expires_in * 1000 };
}

async function request(path, { query, token, body, id } = {}) {
    const url = new URL('https://api.myanimelist.net/v2/' + path);
    if (query) url.search = new URLSearchParams(query);
    const headers = { 'User-Agent': 'Nehli/1.0', ...(token ? { Authorization: 'Bearer ' + token } : { 'X-MAL-CLIENT-ID': id || clientId() }) };
    const response = await fetch(url, {
        headers, redirect: 'error', signal: AbortSignal.timeout(8000),
        ...(body && { method: 'PATCH', body: new URLSearchParams(body) })
    });
    if (!response.ok) throw new MalError(response.status, response.headers.get('retry-after'));
    return response.json();
}

async function connect(config, id, code, verifier) {
    const result = await tokens(config, {
        grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: config.redirect
    });
    if (!result) return null;
    const profile = await request('users/@me', { token: result.access });
    if (typeof profile?.name !== 'string' || !profile.name || profile.name.length > 100) throw new MalError(502);
    await Connection.upsert({ accountId: id, username: profile.name, credentials: settings.encrypt({ ...result, issuer: issuer(config) }, config.key, id) });
    return profile.name;
}

async function accessToken(config, id) {
    return sequelize.transaction(async transaction => {
        const row = await Connection.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
        if (!row) return null;
        const current = connectionTokens(config, row);
        if (!current) return null;
        if (current.expires > Date.now() + 60_000) return current.access;
        const replacement = await tokens(config, { grant_type: 'refresh_token', refresh_token: current.refresh }, current.refresh);
        if (!replacement) {
            await row.destroy({ transaction });
            return null;
        }
        await row.update({ credentials: settings.encrypt({ ...replacement, issuer: issuer(config) }, config.key, id) }, { transaction });
        return replacement.access;
    });
}

function listStatus(status) {
    if (!statuses.has(status?.status)) return null;
    return {
        status: status.status,
        episodes: Number.isSafeInteger(status.num_episodes_watched) ? status.num_episodes_watched : 0,
        score: Number.isSafeInteger(status.score) ? status.score : 0
    };
}

function seasonFromDate(date) {
    if (typeof date !== 'string' || !/^\d{4}-\d{2}/.test(date)) return '';
    const month = Number(date.slice(5, 7));
    if (month < 1 || month > 12) return '';
    return month <= 3 ? 'winter' : month <= 6 ? 'spring' : month <= 9 ? 'summer' : 'fall';
}

function animeResults(payload) {
    if (!Array.isArray(payload?.data)) throw new MalError(502);
    return {
        items: payload.data.flatMap(({ node, list_status }) => {
            if (!Number.isSafeInteger(node?.id) || node.id <= 0 || typeof node.title !== 'string') return [];
            const cover = node.main_picture?.medium;
            const members = Number.isSafeInteger(node.num_list_users) && node.num_list_users >= 0
                ? node.num_list_users : Number(node.anime_num_list_users) || 0;
            return [{
                id: node.id, title: node.title, alternativeTitle: node.alternative_titles?.en || '',
                cover: validCover(cover) ? cover : null,
                episodes: Number.isSafeInteger(node.num_episodes) ? node.num_episodes : 0,
                episodeDuration: Number.isSafeInteger(node.average_episode_duration) && node.average_episode_duration > 0
                    ? node.average_episode_duration : 0,
                mean: Number.isFinite(node.mean) && node.mean > 0 ? node.mean : null,
                year: typeof node.start_date === 'string' ? node.start_date.slice(0, 4) : '',
                format: node.media_type || '',
                airingStatus: typeof node.status === 'string' ? node.status : '',
                genres: Array.isArray(node.genres) ? node.genres.map(genre => genre?.name).filter(name => typeof name === 'string') : [],
                genreIds: Array.isArray(node.genres) ? node.genres.map(genre => genre?.id).filter(Number.isSafeInteger) : [],
                popularity: members,
                members,
                studios: Array.isArray(node.studios) ? node.studios.map(studio => studio?.name).filter(name => typeof name === 'string') : [],
                source: typeof node.source === 'string' ? node.source : '',
                rating: typeof node.rating === 'string' ? node.rating : '',
                season: typeof node.start_season?.season === 'string' ? node.start_season.season : seasonFromDate(node.start_date),
                broadcast: broadcastTime(node.broadcast),
                tracking: listStatus(list_status ?? node.my_list_status)
            }];
        }),
        more: Boolean(payload.paging?.next)
    };
}

async function search(q, offset, token, detailed = false) {
    const searchFields = detailed
        ? fields + ',status,genres,studios,average_episode_duration,source,rating,broadcast'
        : fields;
    return animeResults(await request('anime', {
        query: { q, offset, limit: pageSize, fields: token ? searchFields + ',my_list_status' : searchFields }, token
    }));
}

async function relatedAnime(id, token) {
    const detail = await relations(id, token);
    const entries = [
        ...(Array.isArray(detail?.recommendations) ? detail.recommendations : []),
        ...(Array.isArray(detail?.related_anime) ? detail.related_anime : [])
    ];
    const seen = new Set([id]);
    const items = [];
    for (const entry of entries) {
        if (items.length >= 18) break;
        const [item] = animeResults({ data: [entry] }).items;
        if (!item || seen.has(item.id)) continue;
        seen.add(item.id);
        items.push(item);
    }
    return items;
}

async function list(status, offset, token, sort = 'list_updated_at', finishedOnly = false, filters = {}) {
    const { formats, minutes, episodes, genres, minScore, libraryMatches } = filters;
    if (sort === 'remaining' || sort === 'mal_score' || finishedOnly || Object.values(filters).some(Boolean)) {
        const items = [];
        for (let cursor = 0; ; cursor += 1000) {
            const page = animeResults(await request('users/@me/animelist', {
                query: { ...(status && { status }), offset: cursor, limit: 1000,
                    sort: ['remaining', 'mal_score'].includes(sort) ? 'list_updated_at' : sort,
                    fields: fields + ',list_status,status,genres,average_episode_duration' }, token
            }));
            items.push(...page.items);
            if (!page.more || !page.items.length) break;
        }
        const remaining = item => item.episodes ? Math.max(0, item.episodes - (item.tracking?.episodes ?? 0)) : Infinity;
        let visible = items.filter(item => (!finishedOnly || item.airingStatus === 'finished_airing') &&
            (!formats?.length || formats.includes(item.format)) &&
            (!genres?.length || genres.some(genre => item.genreIds.includes(genre))) &&
            (!minScore || (item.mean ?? 0) >= minScore) &&
            (!episodes || (item.episodes > 0 && item.episodes <= episodes)) &&
            (!minutes || (item.episodes > 0 && item.episodeDuration > 0 && item.episodes * item.episodeDuration <= minutes * 60)));
        if (libraryMatches) {
            const matches = await libraryMatches(visible);
            visible = visible.filter(item => matches.has(item.id));
        }
        if (sort === 'remaining') visible.sort((a, b) => remaining(a) - remaining(b));
        if (sort === 'mal_score') visible.sort((a, b) => (b.mean ?? -1) - (a.mean ?? -1));
        return { items: visible.slice(offset, offset + pageSize), more: offset + pageSize < visible.length };
    }
    return animeResults(await request('users/@me/animelist', {
        query: { ...(status && { status }), offset, limit: pageSize, sort, fields: fields + ',list_status,genres' }, token
    }));
}

async function suggestions(offset, token) {
    const page = animeResults(await request('anime/suggestions', {
        query: { offset, limit: pageSize, fields: fields + ',my_list_status,status,genres' }, token
    }));
    return { ...page, items: page.items.filter(item => !item.tracking) };
}

const relationsCache = new Map();
function relations(id, token) {
    const cached = relationsCache.get(id);
    if (cached?.expires > Date.now()) return cached.result;
    if (relationsCache.size >= 300) relationsCache.delete(relationsCache.keys().next().value);
    const nodeFields = fields + ',status,genres,studios,average_episode_duration,source,rating,broadcast';
    const selection = nodeFields + ',related_anime{node{' + nodeFields + '}},recommendations{node{' + nodeFields + '}}';
    const result = request('anime/' + id, { query: { fields: selection }, token });
    relationsCache.set(id, { expires: Date.now() + 6 * 60 * 60_000, result });
    void result.catch(() => {
        if (relationsCache.get(id)?.result === result) relationsCache.delete(id);
    });
    return result;
}

async function userAnimeList(token) {
    const library = new Map();
    for (let offset = 0; ; offset += 1000) {
        const page = await request('users/@me/animelist', {
            token, query: { offset, limit: 1000, sort: 'list_updated_at', fields: fields + ',list_status,status,genres,studios,average_episode_duration,source,rating,broadcast', nsfw: true }
        });
        const listPage = animeResults(page);
        for (const item of listPage.items) library.set(item.id, item);
        if (!listPage.more || !page.data.length) break;
    }
    return library;
}

async function withoutPrequels(items, token) {
    const verified = [];
    for (let offset = 0; offset < items.length && verified.length < 12; offset += 4) {
        const batch = items.slice(offset, offset + 4);
        const eligible = await Promise.all(batch.map(async item => {
            const detail = await relations(item.id, token);
            return Array.isArray(detail?.related_anime) &&
                detail.related_anime.every(relation => relation.relation_type !== 'prequel');
        }));
        verified.push(...batch.filter((_item, index) => eligible[index]));
    }
    return verified;
}

const chatCatalogues = new Map();
function chatCatalogue(year, season) {
    const key = season ? year + ':' + season : year ?? 'all';
    const id = clientId();
    const current = chatCatalogues.get(key);
    if (current?.id === id && current.expires > Date.now()) return current.result;
    if (chatCatalogues.size >= 24) chatCatalogues.delete(chatCatalogues.keys().next().value);
    const metadata = fields + ',genres,studios,status,average_episode_duration';
    const requests = year ? (season ? [season] : ['winter', 'spring', 'summer', 'fall']).map(season => request('anime/season/' + year + '/' + season, {
        id, query: { fields: metadata, limit: 500, sort: 'anime_num_list_users' }
    })) : [0, 500, 1000].map(offset => request('anime/ranking', {
        id, query: { ranking_type: 'bypopularity', fields: metadata, limit: 500, offset }
    }));
    const result = Promise.all(requests).then(pages => [...new Map(
        pages.flatMap(page => animeResults(page).items).map(item => [item.id, item])
    ).values()]);
    chatCatalogues.set(key, { id, expires: Date.now() + 6 * 60 * 60_000, result });
    void result.catch(() => {
        if (chatCatalogues.get(key)?.result === result) chatCatalogues.delete(key);
    });
    return result;
}

async function forYou(token) {
    const fallback = suggestions(0, token).catch(() => null);
    const library = await userAnimeList(token);

    const completed = [...library.values()].filter(item => item.tracking?.status === 'completed');
    const favorites = completed.filter(item => item.tracking.score >= 7)
        .sort((a, b) => b.tracking.score - a.tracking.score).slice(0, 6);
    const bases = new Map([...favorites, ...completed.slice(0, 8)].map(item => [item.id, item]));
    const similar = new Map(), sequels = new Map();
    const sources = [...bases.values()];
    let incomplete = false;
    for (let offset = 0; offset < sources.length; offset += 4) {
        const batch = sources.slice(offset, offset + 4);
        const results = await Promise.allSettled(batch.map(item => relations(item.id, token)));
        for (const [index, result] of results.entries()) {
            if (result.status === 'rejected') { incomplete = true; continue; }
            const source = batch[index];
            const score = source.tracking.score;
            const reason = { title: source.title, score };
            const data = result.value;
            for (const related of data.related_anime || []) {
                if (related.relation_type !== 'sequel') continue;
                const [anime] = animeResults({ data: [related] }).items;
                if (!anime || anime.id === source.id || sequels.has(anime.id)) continue;
                const tracked = library.get(anime.id);
                if (tracked?.tracking && !['plan_to_watch', 'watching', 'on_hold'].includes(tracked.tracking.status)) continue;
                sequels.set(anime.id, { ...(tracked || anime), reason });
            }
            if (score > 0 && score < 7) continue;
            for (const recommendation of (data.recommendations || []).slice(0, 15)) {
                const [anime] = animeResults({ data: [recommendation] }).items;
                if (!anime || library.has(anime.id)) continue;
                const weight = (score || 6) + Math.log1p(Math.max(0, Number(recommendation.num_recommendations) || 0));
                const previous = similar.get(anime.id);
                if (!previous || weight > previous.weight) similar.set(anime.id, { anime, weight, reason });
            }
        }
    }

    const recommendations = new Map([...similar.values()].sort((a, b) => b.weight - a.weight)
        .filter(({ anime }) => !sequels.has(anime.id)).map(({ anime, reason }) => [anime.id, { ...anime, reason }]));
    const suggestionsPage = await fallback;
    for (const anime of suggestionsPage?.items || []) {
        if (!library.has(anime.id) && !sequels.has(anime.id) && !recommendations.has(anime.id)) {
            recommendations.set(anime.id, { ...anime, reason: null });
        }
    }
    return { sequels: [...sequels.values()], recommendations: [...recommendations.values()], incomplete: incomplete || !suggestionsPage };
}

function countBy(groups, key) {
    groups.set(key, (groups.get(key) || 0) + 1);
}

function addRanked(groups, labels, score) {
    const names = new Set(Array.isArray(labels) ? labels.map(label => label?.name).filter(name => typeof name === 'string' && name) : []);
    for (const name of names) {
        const group = groups.get(name) || { name, count: 0, rated: 0, sum: 0 };
        group.count++;
        if (score) {
            group.rated++;
            group.sum += score;
        }
        groups.set(name, group);
    }
}

function rankings(groups) {
    return [...groups.values()].map(({ sum, rated, ...group }) => ({
        ...group, rated, mean: rated ? sum / rated : null
    }));
}

async function statistics(token) {
    const byStatus = Object.fromEntries([...statuses].map(status => [status, 0]));
    const scores = Array.from({ length: 10 }, (_, index) => ({ score: index + 1, titles: [] }));
    const years = new Map(), formats = new Map(), genres = new Map(), studios = new Map(), decades = new Map();
    const comparisons = [], pending = [];
    const seen = new Set();
    let episodes = 0, durationEpisodes = 0, seconds = 0, rated = 0, scoreTotal = 0;
    const fields = 'id,title,main_picture,media_type,start_date,mean,num_episodes,average_episode_duration,genres,studios,list_status';
    const limit = 1000;
    for (let offset = 0; ; offset += limit) {
        const page = await request('users/@me/animelist', { token, query: { offset, limit, fields, nsfw: true } });
        if (!Array.isArray(page?.data)) throw new MalError(502);
        for (const { node, list_status } of page.data) {
            const tracking = listStatus(list_status);
            if (!tracking || !Number.isSafeInteger(node?.id) || node.id < 1 ||
                typeof node.title !== 'string' || seen.has(node.id)) continue;
            seen.add(node.id);
            byStatus[tracking.status]++;
            const watched = Math.max(0, tracking.episodes);
            const score = tracking.score >= 1 && tracking.score <= 10 ? tracking.score : 0;
            const cover = node.main_picture?.medium;
            const title = { id: node.id, title: node.title, cover: validCover(cover) ? cover : null };
            const knownDuration = Number.isFinite(node.average_episode_duration) && node.average_episode_duration > 0;
            const knownEpisodes = knownDuration ? watched : 0;
            const watchSeconds = knownEpisodes * (knownDuration ? node.average_episode_duration : 0);
            episodes += watched;
            durationEpisodes += knownEpisodes;
            seconds += watchSeconds;
            if (score) {
                rated++;
                scoreTotal += score;
                scores[score - 1].titles.push(title);
                if (Number.isFinite(node.mean) && node.mean > 0 && node.mean <= 10) {
                    comparisons.push({ ...title, score, community: node.mean, difference: score - node.mean });
                }
            }
            const totalEpisodes = Number.isSafeInteger(node.num_episodes) && node.num_episodes > 0 ? node.num_episodes : 0;
            if (['watching', 'plan_to_watch', 'on_hold'].includes(tracking.status) && (!totalEpisodes || watched < totalEpisodes)) {
                pending.push({ ...title, episodes: totalEpisodes, tracking: { ...tracking, episodes: watched },
                    remaining: totalEpisodes ? totalEpisodes - watched : null });
            }

            const year = typeof node.start_date === 'string' && /^\d{4}(?:-|$)/.test(node.start_date) ? node.start_date.slice(0, 4) : 'unknown';
            const format = typeof node.media_type === 'string' && node.media_type ? node.media_type : 'unknown';
            countBy(years, year);
            const distribution = formats.get(format) || { label: format, count: 0, episodes: 0, durationEpisodes: 0, seconds: 0 };
            distribution.count++;
            distribution.episodes += watched;
            distribution.durationEpisodes += knownEpisodes;
            distribution.seconds += watchSeconds;
            formats.set(format, distribution);
            if (watched || tracking.status === 'completed') {
                addRanked(genres, node.genres, score);
                addRanked(studios, node.studios, score);
                if (year !== 'unknown') {
                    const decade = Math.floor(Number(year) / 10) * 10;
                    const group = decades.get(decade) || { decade, count: 0, genres: new Map(), studios: new Map() };
                    group.count++;
                    addRanked(group.genres, node.genres, score);
                    addRanked(group.studios, node.studios, score);
                    decades.set(decade, group);
                }
            }
        }
        if (!page.paging?.next || !page.data.length) break;
    }
    const distribution = groups => [...groups].map(([label, count]) => ({ label, count }));
    comparisons.sort((a, b) => b.difference - a.difference || a.id - b.id);
    pending.sort((a, b) => (a.remaining ?? Infinity) - (b.remaining ?? Infinity) ||
        b.tracking.episodes - a.tracking.episodes || a.title.localeCompare(b.title));
    return {
        total: seen.size, episodes, durationEpisodes, seconds, rated, mean: rated ? scoreTotal / rated : null,
        byStatus, scores, years: distribution(years).sort((a, b) => a.label.localeCompare(b.label)),
        formats: [...formats.values()].sort((a, b) => b.count - a.count),
        genres: rankings(genres), studios: rankings(studios), pending,
        decades: [...decades.values()].sort((a, b) => b.decade - a.decade).map(group => ({
            ...group, genres: rankings(group.genres), studios: rankings(group.studios)
        })),
        comparison: {
            count: comparisons.length,
            meanDifference: comparisons.length ? comparisons.reduce((sum, item) => sum + item.difference, 0) / comparisons.length : null,
            higher: comparisons.filter(item => item.difference > 0).slice(0, 5),
            lower: comparisons.filter(item => item.difference < 0).slice(-5).reverse()
        }
    };
}

function broadcastTime(broadcast) {
    if (!['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].includes(broadcast?.day_of_the_week) ||
        typeof broadcast.start_time !== 'string' || !/^(?:[01]\d|2[0-9]):[0-5]\d$/.test(broadcast.start_time)) return null;
    return { day: broadcast.day_of_the_week, time: broadcast.start_time };
}

async function airingList(status, token) {
    const entries = [];
    const limit = 1000;
    for (let offset = 0; ; offset += limit) {
        const page = await request('users/@me/animelist', {
            query: { status, offset, limit, fields: fields + ',list_status,status,broadcast' }, token
        });
        if (!Array.isArray(page?.data)) throw new MalError(502);
        entries.push(...page.data.filter(({ node }) => node?.status === 'currently_airing'));
        if (!page.paging?.next || !page.data.length) return entries;
    }
}

async function calendar(token) {
    const lists = await Promise.all(['watching', 'plan_to_watch'].map(status => airingList(status, token)));
    const entries = new Map();
    for (const entry of lists.flat()) {
        if (!entries.has(entry.node.id)) entries.set(entry.node.id, entry);
    }
    const { items } = animeResults({ data: [...entries.values()] });
    return items.map(item => ({ ...item, broadcast: broadcastTime(entries.get(item.id).node.broadcast) }));
}

async function update(id, values, token, node) {
    if (!node && (values.episodes === 1 || values.status === 'completed')) {
        node = await request('anime/' + id, { query: { fields: 'num_episodes,my_list_status' }, token });
    }
    const previous = node?.my_list_status;
    const starting = values.episodes === 1 && !(previous?.num_episodes_watched > 0) && !previous?.start_date;
    const finishing = node?.num_episodes > 0 && values.episodes === node.num_episodes &&
        !(previous?.num_episodes_watched >= node.num_episodes) && !previous?.finish_date;
    const now = new Date();
    const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(value => String(value).padStart(2, '0')).join('-');
    const result = listStatus(await request('anime/' + id + '/my_list_status', {
        token, body: { status: values.status, ...(values.score !== undefined && { score: values.score }), num_watched_episodes: values.episodes,
          ...(starting && { start_date: date }), ...(finishing && { finish_date: date }) }
    }));
    if (!result) throw new MalError(502);
    return result;
}

async function episodeDetails(episode, token) {
    const node = await request('anime/' + episode.id, { query: { fields: 'num_episodes,my_list_status' }, token });
    const tracking = listStatus(node?.my_list_status);
    return {
        ...episode,
        watched: tracking ? tracking.status === 'completed' || tracking.episodes >= episode.number : null,
        totalEpisodes: Number.isSafeInteger(node?.num_episodes) ? node.num_episodes : 0,
        tracking
    };
}

async function episodeProgress(episode, token, save = false) {
    const node = await request('anime/' + episode.id, { query: { fields: 'num_episodes,my_list_status' }, token });
    const tracking = listStatus(node?.my_list_status);
    if (!tracking || !['watching', 'plan_to_watch', 'on_hold'].includes(tracking.status) ||
        episode.number !== tracking.episodes + 1 || (node.num_episodes > 0 && episode.number > node.num_episodes)) return null;
    if (!save) return episode;
    await update(episode.id, {
        episodes: episode.number,
        status: episode.number === node.num_episodes ? 'completed' : 'watching'
    }, token, node);
    return episode;
}

function validCover(value) {
    return typeof value === 'string' && /^https:\/\/cdn\.myanimelist\.net\//i.test(value);
}

function catalogEntry(node) {
    if (!Number.isSafeInteger(node?.id) || node.id <= 0 || typeof node.title !== 'string' || !node.title.trim()) return undefined;
    const alternate = node.alternative_titles || {};
    const cover = node.main_picture?.large || node.main_picture?.medium;
    return {
        id: node.id, provider: 'mal',
        titles: [node.title, alternate.en, alternate.ja, ...(Array.isArray(alternate.synonyms) ? alternate.synonyms : [])]
            .filter(title => typeof title === 'string' && title.trim()),
        year: Number(node.start_date?.slice(0, 4)) || undefined,
        synopsis: typeof node.synopsis === 'string' ? node.synopsis.trim() || undefined : undefined,
        rating: Number.isFinite(node.mean) && node.mean > 0 ? node.mean : null,
        genres: Array.isArray(node.genres) ? node.genres.map(genre => genre.name).filter(Boolean) : [],
        coverUrl: validCover(cover) ? cover : undefined,
        sourceUrl: 'https://myanimelist.net/anime/' + node.id
    };
}

async function catalogSearch(q) {
    if (!clientId()) return [];
    const result = await request('anime', { query: { q: q.slice(0, 100), limit: 12, fields: catalogFields } });
    return (result?.data || []).map(({ node }) => catalogEntry(node)).filter(Boolean);
}

async function franchise(id, token) {
    const limit = 12;
    const groups = new Map([[id, 'main']]);
    const nodes = new Map();
    const previous = new Map();
    const visited = new Set();
    const pending = [id];
    const mainRelations = new Set(['prequel', 'sequel']);
    const extraRelations = new Set(['side_story', 'parent_story', 'summary']);
    const alternativeRelations = new Set(['alternative_version', 'alternative_setting']);
    const tracking = token ? userAnimeList(token).catch(() => null) : Promise.resolve(undefined);
    let partial = false;
    while (pending.length && visited.size < limit) {
        const batch = pending.splice(0, Math.min(4, limit - visited.size));
        const results = await Promise.allSettled(batch.map(current => relations(current)));
        for (const [index, current] of batch.entries()) {
            visited.add(current);
            const result = results[index];
            if (result.status === 'rejected') {
                if (current === id) throw result.reason;
                partial = true;
                continue;
            }
            const { related_anime: related = [], ...detail } = result.value;
            nodes.set(current, { ...nodes.get(current), ...detail });
            for (const { node, relation_type: type } of related) {
                if (!Number.isSafeInteger(node?.id) || node.id < 1 || node.id === current) continue;
                let group;
                if (mainRelations.has(type)) {
                    group = 'main';
                    const [earlier, later] = type === 'prequel' ? [node.id, current] : [current, node.id];
                    if (!previous.has(later)) previous.set(later, new Set());
                    previous.get(later).add(earlier);
                } else if (extraRelations.has(type)) group = type === 'parent_story' ? 'main' : 'extra';
                else if (alternativeRelations.has(type)) group = 'alternative';
                if (!group) continue;
                if (!nodes.has(node.id)) nodes.set(node.id, node);
                if (!groups.has(node.id) || group === 'main') groups.set(node.id, group);
                if (type === 'parent_story' && current === id) groups.set(id, 'extra');
                if (group === 'main' && !visited.has(node.id) && !batch.includes(node.id) && !pending.includes(node.id)) {
                    pending.push(node.id);
                }
            }
        }
    }
    const tracked = await tracking;
    const trackingState = tracked ? 'available' : token ? 'unavailable' : 'disconnected';
    const items = animeResults({ data: [...nodes.values()].map(node => ({ node })) }).items.map(item => ({
        ...item, group: groups.get(item.id), tracking: tracked?.get(item.id)?.tracking ?? null
    }));
    items.sort((a, b) => (a.year || '9999').localeCompare(b.year || '9999') || a.id - b.id);
    const byId = new Map(items.map(item => [item.id, item]));
    const ordered = [];
    const added = new Set();
    function visit(item) {
        if (added.has(item.id)) return;
        added.add(item.id);
        if (item.group === 'main') {
            for (const before of previous.get(item.id) || []) {
                const earlier = byId.get(before);
                if (earlier?.group === 'main') visit(earlier);
            }
        }
        ordered.push(item);
    }
    items.forEach(visit);
    const next = tracked ? ordered.find(item => item.group === 'main' &&
        item.airingStatus !== 'not_yet_aired' && !['completed', 'dropped'].includes(item.tracking?.status) &&
        (!item.episodes || (item.tracking?.episodes ?? 0) < item.episodes)) : undefined;
    return { items: ordered, nextId: next?.id, trackingState, partial: partial || pending.length > 0 };
}

async function catalogDetail(id) {
    if (!clientId()) return undefined;
    return catalogEntry(await request('anime/' + id, { query: { fields: catalogFields } }));
}

async function verifyClient(id) {
    const result = await request('anime/ranking', { id, query: { ranking_type: 'bypopularity', limit: 1 } });
    if (!Array.isArray(result?.data) || !result.data.length) throw new MalError(502);
}

let rankedGenres;
let rankingRequest;

async function genreRanking() {
    const id = clientId();
    if (rankedGenres?.id === id && rankedGenres.expires > Date.now()) return rankedGenres.data;
    rankingRequest ??= request('anime/ranking', {
        id, query: { ranking_type: 'bypopularity', limit: 500, fields: fields + ',genres' }
    }).then(result => {
        if (!Array.isArray(result?.data)) throw new MalError(502);
        rankedGenres = { id, data: result.data, expires: Date.now() + 6 * 60 * 60_000 };
        return rankedGenres.data;
    }).catch(error => {
        if (rankedGenres?.id === id) return rankedGenres.data;
        throw error;
    }).finally(() => rankingRequest = undefined);
    return rankingRequest;
}

async function discover({ kind, year, season, genre, page = 1 }) {
    if (kind === 'season') {
        const endpoint = 'anime/season/' + year + '/' + season;
        const titles = new Map();
        let offset = 0;
        for (;;) {
            const result = await request(endpoint, {
                query: { limit: 500, offset, fields: fields + ',genres,status,studios,average_episode_duration,source,rating,broadcast', sort: 'anime_num_list_users' }
            });
            const { items, more } = animeResults(result);
            for (const item of items) if (!titles.has(item.id)) titles.set(item.id, item);
            if (!more) return { items: [...titles.values()], more: false };

            const next = Number(new URL(result.paging.next, 'https://api.myanimelist.net').searchParams.get('offset'));
            if (!Number.isSafeInteger(next) || next <= offset || !result.data.length) throw new MalError(502);
            offset = next;
        }
    }
    if (kind === 'genre') {
        const filtered = (await genreRanking()).filter(({ node }) => node?.genres?.some(item => item.id === genre));
        const start = (page - 1) * pageSize;
        const { items } = animeResults({ data: filtered.slice(start, start + pageSize) });
        return { items, more: start + pageSize < filtered.length, pages: Math.max(1, Math.ceil(filtered.length / pageSize)) };
    }
    return animeResults(await request('anime/ranking', {
        query: { ranking_type: 'bypopularity', limit: pageSize, offset: (page - 1) * pageSize, fields }
    }));
}

module.exports = { verifyClient, connectedUsername, validCover, catalogSearch, catalogDetail, franchise, discover, clientId, oauthConfig, authorize, consumeAuthorization, connect, accessToken, statuses, search, relatedAnime, list, suggestions, forYou, userAnimeList, chatCatalogue, withoutPrequels, statistics, calendar, update, episodeProgress, episodeDetails, MalError };
