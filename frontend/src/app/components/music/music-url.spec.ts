import { buildMusicQuery, musicQueryKey, musicStateKey, parseMusicParams } from './music-url';

describe('music url state', () => {
  it('parses default state and keeps album queries', () => {
    const empty = parseMusicParams({ get: () => null });
    expect(empty.view).toBe('albums');
    expect(empty.album).toBe('');
    expect(empty.folder).toEqual([]);

    const params = new Map<string, string>([['album', 'album-1'], ['track', 'track-1']]);
    const state = parseMusicParams({ get: name => params.get(name) ?? null });
    expect(state.view).toBe('albums');
    expect(state.album).toBe('album-1');
    expect(state.track).toBe('track-1');
  });

  it('opens YouTube Music when a related query arrives without a view', () => {
    const parms = new Map<string, string>([['youtubeQuery', '  Fito Páez  '], ['exclude', 'abc123def45']]);
    const state = parseMusicParams({ get: name => parms.get(name) ?? null });
    expect(state.view).toBe('youtube');
    expect(state.youtubeQuery).toBe('Fito Páez');
    expect(state.exclude).toBe('abc123def45');
    expect(parseMusicParams({ get: () => null }).view).toBe('albums');
  });

  it('builds and parses folder, artist, history, collection and search state', () => {
    const state = parseMusicParams({
      get: name => ({
        view: 'folders', folder: 'Anime/OST 2024', q: 'opening', filterArtist: 'Lena Vela'
      } as Record<string, string>)[name] ?? null
    });
    expect(state.folder).toEqual(['Anime', 'OST 2024']);
    expect(state.q).toBe('opening');
    expect(state.filterArtist).toBe('Lena Vela');

    const artist = parseMusicParams({ get: name => ({ view: 'artists', artist: 'Lena Vela' } as Record<string, string>)[name] ?? null });
    expect(artist.view).toBe('artists');
    expect(artist.artist).toBe('Lena Vela');

    const history = parseMusicParams({ get: name => ({ view: 'history' } as Record<string, string>)[name] ?? null });
    expect(history.view).toBe('history');

    const list = parseMusicParams({ get: name => ({ view: 'collection', list: 'list-1' } as Record<string, string>)[name] ?? null });
    expect(list.list).toBe('list-1');

    const query = buildMusicQuery({
      view: 'folders', album: '', artist: '', folder: ['Anime', 'OST 2024'], list: '',
      q: 'opening', filterArtist: 'Lena Vela', track: '', youtubeQuery: '', exclude: ''
    });
    expect(query).toEqual({ view: 'folders', folder: 'Anime/OST 2024', q: 'opening', filterArtist: 'Lena Vela' });
  });

  it('ignores empty or invalid values and has stable keys', () => {
    const invalid = parseMusicParams({ get: name => ({ view: 'unknown', album: 'x', artist: 'y' } as Record<string, string>)[name] ?? null });
    expect(invalid.view).toBe('albums');
    expect(invalid.album).toBe('x');

    const state = parseMusicParams({ get: name => ({ view: 'youtube', youtubeQuery: 'a', exclude: 'v' } as Record<string, string>)[name] ?? null });
    expect(state.youtubeQuery).toBe('');
    const query = buildMusicQuery(state);
    expect(query['view']).toBe('youtube');
    expect(query['youtubeQuery']).toBeUndefined();
    expect(musicQueryKey(query)).toBe(musicStateKey(parseMusicParams({ get: name => query[name] ?? null })));
  });
});
