import { Injectable } from '@angular/core';
import { catchError, from, map, mergeMap, of, Subject, toArray } from 'rxjs';
import { HttpClient } from '@angular/common/http';
import { environments } from 'src/environments/environments';

export interface MusicTrack {
  album?: string;
  albumId?: string;
  artworkId?: string;
  artworkVersion?: string;
  filename?: string;
  folders?: string[];
  id: string;
  title: string;
  artist: string;
  disc: number;
  number: number | null;
  duration: number | null;
  mime: string;
  year?: number;
}

export interface MusicAlbum {
  id: string;
  title: string;
  artist: string;
  hasArtwork: boolean;
  hasLocalArtwork?: boolean;
  artworkVersion?: string;
  trackCount?: number;
  tracks: MusicTrack[];
}

export interface MusicPlaylist {
  id: string;
  name: string;
  tracks: string[];
}

export interface MusicArtworkCandidate {
  id: string;
  kind: 'release' | 'release-group';
  title: string;
  artist: string;
}

export interface MusicArtworkProgress {
  active: boolean;
  total: number;
  done: number;
  failed: number;
}

export interface MusicCatalog {
  albums: MusicAlbum[];
  scanning: boolean;
  artworkPending?: boolean;
  artworkProgress?: MusicArtworkProgress;
}

export interface MusicCatalogTracks {
  tracks: MusicTrack[];
  total: number;
  offset: number;
  limit: number;
  hasMore: boolean;
  artworkProgress?: MusicArtworkProgress;
}

export interface MusicListeningEntry {
  id: string;
  plays: number;
  lastPlayed: string;
}

export interface MusicYoutubeListeningEntry extends MusicListeningEntry {
  artist: string;
}

export interface MusicHistory {
  local: MusicListeningEntry[];
  youtube: MusicYoutubeListeningEntry[];
}

export interface YoutubeMetadata {
  id: string;
  title?: string;
  artist: string;
  duration: number | null;
}

export interface MusicRecommendations {
  tracks: { id: string; reason: string }[];
  youtubeQueries: string[];
  heardYoutubeIds: string[];
}

export interface MusicLyricsLine {
  time: number | null;
  text: string;
}

export interface MusicLyrics {
  source: 'local' | 'lrclib';
  synced: boolean;
  lines: MusicLyricsLine[];
}

export type MusicRadioVotes = Record<string, number>;

export interface MusicImportJob {
  id: string;
  url?: string;
  state: 'queued' | 'running' | 'finished' | 'cancelled';
  imported: number;
  skipped: number;
  failures: { id?: string; message: string }[];
  progress?: { percent?: number; phase?: string };
  message?: string;
}

@Injectable({ providedIn: 'root' })
export class MusicService {
  private readonly url = environments.baseURL + '/api/musica';
  private readonly musicImportUrl = environments.baseURL + '/api/music-import';
  private readonly playlistsChanged = new Subject<void>();
  private readonly libraryChanged = new Subject<void>();
  readonly playlistsChanged$ = this.playlistsChanged.asObservable();
  readonly libraryChanged$ = this.libraryChanged.asObservable();

  constructor(private http: HttpClient) {}

  notifyPlaylistsChanged(): void { this.playlistsChanged.next(); }
  notifyLibraryChanged(): void { this.libraryChanged.next(); }

  importFolders() {
    return this.http.get<{ folders: string[] }>(this.musicImportUrl + '/folders');
  }

  importYoutubeTrack(id: string, folder: string, newFolder = '') {
    return this.http.post<{ id: string }>(this.musicImportUrl + '/youtube/jobs', {
      url: 'https://music.youtube.com/watch?v=' + encodeURIComponent(id), folder, newFolder
    });
  }

  importJobs() {
    return this.http.get<MusicImportJob[]>(this.musicImportUrl + '/youtube/jobs');
  }

  youtubeMusic(params: Record<string, string>) {
    return this.http.get<{ id: string; title: string; artist: string; duration?: number | null }[]>(this.url + '/youtube-music', { params });
  }

  hydrateYoutubeTracks(tracks: { id: string; artist?: string; duration?: number | null }[]) {
    const ids = [...new Set(tracks.filter(track => !track.artist || !track.duration).map(track => track.id))];
    return this.youtubeMetadata(ids);
  }

