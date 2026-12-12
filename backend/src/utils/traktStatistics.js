const historyLimit = 250;

function count(value) {
    return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function monthKey(date, formatter) {
    const parts = formatter.formatToParts(date);
    return parts.find(part => part.type === 'year').value + '-' + parts.find(part => part.type === 'month').value;
}

async function monthlyHistory(call, formatter, now) {
    const [year, month] = monthKey(now, formatter).split('-').map(Number);
    const months = new Map(Array.from({ length: 12 }, (_, index) => {
        const key = new Date(Date.UTC(year, month - 12 + index, 1)).toISOString().slice(0, 7);
        return [key, { month: key, movies: 0, episodes: 0 }];
    }));
    // Include the previous UTC day so the first local month works in every time zone.
    const start = new Date(Date.UTC(year, month - 12, 0));
    const query = new URLSearchParams({ start_at: start.toISOString(), end_at: now.toISOString(), limit: String(historyLimit) });
    const counted = new Set();
    for (let page = 1; ; page++) {
        query.set('page', String(page));
        const response = await call('/sync/history?' + query);
        const rows = await response.json();
        if (!Array.isArray(rows)) throw new Error('Historial de Trakt no válido.');
        for (const row of rows) {
            if (!['movie', 'episode'].includes(row?.type) || !Number.isSafeInteger(row.id) || counted.has(row.id)) continue;
            if (typeof row.watched_at !== 'string') continue;
            const timestamp = Date.parse(row.watched_at);
            if (!Number.isFinite(timestamp) || timestamp > now.getTime()) continue;
            const summary = months.get(monthKey(new Date(timestamp), formatter));
            if (!summary) continue;
            counted.add(row.id);
            if (row.type === 'movie') summary.movies++;
            else summary.episodes++;
        }
        const pages = Number(response.headers.get('x-pagination-page-count'));
        if (!rows.length || (Number.isSafeInteger(pages) && pages > 0 ? page >= pages : rows.length < historyLimit)) break;
    }
    return [...months.values()];
}

async function statistics(call, formatter, now = new Date()) {
    const [totals, months] = await Promise.all([
        call('/users/me/stats').then(response => response.json()),
        monthlyHistory(call, formatter, now)
    ]);
    if (!totals?.movies || !totals?.episodes || !totals?.ratings) throw new Error('Estadísticas de Trakt no válidas.');
    return {
        minutes: { movies: count(totals.movies.minutes), episodes: count(totals.episodes.minutes) },
        months,
        ratings: Array.from({ length: 10 }, (_, index) => ({
            score: index + 1, count: count(totals.ratings.distribution?.[index + 1])
        }))
    };
}

module.exports = { statistics };
