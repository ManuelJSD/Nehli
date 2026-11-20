import { Injectable } from '@angular/core';
import { BehaviorSubject } from 'rxjs';
import { MusicAlbum, MusicTrack } from './music.service';

export interface MusicQueue {
  tracks: MusicTrack[];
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

  add(track: MusicTrack): void {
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

  private start(tracks: MusicTrack[], index: number): void {
    if (!tracks[index]) return;
    this.ended = false;
    this.current.next({ tracks, index, playbackId: ++this.playbackId });
  }
}
