import { Injectable, inject } from '@angular/core';
import { Title } from '@angular/platform-browser';

type PlaybackSource = 'video' | 'music';

@Injectable({ providedIn: 'root' })
export class PlaybackTitleService {
  private readonly title = inject(Title);
  private active?: PlaybackSource;
  private previous = '';

  show(source: PlaybackSource, label: string): void {
    if (!label) return;
    if (!this.active) this.previous = this.title.getTitle();
    this.active = source;
    this.title.setTitle(label + ' · Nehli');
  }

  clear(source: PlaybackSource): void {
    if (source !== this.active) return;
    this.active = undefined;
    this.title.setTitle(this.previous);
  }
}
