const LOCAL_TRACK = /^[a-f0-9]{64}$/;
const YOUTUBE_TRACK = /^[\w-]{11}$/;

function isLocalTrackId(id) {
    return typeof id === 'string' && LOCAL_TRACK.test(id);
}

function isYoutubeTrackId(id) {
    return typeof id === 'string' && YOUTUBE_TRACK.test(id);
}

function trackOrigin(id) {
    if (isLocalTrackId(id)) return 'local';
    if (isYoutubeTrackId(id)) return 'youtube';
}

function isTrackRef(ref) {
    return isLocalTrackId(ref) || (typeof ref === 'string' && ref.startsWith('youtube:') && isYoutubeTrackId(ref.slice(8)));
}

function toTrackRef(id, origin) {
    if (origin === 'youtube' || isYoutubeTrackId(id)) return 'youtube:' + id;
    return id;
}

function splitTrackRef(ref) {
    if (isLocalTrackId(ref)) return { id: ref, origin: 'local' };
    if (typeof ref === 'string' && ref.startsWith('youtube:') && isYoutubeTrackId(ref.slice(8))) {
        return { id: ref.slice(8), origin: 'youtube' };
    }
    if (isYoutubeTrackId(ref)) return { id: ref, origin: 'youtube' };
    return undefined;
}

// Legacy playlists stored plain strings, and older exports could contain { id, origin } objects.
function normalizePlaylistTracks(raw) {
    let value = raw;
    if (typeof value === 'string') {
        try { value = JSON.parse(value); } catch { return []; }
    }
    if (!Array.isArray(value)) return [];
    const tracks = [];
    for (const item of value) {
        if (typeof item === 'string') {
            if (isTrackRef(item)) tracks.push(item);
        } else if (item && typeof item === 'object' && typeof item.id === 'string') {
            if (isLocalTrackId(item.id)) tracks.push(item.id);
            else if (isYoutubeTrackId(item.id) && item.origin !== 'local') tracks.push('youtube:' + item.id);
        }
    }
    return tracks.slice(0, 1000);
}

async function migrateMusicCollections(sequelize) {
    const queryInterface = sequelize.getQueryInterface();
    let table;
    try { table = await queryInterface.describeTable('music_collections'); }
    catch { return; }
    if (!table.origin) {
        await queryInterface.addColumn('music_collections', 'origin', {
            type: 'VARCHAR(16)', allowNull: false, defaultValue: 'local'
        });
    }
    const [rows] = await sequelize.query('SELECT accountId, id, kind, origin, tracks FROM music_collections');
    for (const row of rows) {
        if (row.kind === 'favorite') {
            const origin = isYoutubeTrackId(row.id) ? 'youtube' : 'local';
            if (row.origin !== origin) {
                await sequelize.query('UPDATE music_collections SET origin = ? WHERE accountId = ? AND id = ? AND kind = ?',
                    { replacements: [origin, row.accountId, row.id, row.kind] });
            }
            continue;
        }
        if (row.kind !== 'playlist') continue;
        const parsed = typeof row.tracks === 'string' ? (() => { try { return JSON.parse(row.tracks); } catch { return []; } })() : row.tracks;
        const normalized = normalizePlaylistTracks(parsed);
        if (JSON.stringify(parsed) !== JSON.stringify(normalized)) {
            await sequelize.query('UPDATE music_collections SET tracks = ? WHERE accountId = ? AND id = ? AND kind = ?',
                { replacements: [JSON.stringify(normalized), row.accountId, row.id, row.kind] });
        }
    }
}

module.exports = {
    isLocalTrackId, isYoutubeTrackId, trackOrigin, isTrackRef, toTrackRef, splitTrackRef,
    normalizePlaylistTracks, migrateMusicCollections
};
