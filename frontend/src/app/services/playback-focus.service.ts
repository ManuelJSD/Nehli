import { Injectable } from '@angular/core';
import { Subject } from 'rxjs';

@Injectable({ providedIn: 'root' })
export class PlaybackFocusService {
  private readonly started = new Subject<'music' | 'video'>();
  readonly started$ = this.started.asObservable();

  notifyStarted(source: 'music' | 'video'): void {
    this.started.next(source);
  }
}
