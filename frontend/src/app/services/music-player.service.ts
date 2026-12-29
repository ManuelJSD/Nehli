import { Injectable, inject } from '@angular/core';
import { BehaviorSubject } from 'rxjs';
import { LoginService } from './login.service';
import { MusicService, MusicTrack } from './music.service';

export interface YoutubeQueueTrack {
  source: 'youtube';
  id: string;
  title: string;
  artist: string;
  duration: number | null;
}

export type MusicQueueTrack = MusicTrack | YoutubeQueueTrack;

export function isYoutubeTrack(track: MusicQueueTrack | undefined): track is YoutubeQueueTrack {
  return !!track && 'source' in track && track.source === 'youtube';
}

export interface MusicQueue {
  tracks: MusicQueueTrack[];
  index: number;
  playbackId: number;
  resumeAt?: number;
}

type SavedPlayback = { tracks: MusicQueueTrack[]; index: number; position: number };
export type RadioSource = 'library' | 'balanced' | 'youtube';
type RadioPreferences = { source: RadioSource; votes: Record<string, number> };
type MusicVolume = { volume: number; muted: boolean };

@Injectable({ providedIn: 'root' })
export class MusicPlayerService {
  private readonly login = inject(LoginService);
  private readonly music = inject(MusicService);
  private readonly current = new BehaviorSubject<MusicQueue | null>(null);
  private playbackId = 0;
  private position = 0;
  private lastSavedAt = 0;
  private savedPosition = 0;
  private activeKey?: string;
  private ended = false;
  private votesAccount?: number;
  shuffle = false;
  repeat: 'off' | 'all' | 'one' = 'off';

  constructor() { this.syncRadioVotes(); }

  toggleShuffle(): void { this.shuffle = !this.shuffle; }
  cycleRepeat(): void { this.repeat = this.repeat === 'off' ? 'all' : this.repeat === 'all' ? 'one' : 'off'; }
  readonly current$ = this.current.asObservable();
  get queue(): MusicQueue | null { return this.current.value; }

  private get storageKey(): string | undefined {
    const account = this.login.accountId;
    return account === undefined ? undefined : 'nehli.music.playback.v1.' + account;
  }

  readVolume(): MusicVolume {
    const key = this.storageKey;
    if (key) {
      try {
        const saved = JSON.parse(localStorage.getItem(key + '.volume') || 'null') as MusicVolume | null;
        if (saved && Number.isFinite(saved.volume) && saved.volume >= 0 && saved.volume <= 1 &&
            typeof saved.muted === 'boolean') return saved;
      } catch { /* Use the default when storage is unavailable or invalid. */ }
    }
    return { volume: 1, muted: false };
  }

  saveVolume(volume: number, muted: boolean): void {
    const key = this.storageKey;
    if (!key || !Number.isFinite(volume) || volume < 0 || volume > 1) return;
    try { localStorage.setItem(key + '.volume', JSON.stringify({ volume, muted })); }
    catch { /* Playback can run without storage. */ }
  }

  savedPlayback(): SavedPlayback | undefined {
    const key = this.storageKey;
    if (!key) return undefined;
    try {
      const saved = JSON.parse(localStorage.getItem(key) || 'null') as SavedPlayback | null;
      if (!saved || !Array.isArray(saved.tracks) || !Number.isSafeInteger(saved.index) || saved.index < 0 ||
          saved.index >= saved.tracks.length || !Number.isFinite(saved.position) || saved.position < 0 ||
          !saved.tracks.every(track => track && typeof track.id === 'string' && track.id.length > 0 &&
            typeof track.title === 'string' && typeof track.artist === 'string' &&
            (isYoutubeTrack(track) ? /^[\w-]{11}$/.test(track.id) : typeof track.mime === 'string'))) return undefined;
      return saved;
    } catch { return undefined; }
  }

  restore(saved: SavedPlayback): void {
    const key = this.storageKey;
    if (!key || this.current.value) return;
    this.activeKey = key;
    this.position = this.savedPosition = saved.position;
    this.lastSavedAt = Date.now();
    this.current.next({ tracks: saved.tracks, index: saved.index, playbackId: ++this.playbackId, resumeAt: saved.position });
  }

  checkpoint(playbackId: number, position: number, flush = false): void {
    if (this.current.value?.playbackId !== playbackId || this.ended || !Number.isFinite(position) || position < 0) return;
    this.position = position;
    if (this.position !== this.savedPosition && (flush || Date.now() - this.lastSavedAt >= 3000)) this.persist();
  }