  /** Groups metadata lookups into batches of up to 50 ids to avoid one request per row. */
  youtubeMetadata(ids: string[]) {
    const valid = [...new Set(ids.filter(id => /^[\w-]{11}$/.test(id)))];
    if (!valid.length) return of<YoutubeMetadata[]>([]);
    const chunks: string[][] = [];
    for (let index = 0; index < valid.length; index += 50) chunks.push(valid.slice(index, index + 50));
    return from(chunks).pipe(
      mergeMap(chunk => this.http.get<{ tracks: YoutubeMetadata[] }>(this.url + '/youtube-metadata', {
        params: { ids: chunk.join(',') }
      }).pipe(
        map(response => response.tracks || []),
        catchError(() => of([]))
      ), 2),
      toArray(),
      map(groups => groups.flat())
    );
  }

  recommendations(exclude: string[] = []) {
    const valid = [...new Set(exclude)].slice(0, 100);
    const params: Record<string, string> = valid.length ? { exclude: valid.join(',') } : {};
    return this.http.get<MusicRecommendations>(this.url + '/recommendations', { params });
  }

  radioVotes() { return this.http.get<{ votes: MusicRadioVotes }>(this.url + '/radio-votes'); }
  saveRadioVote(key: string, score: number) {
    return this.http.put<void>(this.url + '/radio-votes', { key, score });
  }

  lyrics(id: string, meta: { title?: string; artist?: string } = {}) {
    const params: Record<string, string> = {};
    if (meta.title) params['title'] = meta.title;
    if (meta.artist) params['artist'] = meta.artist;
    return this.http.get<MusicLyrics>(this.url + '/lyrics/' + encodeURIComponent(id), { params });
  }

  history() { return this.http.get<MusicHistory>(this.url + '/history'); }
  recordYoutubeListen(id: string, artist: string) {
    return this.http.post<void>(this.url + '/youtube-history/' + encodeURIComponent(id), { artist });
  }
  recordListen(id: string) { return this.http.post<void>(this.url + '/history/' + encodeURIComponent(id), {}); }
  collection() { return this.http.get<{ favorites: string[]; playlists: MusicPlaylist[] }>(this.url + '/collection'); }
  favorite(id: string, favorite: boolean) { return this.http.put<void>(this.url + '/favorites/' + encodeURIComponent(id), { favorite }); }
  savePlaylist(id: string, name: string, tracks: string[]) {
    return this.http.put<MusicPlaylist>(this.url + '/playlists/' + encodeURIComponent(id), { name, tracks });
  }
  deletePlaylist(id: string) { return this.http.delete<void>(this.url + '/playlists/' + encodeURIComponent(id)); }

  access() { return this.http.get<{ allowed: boolean }>(this.url + '/access'); }

  catalog(options: { summary?: boolean } = {}) {
    const params: Record<string, string> = options.summary ? { summary: '1' } : {};
    return this.http.get<MusicCatalog>(this.url + '/catalog', { params, withCredentials: true });
  }

  catalogTracks(offset = 0, limit = 300) {
    return this.http.get<MusicCatalogTracks>(this.url + '/catalog/tracks', {
      params: { offset: String(Math.max(0, Math.floor(offset))), limit: String(Math.min(500, Math.max(1, Math.floor(limit)))) },
      withCredentials: true
    });
  }

  artwork(id: string, version?: string) {
    return this.url + '/artwork/' + encodeURIComponent(id) + (version ? '?v=' + encodeURIComponent(version) : '');
  }
  searchArtwork(id: string, artist: string, title: string, track: boolean) {
    return this.http.get<MusicArtworkCandidate[]>(this.artwork(id) + '/search', { params: { artist, title, track: track ? '1' : '0' } });
  }
  selectArtwork(id: string, choice: MusicArtworkCandidate) {
    return this.http.put<{ hasArtwork: boolean; artworkVersion: string }>(this.artwork(id), { id: choice.id, kind: choice.kind });
  }
  artworkCandidate(choice: MusicArtworkCandidate): string {
    return this.url + '/artwork/candidate/' + encodeURIComponent(choice.kind) + '/' + encodeURIComponent(choice.id);
  }
  download(id: string) { return this.url + '/download/' + encodeURIComponent(id); }

  stream(id: string, convert: boolean) {
    return this.url + '/track/' + encodeURIComponent(id) + (convert ? '?convert=1' : '');
  }

  youtubeAudio(id: string) {
    return this.url + '/youtube-audio/' + encodeURIComponent(id);
  }
}
