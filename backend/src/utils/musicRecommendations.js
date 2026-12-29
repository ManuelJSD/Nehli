const DAY = 86400000;

const normalizeArtist = value => {
    const artist = String(value || '').normalize('NFKC').replace(/\s+/g, ' ').trim().toLocaleLowerCase('es');
    return artist === 'artista desconocido' ? '' : artist;
};

function parseRadioVotes(rows = []) {
    const tracks = {};
    const artists = {};
    for (const row of rows || []) {
        if (!row || typeof row.key !== 'string' || !Number.isFinite(Number(row.score))) continue;
        const score = Number(row.score);
        if (!score) continue;
        if (row.key.startsWith('artist:')) {
            const artist = normalizeArtist(row.key.slice(7));
            if (artist) artists[artist] = score;
        } else if (row.key.startsWith('local:')) {
            tracks[row.key.slice(6)] = score;
        } else if (row.key.startsWith('youtube:')) {
            tracks[row.key.slice(8)] = score;
        }
    }
    return { tracks, artists };
}

function albumKey(track) {
    if (!track) return '';
    if (track.albumId) return String(track.albumId);
    const album = typeof track.album === 'string' ? track.album.trim() : '';
    const artist = normalizeArtist(track.artist);
    return album ? artist + '|' + album.toLocaleLowerCase('es') : '';
}

function decadeOf(track) {
    const year = Number(track?.year);
    return Number.isFinite(year) && year >= 1800 && year <= 2200 ? Math.floor(year / 10) * 10 : undefined;
}

function recency(row, now, windowDays = 14) {
    const age = Math.max(0, now - new Date(row?.lastPlayed).getTime());
    return Number.isFinite(age) ? 1 / (1 + age / (windowDays * DAY)) : 0;
}

