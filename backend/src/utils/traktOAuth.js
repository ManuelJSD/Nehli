const { randomBytes, createCipheriv, createDecipheriv } = require('node:crypto');
const Connection = require('../models/traktConnection');
const { sequelize } = require('../config/mysql');

const pending = new Map();

function config() {
    const clientId = process.env.TRAKT_CLIENT_ID?.trim();
    const keyText = process.env.TRAKT_TOKEN_KEY?.trim();
    if (!clientId || !/^[0-9a-f]{64}$/i.test(keyText || '')) return null;
    return { clientId, key: Buffer.from(keyText, 'hex') };
}

const authUrl = 'https://auth.trakt.tv/oauth/';

function authRequest(config, path, body) {
    return fetch(authUrl + path, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'Nehli/1.0' },
        body: JSON.stringify({ client_id: config.clientId, ...body })
    });
}

function clearAuthorization(sessionToken) {
    pending.delete(sessionToken);
}

async function startDevice(config, sessionToken) {
    const now = Date.now();
    for (const [key, value] of pending) if (value.expires <= now) pending.delete(key);
    const current = pending.get(sessionToken);
    if (current) return current.display;
    const response = await authRequest(config, 'device/code', {});
    if (!response.ok) throw new Error('Trakt no pudo generar el código.');
    const data = await response.json();
    const url = new URL(data.verification_url);
    if (url.protocol !== 'https:' || !['trakt.tv', 'auth.trakt.tv', 'app.trakt.tv'].includes(url.hostname) ||
        url.username || url.password || typeof data.device_code !== 'string' || !data.device_code ||
        typeof data.user_code !== 'string' || !data.user_code ||
        !Number.isSafeInteger(data.expires_in) || data.expires_in <= 0 ||
        !Number.isSafeInteger(data.interval) || data.interval <= 0) throw new Error('Respuesta de Trakt no válida.');
    const display = { code: data.user_code, url: url.href };
    pending.set(sessionToken, {
        display, code: data.device_code, expires: now + data.expires_in * 1000,
        interval: data.interval * 1000, nextPoll: now + data.interval * 1000
    });
    return display;
}

async function pollDevice(config, sessionToken, accountId) {
    const request = pending.get(sessionToken);
    if (!request || request.expires <= Date.now()) {
        clearAuthorization(sessionToken);
        return 'expired';
    }
    if (request.polling || request.nextPoll > Date.now()) return 'pending';
    request.polling = true;
    request.nextPoll = Date.now() + request.interval;
    try {
        const response = await authRequest(config, 'device/token', { code: request.code });
        if (response.status === 400) return 'pending';
        if (response.status === 429) {
            request.interval += 5000;
            request.nextPoll = Date.now() + request.interval;
            return 'pending';
        }
        if ([404, 409, 410, 418].includes(response.status)) {
            clearAuthorization(sessionToken);
            return response.status === 418 ? 'denied' : 'expired';
        }
        const tokens = await readTokens(response);
        if (pending.get(sessionToken) !== request) return 'expired';
        await Connection.upsert({ accountId, credentials: seal(tokens, config.key, accountId) });
        clearAuthorization(sessionToken);
        return 'connected';
    } finally {
        request.polling = false;
    }
}

function seal(tokens, key, accountId) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(String(accountId)));
    const data = Buffer.concat([cipher.update(JSON.stringify(tokens)), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}

function unseal(value, key, accountId) {
    const data = Buffer.from(value, 'base64');
    const cipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
    cipher.setAAD(Buffer.from(String(accountId)));
    cipher.setAuthTag(data.subarray(12, 28));
    return JSON.parse(Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString());
}

async function readTokens(response) {
    if (!response.ok) throw new Error('Falló la autenticación de Trakt.');
    const { access_token, refresh_token, expires_in } = await response.json();
    if (!access_token || !refresh_token || !Number.isFinite(expires_in) || expires_in <= 0) {
        throw new Error('Trakt devolvió credenciales no válidas.');
    }
    return { access_token, refresh_token, expires: Date.now() + expires_in * 1000 };
}

async function refreshTokens(config, refreshToken) {
    const response = await authRequest(config, 'token', { grant_type: 'refresh_token', refresh_token: refreshToken });
    if (response.status === 400 && (await response.clone().json().catch(() => null))?.error === 'invalid_grant') return null;
    return readTokens(response);
}

async function accessToken(config, accountId) {
    return sequelize.transaction(async transaction => {
        const row = await Connection.findByPk(accountId, { transaction, lock: transaction.LOCK.UPDATE });
        if (!row) return null;
        const tokens = unseal(row.credentials, config.key, accountId);
        if (tokens.expires > Date.now() + 30_000) return tokens.access_token;
        const refreshed = await refreshTokens(config, tokens.refresh_token);
        if (!refreshed) {
            await row.destroy({ transaction });
            return null;
        }
        await row.update({ credentials: seal(refreshed, config.key, accountId) }, { transaction });
        return refreshed.access_token;
    });
}

module.exports = { config, startDevice, pollDevice, clearAuthorization, accessToken };
