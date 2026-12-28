export type MusicView = 'albums' | 'artists' | 'history' | 'folders' | 'collection' | 'youtube' | 'foryou';

export const MUSIC_VIEWS: readonly MusicView[] = ['albums', 'artists', 'history', 'folders', 'collection', 'youtube', 'foryou'];

export interface MusicUrlState {
  view: MusicView;
  album: string;
  artist: string;
  folder: string[];
  list: string;
  q: string;
  filterArtist: string;
  track: string;
  youtubeQuery: string;
  exclude: string;
}

export interface QueryParamsLike {
  get(name: string): string | null;
}

function cleanYoutubeQuery(value: string | null): string {
  const query = (value || '').trim().slice(0, 100);
  return query.length >= 2 ? query : '';
}

export function parseMusicParams(params: QueryParamsLike): MusicUrlState {
  const requestedView = params.get('view');
  const view = MUSIC_VIEWS.includes(requestedView as MusicView) ? requestedView as MusicView : undefined;
  const youtubeQuery = cleanYoutubeQuery(params.get('youtubeQuery'));
  const resolvedView = view ?? (youtubeQuery ? 'youtube' : 'albums');
  return {
    view: resolvedView,
    album: resolvedView === 'albums' ? (params.get('album') || '') : '',
    artist: resolvedView === 'artists' ? (params.get('artist') || '') : '',
    folder: resolvedView === 'folders' ? (params.get('folder') || '').split('/').filter(Boolean) : [],
    list: resolvedView === 'collection' ? (params.get('list') || '') : '',
    q: params.get('q') || '',
    filterArtist: params.get('filterArtist') || '',
    track: resolvedView === 'albums' ? (params.get('track') || '') : '',
    youtubeQuery: resolvedView === 'youtube' ? youtubeQuery : '',
    exclude: resolvedView === 'youtube' ? (params.get('exclude') || '') : ''
  };
}

export function buildMusicQuery(state: MusicUrlState): Record<string, string> {
  const query: Record<string, string> = {};
  if (state.view !== 'albums') query['view'] = state.view;
  if (state.view === 'albums' && state.album) query['album'] = state.album;
  if (state.view === 'albums' && state.album && state.track) query['track'] = state.track;
  if (state.view === 'artists' && state.artist) query['artist'] = state.artist;
  if (state.view === 'folders' && state.folder.length) query['folder'] = state.folder.join('/');
  if (state.view === 'collection' && state.list) query['list'] = state.list;
  if (state.q.trim()) query['q'] = state.q;
  if (state.filterArtist) query['filterArtist'] = state.filterArtist;
  if (state.view === 'youtube') {
    if (state.youtubeQuery) query['youtubeQuery'] = state.youtubeQuery;
    if (state.exclude) query['exclude'] = state.exclude;
  }
  return query;
}

export function musicStateKey(state: MusicUrlState): string {
  return JSON.stringify([
    state.view, state.album, state.artist, state.folder, state.list,
    state.q, state.filterArtist, state.track, state.youtubeQuery, state.exclude
  ]);
}

export function musicQueryKey(query: Record<string, string>): string {
  return musicStateKey(parseMusicParams({ get: name => query[name] ?? null }));
}
