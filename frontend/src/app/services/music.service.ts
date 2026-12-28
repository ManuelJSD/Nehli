import { Injectable } from '@angular/core';
import { catchError, from, of, mergeMap, Subject } from 'rxjs';
import { HttpClient } from '@angular/common/http';
import { environments } from 'src/environments/environments';

export interface MusicTrack {
  artworkId?: string;
  filename?: string;
  folders?: string[];
  id: string;
  title: string;
  artist: string;
  disc: number;
  number: number | null;
  duration: number | null;
  mime: string;
}

export interface MusicAlbum {
  id: string;
  title: string;
  artist: string;
  hasArtwork: boolean;
  hasLocalArtwork?: boolean;
  artworkVersion?: string;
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

@Injectable({ providedIn: 'root' })
export class MusicService {
  private readonly url = environments.baseURL + '/api/musica';
  private readonly playlistsChanged = new Subject<void>();
  readonly playlistsChanged$ = this.playlistsChanged.asObservable();

  constructor(private http: HttpClient) {}

  notifyPlaylistsChanged(): void { this.playlistsChanged.next(); }

  youtubeMusic(params: Record<string, string>) {
    return this.http.get<{ id: string; title: string; artist: string; duration?: number | null }[]>(this.url + '/youtube-music', { params });
  }

  hydrateYoutubeTracks(tracks: { id: string; artist?: string; duration?: number | null }[]) {
    const ids = [...new Set(tracks.filter(track => !track.artist || !track.duration).map(track => track.id))];
    return from(ids).pipe(mergeMap(id => this.http.get<{ id: string; artist: string; duration: number | null }>(
      this.url + '/youtube-metadata/' + encodeURIComponent(id)
    ).pipe(catchError(() => of({ id, artist: '', duration: null }))), 3));
  }

  recommendations() {
    return this.http.get<{ tracks: { id: string; reason: string }[]; youtubeQueries: string[]; heardYoutubeIds: string[] }>(this.url + '/recommendations');
  }
  history() { return this.http.get<MusicHistory>(this.url + '/history'); }
  recordYoutubeListen(id: string, artist: string) {
    return this.http.post<void>(this.url + '/youtube-history/' + encodeURIComponent(id), { artist });
  }
  recordListen(id: string) { return this.http.post<void>(this.url + '/history/' + encodeURIComponent(id), {}); }
  collection() { return this.http.get<{ favorites: string[]; playlists: MusicPlaylist[] }>(this.url + '/collection'); }
  favorite(id: string, favorite: boolean) { return this.http.put<void>(this.url + '/favorites/' + id, { favorite }); }
  savePlaylist(id: string, name: string, tracks: string[]) {
    return this.http.put<MusicPlaylist>(this.url + '/playlists/' + id, { name, tracks });
  }
  deletePlaylist(id: string) { return this.http.delete<void>(this.url + '/playlists/' + encodeURIComponent(id)); }

  access() { return this.http.get<{ allowed: boolean }>(this.url + '/access'); }

  catalog() {
    return this.http.get<{ albums: MusicAlbum[]; scanning: boolean; artworkPending?: boolean }>(this.url + '/catalog', { withCredentials: true });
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
