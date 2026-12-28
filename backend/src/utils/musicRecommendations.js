const normalizeArtist = value => {
    const artist = String(value || '').normalize('NFKC').trim().toLocaleLowerCase('es');
    return artist === 'artista desconocido' ? '' : artist;
};

function recommendMusic(tracks, history, favorites, playlists, limit = 24, now = Date.now()) {
    const byId = new Map(tracks.map(track => [track.id, track]));
    const favoriteIds = new Set(favorites);
    const played = new Map(history.map(row => [row.trackId, row]));
    const artists = new Map();
    const related = new Map();
    function add(map, key, score) {
        if (key) map.set(key, (map.get(key) || 0) + score);
    }
    for (const id of favoriteIds) {
        const track = byId.get(id);
        if (track) add(artists, normalizeArtist(track.artist), 4);
    }
    for (const row of history) {
        const track = byId.get(row.trackId);
        if (!track) continue;
        const age = Math.max(0, now - new Date(row.lastPlayed).getTime());
        const recency = Number.isFinite(age) ? 1 / (1 + age / (14 * 86400000)) : 0;
        add(artists, normalizeArtist(track.artist), Math.min(5, Math.max(1, row.plays || 1)) * recency);
    }
    for (const playlist of playlists) {
        const ids = [...new Set(playlist)];
        const affinity = ids.reduce((score, id) => score + (favoriteIds.has(id) || played.has(id) ? 1 : 0), 0);
        if (affinity) for (const id of ids) add(related, id, Math.min(affinity, 5));
    }
    if (!artists.size && !related.size) return [];
    return tracks.map(track => {
        const artistScore = artists.get(normalizeArtist(track.artist)) || 0;
        const playlistScore = related.get(track.id) || 0;
        const seen = played.has(track.id);
        const favorite = favoriteIds.has(track.id);
        const score = Math.min(artistScore, 15) + playlistScore * 2 - (seen ? 4 : 0) - (favorite ? 8 : 0);
        const reason = playlistScore ? 'En tus listas' : artistScore ? 'Artista de tus favoritos o escuchas' : '';
        return { id: track.id, score, reason, favorite };
    }).filter(item => item.reason && !item.favorite && !played.has(item.id))
        .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
        .slice(0, Math.max(0, limit)).map(({ id, reason }) => ({ id, reason }));
}

function youtubeArtistQueries(tracks, history, favorites, youtubeHistory, limit = 6, now = Date.now()) {
    const byId = new Map(tracks.map(track => [track.id, track]));
    const artists = new Map();
    function add(artist, score) {
        const key = normalizeArtist(artist);
        if (!key || key === 'unknown artist' || key === 'various artists' || key === 'varios artistas') return;
        const entry = artists.get(key) || { artist: String(artist).trim().slice(0, 100), score: 0 };
        entry.score += score;
        artists.set(key, entry);
    }
    function weight(row) {
        const age = Math.max(0, now - new Date(row.lastPlayed).getTime());
        return Number.isFinite(age) ? Math.min(5, Math.max(1, row.plays || 1)) / (1 + age / (14 * 86400000)) : 0;
    }
    for (const id of new Set(favorites)) add(byId.get(id)?.artist, 4);
    for (const row of history) add(byId.get(row.trackId)?.artist, weight(row));
    for (const row of youtubeHistory) add(row.artist, weight(row));
    return [...artists.values()].sort((a, b) => b.score - a.score || a.artist.localeCompare(b.artist, 'es'))
        .slice(0, Math.max(0, limit)).map(entry => entry.artist);
}

module.exports = { recommendMusic, youtubeArtistQueries };