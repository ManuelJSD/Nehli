import { Injectable } from '@angular/core';
import { BehaviorSubject } from 'rxjs';
import { MusicAlbum, MusicTrack } from './music.service';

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
}

@Injectable({ providedIn: 'root' })
export class MusicPlayerService {
  private readonly current = new BehaviorSubject<MusicQueue | null>(null);
  private playbackId = 0;
  private ended = false;
  shuffle = false;
  repeat: 'off' | 'all' | 'one' = 'off';

  toggleShuffle(): void { this.shuffle = !this.shuffle; }
  cycleRepeat(): void { this.repeat = this.repeat === 'off' ? 'all' : this.repeat === 'all' ? 'one' : 'off'; }
  readonly current$ = this.current.asObservable();

  play(album: MusicAlbum, index = 0): void {
    this.start(album.tracks, index);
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
    else this.current.next({ ...queue, tracks });
  }

  remove(index: number): void {
    const queue = this.current.value;
    if (!queue || index <= queue.index || !queue.tracks[index]) return;
    this.current.next({ ...queue, tracks: queue.tracks.filter((_, position) => position !== index) });
  }

  move(index: number, direction: -1 | 1): void {
    const queue = this.current.value;
    const destination = index + direction;
    if (!queue || index <= queue.index || destination <= queue.index ||
        destination >= queue.tracks.length || !queue.tracks[index]) return;
    const tracks = [...queue.tracks];
    [tracks[index], tracks[destination]] = [tracks[destination], tracks[index]];
    this.current.next({ ...queue, tracks });
  }

  advanceAfterFailure(): void {
    const queue = this.current.value;
    if (!queue) return;
    if (queue.tracks[queue.index + 1]) this.start(queue.tracks, queue.index + 1);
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
    else this.ended = true;
  }

  close(): void {
    this.ended = false;
    this.current.next(null);
  }

  private start(tracks: MusicQueueTrack[], index: number): void {
    if (!tracks[index]) return;
    this.ended = false;
    this.current.next({ tracks, index, playbackId: ++this.playbackId });
  }
}