function recommendMusic(tracks, history, favorites, playlists, limit = 24, now = Date.now(), radio = {}, excluded = []) {
    const byId = new Map(tracks.map(track => [track.id, track]));
    const favoriteIds = new Set(favorites);
    const played = new Map(history.map(row => [row.trackId, row]));
    const excludedIds = new Set(Array.isArray(excluded) ? excluded : []);
    const radioTracks = radio?.tracks || {};
    const radioArtists = new Map();
    for (const [artist, score] of Object.entries(radio?.artists || {})) {
        const key = normalizeArtist(artist);
        if (key && Number.isFinite(Number(score))) radioArtists.set(key, Number(score));
    }
    const artists = new Map();
    const related = new Map();
    const albums = new Map();
    const decades = new Map();
    const radioTrackScores = new Map();
    let hasSignal = false;

    function add(map, key, score) {
        if (!key || !Number.isFinite(score) || score === 0) return;
        map.set(key, (map.get(key) || 0) + score);
    }
    function seed(track, weight, albumWeight = weight, decadeWeight = weight) {
        if (!track) return;
        add(artists, normalizeArtist(track.artist), weight);
        add(albums, albumKey(track), albumWeight);
        const decade = decadeOf(track);
        if (decade !== undefined) add(decades, decade, decadeWeight);
    }

    for (const id of favoriteIds) {
        const track = byId.get(id);
        if (!track) continue;
        hasSignal = true;
        seed(track, 4, 4, 1.5);
    }
    for (const row of history) {
        const track = byId.get(row.trackId);
        if (!track) continue;
        const weight = Math.min(5, Math.max(1, row.plays || 1)) * recency(row, now);
        if (!weight) continue;
        hasSignal = true;
        seed(track, weight, weight, weight * 0.7);
    }
    for (const [artist, score] of radioArtists) {
        if (score > 0) {
            hasSignal = true;
            add(artists, artist, Math.min(5, score * 1.2));
        }
    }
    for (const [id, rawVote] of Object.entries(radioTracks)) {
        const vote = Number(rawVote);
        if (!Number.isFinite(vote) || !vote) continue;
        if (vote < 0) {
            excludedIds.add(id);
            continue;
        }
        const track = byId.get(id);
        radioTrackScores.set(id, vote * 4);
        hasSignal = true;
        if (track) {
            add(artists, normalizeArtist(track.artist), Math.min(4, vote * 2));
            add(albums, albumKey(track), vote * 1.5);
            const decade = decadeOf(track);
            if (decade !== undefined) add(decades, decade, vote);
        }
    }
    for (const playlist of playlists) {
        const ids = [...new Set(playlist)];
        let affinity = 0;
        for (const id of ids) {
            if (favoriteIds.has(id)) affinity += 1;
            else if (played.has(id)) {
                const row = played.get(id);
                const decay = recency(row, now, 30);
                affinity += Math.min(1, decay) * Math.min(2, Math.max(1, row.plays || 1) * 0.5);
            }
        }
        if (affinity <= 0) continue;
        hasSignal = true;
        for (const id of ids) add(related, id, Math.min(affinity, 5));
    }
    if (!hasSignal) return [];

    const candidates = [];
    for (const track of tracks) {
        if (favoriteIds.has(track.id) || played.has(track.id) || excludedIds.has(track.id)) continue;
        const artistKey = normalizeArtist(track.artist);
        const artistScore = artists.get(artistKey) || 0;
        const playlistScore = related.get(track.id) || 0;
        const albumScore = albums.get(albumKey(track)) || 0;
        const decade = decadeOf(track);
        const decadeScore = decade === undefined ? 0 : (decades.get(decade) || 0);
        const radioScore = radioTrackScores.get(track.id) || 0;
        const radioArtist = radioArtists.get(artistKey) || 0;
        let reason = '';
        if (playlistScore > 0) reason = 'En tus listas';
        else if (albumScore > 0) reason = 'Mismo álbum';
        else if (decadeScore > 0) reason = 'Misma década';
        else if (radioScore > 0) reason = 'Según tus votos de radio';
        else if (artistScore > 0) reason = 'Artista de tus favoritos o escuchas';
        if (!reason) continue;
        const penalty = radioArtist < 0 ? Math.min(3, -radioArtist) * 2 : 0;
        if (radioArtist <= -3 && !radioScore && !playlistScore) continue;
        const score = Math.min(Math.max(0, artistScore), 15) + playlistScore * 2 +
            Math.min(Math.max(0, albumScore), 10) * 1.5 + Math.min(Math.max(0, decadeScore), 6) * 0.6 +
            radioScore - penalty;
        if (score <= 0) continue;
        candidates.push({ id: track.id, reason, score, artist: artistKey || track.id });
    }
    if (!candidates.length) return [];

    const buckets = new Map();
    for (const candidate of candidates) {
        const bucket = buckets.get(candidate.artist) || [];
        bucket.push(candidate);
        buckets.set(candidate.artist, bucket);
    }
    for (const bucket of buckets.values()) bucket.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    const ordered = [...buckets.values()].sort((a, b) => b[0].score - a[0].score || a[0].id.localeCompare(b[0].id));
    const max = Math.max(0, limit);
    const maxPerArtist = Math.max(2, Math.ceil(max / 3));
    const picked = [];
    const pickedIds = new Set();
    let progress = true;
    while (picked.length < max && progress) {
        progress = false;
        for (const bucket of ordered) {
            if (picked.length >= max) break;
            const next = bucket.find(item => !pickedIds.has(item.id) &&
                picked.filter(done => done.artist === item.artist).length < maxPerArtist);
            if (!next) continue;
            picked.push(next);
            pickedIds.add(next.id);
            progress = true;
        }
    }
    if (picked.length < max) {
        const rest = candidates.filter(item => !pickedIds.has(item.id)).sort((a, b) => b.score - a.score);
        for (const item of rest) {
            if (picked.length >= max) break;
            picked.push(item);
            pickedIds.add(item.id);
        }
    }
    return picked.map(({ id, reason }) => ({ id, reason }));
}

function youtubeArtistQueries(tracks, history, favorites, youtubeHistory, limit = 6, now = Date.now(), radio = {}) {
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
        return Math.min(5, Math.max(1, row.plays || 1)) * recency(row, now);
    }
    for (const id of new Set(favorites)) add(byId.get(id)?.artist, 4);
    for (const row of history) add(byId.get(row.trackId)?.artist, weight(row));
    for (const row of youtubeHistory) add(row.artist, weight(row));
    for (const [artist, score] of Object.entries(radio?.artists || {})) {
        const value = Number(score);
        if (!Number.isFinite(value) || !value) continue;
        add(artist, Math.min(5, value * 1.5));
    }
    return [...artists.values()].filter(entry => entry.score > 0)
        .sort((a, b) => b.score - a.score || a.artist.localeCompare(b.artist, 'es'))
        .slice(0, Math.max(0, limit)).map(entry => entry.artist);
}

module.exports = { recommendMusic, youtubeArtistQueries, parseRadioVotes, normalizeArtist };