  detach(): void {
    this.activeKey = undefined;
    this.ended = false;
    this.current.next(null);
  }

  play(album: { id?: string; title?: string; artist?: string; hasArtwork?: boolean; tracks: MusicQueueTrack[] }, index = 0): void {
    this.start(album.tracks, index);
  }

  /** Jump directly to a track in the current queue, keeping the rest of the queue. */
  jumpTo(index: number): void {
    const queue = this.current.value;
    if (!queue || !Number.isInteger(index) || index < 0 || index >= queue.tracks.length || index === queue.index) return;
    this.start(queue.tracks, index);
  }

  /** Remove everything after the current track. */
  clearUpcoming(): void {
    const queue = this.current.value;
    if (!queue || queue.index >= queue.tracks.length - 1) return;
    this.publish({ ...queue, tracks: queue.tracks.slice(0, queue.index + 1) });
  }

  private get radioKey(): string | undefined {
    const id = this.login.accountId;
    return id === undefined ? undefined : 'nehli.radio.' + id;
  }

  private radioCache?: { key: string | undefined; value: RadioPreferences };

  /** Loads the account's votes stored on the server and merges them into the local cache. */
  private syncRadioVotes(): void {
    const account = this.login.accountId;
    if (account === undefined || this.votesAccount === account) return;
    this.votesAccount = account;
    this.music.radioVotes().subscribe({
      next: ({ votes }) => {
        if (!votes || typeof votes !== 'object') return;
        const current = this.radioPreferences();
        const merged = { ...current.votes };
        for (const [key, score] of Object.entries(votes)) {
          if (typeof key === 'string' && Number.isFinite(score) && Math.abs(score) <= 50) merged[key] = score;
        }
        this.saveRadioPreferences({ ...current, votes: merged });
      },
      error: () => { /* Local votes remain usable offline. */ }
    });
  }

  private radioPreferences(): RadioPreferences {
    this.syncRadioVotes();
    const key = this.radioKey;
    if (this.radioCache && this.radioCache.key === key) return this.radioCache.value;
    let value: RadioPreferences = { source: 'library', votes: {} };
    try {
      const saved = key && JSON.parse(localStorage.getItem(key) || 'null');
      if (saved && ['library', 'balanced', 'youtube'].includes(saved.source) &&
          saved.votes && typeof saved.votes === 'object') value = saved;
    } catch {}
    this.radioCache = { key, value };
    return value;
  }

  private saveRadioPreferences(value: RadioPreferences): void {
    const key = this.radioKey;
    this.radioCache = { key, value };
    if (key) {
      try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
    }
  }

  get radioSource(): RadioSource { return this.radioPreferences().source; }
  set radioSource(source: RadioSource) {
    this.saveRadioPreferences({ ...this.radioPreferences(), source });
  }

  private radioVoteKey(track: MusicQueueTrack): string {
    return (isYoutubeTrack(track) ? 'youtube:' : 'local:') + track.id;
  }

  private radioArtistKey(track: MusicQueueTrack): string {
    return 'artist:' + track.artist.trim().toLowerCase();
  }

  radioVote(track: MusicQueueTrack): number {
    return this.radioPreferences().votes[this.radioVoteKey(track)] ?? 0;
  }

  voteOnRadio(track: MusicQueueTrack, vote: -1 | 1): void {
    const { source, votes } = this.radioPreferences();
    const key = this.radioVoteKey(track);
    const previous = votes[key] ?? 0;
    const next = vote === previous ? 0 : vote;
    const artist = this.radioArtistKey(track);
    const artistScore = Math.max(-50, Math.min(50, (votes[artist] ?? 0) + next - previous));
    delete votes[key];
    delete votes[artist];
    votes[key] = next;
    votes[artist] = artistScore;
    this.saveRadioPreferences({ source, votes: Object.fromEntries(Object.entries(votes).slice(-600)) });
    this.music.saveRadioVote(key, next).subscribe({ error: () => {} });
    this.music.saveRadioVote(artist, artistScore).subscribe({ error: () => {} });
  }

  rankRadio<T extends MusicQueueTrack>(tracks: T[]): T[] {
    const { votes } = this.radioPreferences();
    return tracks.filter(track => votes[this.radioVoteKey(track)] !== -1).map(track => ({
      track, score: (votes[this.radioVoteKey(track)] ?? 0) * 4 +
        Math.max(-3, Math.min(3, votes[this.radioArtistKey(track)] ?? 0)) + Math.random()
    })).sort((a, b) => b.score - a.score).map(item => item.track);
  }

