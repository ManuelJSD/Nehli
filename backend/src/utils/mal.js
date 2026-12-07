const { randomBytes, createHash } = require('node:crypto');
const Connection = require('../models/malConnection');
const { sequelize } = require('../config/mysql');
const settings = require('./malSettings');

const pending = new Map();
const fields = 'id,title,main_picture,alternative_titles,num_episodes,mean,start_date,media_type';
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

function animeResults(payload) {
    if (!Array.isArray(payload?.data)) throw new MalError(502);
    return {
        items: payload.data.flatMap(({ node, list_status }) => {
            if (!Number.isSafeInteger(node?.id) || node.id <= 0 || typeof node.title !== 'string') return [];
            const cover = node.main_picture?.medium;
            return [{
                id: node.id, title: node.title, alternativeTitle: node.alternative_titles?.en || '',
                cover: validCover(cover) ? cover : null,
                episodes: Number.isSafeInteger(node.num_episodes) ? node.num_episodes : 0,
                mean: Number.isFinite(node.mean) && node.mean > 0 ? node.mean : null,
                year: typeof node.start_date === 'string' ? node.start_date.slice(0, 4) : '',
                format: node.media_type || '',
                tracking: listStatus(list_status ?? node.my_list_status)
            }];
        }),
        more: Boolean(payload.paging?.next)
    };
}

async function search(q, offset, token) {
    return animeResults(await request('anime', { query: { q, offset, limit: pageSize, fields: token ? fields + ',my_list_status' : fields }, token }));
}

async function list(status, offset, token) {
    return animeResults(await request('users/@me/animelist', {
        query: { ...(status && { status }), offset, limit: pageSize, sort: 'list_updated_at', fields: fields + ',list_status' }, token
    }));
}

async function suggestions(offset, token) {
    const page = animeResults(await request('anime/suggestions', {
        query: { offset, limit: pageSize, fields: fields + ',my_list_status' }, token
    }));
    return { ...page, items: page.items.filter(item => !item.tracking) };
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

async function update(id, values, token) {
    const result = listStatus(await request('anime/' + id + '/my_list_status', {
        token, body: { status: values.status, score: values.score, num_watched_episodes: values.episodes }
    }));
    if (!result) throw new MalError(502);
    return result;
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

async function discover({ kind, year, season, genre, page }) {
    if (kind === 'season') {
        return animeResults(await request('anime/season/' + year + '/' + season, {
            query: { limit: 24, fields, sort: 'anime_num_list_users' }
        }));
    }
    if (kind === 'genre') {
        const filtered = (await genreRanking()).filter(({ node }) => node?.genres?.some(item => item.id === genre));
        const start = (page - 1) * pageSize;
        const { items } = animeResults({ data: filtered.slice(start, start + pageSize) });
        return { items, more: start + pageSize < filtered.length, pages: Math.max(1, Math.ceil(filtered.length / pageSize)) };
    }
    return animeResults(await request('anime/ranking', {
        query: { ranking_type: 'bypopularity', limit: 24, fields }
    }));
}

module.exports = { verifyClient, connectedUsername, validCover, catalogSearch, catalogDetail, discover, clientId, oauthConfig, authorize, consumeAuthorization, connect, accessToken, statuses, search, list, suggestions, calendar, update, MalError };