  playRadio(tracks: MusicQueueTrack[]): void {
    if (tracks.length) this.start(tracks, 0);
  }

  playYoutube(track: YoutubeQueueTrack): void {
    if (!/^[\w-]{11}$/.test(track.id)) return;
    const queue = this.current.value;
    if (!queue) this.start([track], 0);
    else if (!isYoutubeTrack(queue.tracks[queue.index]) || queue.tracks[queue.index].id !== track.id || this.ended) {
      const tracks = [...queue.tracks];
      const index = queue.index + 1;
      const upcoming = tracks.findIndex((item, position) => position >= index && isYoutubeTrack(item) && item.id === track.id);
      if (upcoming !== -1) tracks.splice(upcoming, 1);
      tracks.splice(index, 0, track);
      this.start(tracks, index);
    }
  }

  add(track: MusicQueueTrack): void {
    if (isYoutubeTrack(track) && !/^[\w-]{11}$/.test(track.id)) return;
    const queue = this.current.value;
    if (!queue) {
      this.start([track], 0);
      return;
    }
    const tracks = [...queue.tracks, track];
    if (this.ended) this.start(tracks, queue.index + 1);
    else this.publish({ ...queue, tracks });
  }

  remove(index: number): void {
    const queue = this.current.value;
    if (!queue || index <= queue.index || !queue.tracks[index]) return;
    this.publish({ ...queue, tracks: queue.tracks.filter((_, position) => position !== index) });
  }

  move(index: number, direction: -1 | 1): void {
    const queue = this.current.value;
    const destination = index + direction;
    if (!queue || index <= queue.index || destination <= queue.index ||
        destination >= queue.tracks.length || !queue.tracks[index]) return;
    const tracks = [...queue.tracks];
    [tracks[index], tracks[destination]] = [tracks[destination], tracks[index]];
    this.publish({ ...queue, tracks });
  }

  retryCurrent(): void {
    const queue = this.current.value;
    if (queue) this.start(queue.tracks, queue.index);
  }

  stopAfterFailure(): void {
    this.ended = true;
  }

  advanceAfterFailure(paused = false): void {
    const queue = this.current.value;
    if (!queue) return;
    if (queue.tracks[queue.index + 1]) this.start(queue.tracks, queue.index + 1, paused);
    else this.ended = true;
  }

  dismissYoutube(): void {
    const queue = this.current.value;
    if (queue?.tracks[queue.index + 1]) this.start(queue.tracks, queue.index + 1);
    else this.close();
  }

  skip(direction: -1 | 1): void {
    const queue = this.current.value;
    if (!queue) return;
    const next = queue.index + direction;
    if (direction === 1 && this.shuffle && queue.tracks[next]) {
      const tracks = [...queue.tracks];
      const random = next + Math.floor(Math.random() * (tracks.length - next));
      const [track] = tracks.splice(random, 1);
      tracks.splice(next, 0, track);
      this.start(tracks, next);
    } else if (queue.tracks[next]) {
      this.start(queue.tracks, next);
    } else if (direction === 1 && this.repeat === 'all') {
      this.start(queue.tracks, 0);
    }
  }

  finish(): void {
    const queue = this.current.value;
    if (!queue) return;
    if (this.repeat === 'one') this.start(queue.tracks, queue.index);
    else if (queue.tracks[queue.index + 1] || this.repeat === 'all') this.skip(1);
    else {
      this.ended = true;
      this.position = 0;
      this.persist();
    }
  }

  close(): void {
    if (this.activeKey) {
      try { localStorage.removeItem(this.activeKey); } catch { /* Playback can run without storage. */ }
    }
    this.detach();
  }

  private start(tracks: MusicQueueTrack[], index: number, paused = false): void {
    if (!tracks[index]) return;
    this.activeKey = this.storageKey;
    this.ended = false;
    this.position = 0;
    this.publish({ tracks, index, playbackId: ++this.playbackId, resumeAt: paused ? 0 : undefined });
  }

  private publish(queue: MusicQueue): void {
    this.current.next(queue);
    this.persist();
  }

  private persist(): void {
    const queue = this.current.value;
    if (!queue || !this.activeKey) return;
    this.savedPosition = this.position;
    this.lastSavedAt = Date.now();
    try {
      localStorage.setItem(this.activeKey, JSON.stringify({
        tracks: queue.tracks, index: queue.index, position: this.position
      } satisfies SavedPlayback));
    } catch { /* Playback can run without storage. */ }
  }
}
