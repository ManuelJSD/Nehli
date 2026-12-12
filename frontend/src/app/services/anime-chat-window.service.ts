import { Injectable, signal } from '@angular/core';
import { Subject } from 'rxjs';
import { AnimeChatFilters } from './mal.service';

const defaultFilters: AnimeChatFilters = { library: false, short: false, finished: false };

@Injectable({ providedIn: 'root' })
export class AnimeChatWindowService {
  private readonly opened = signal(false);
  private readonly currentFilters = signal(defaultFilters);
  private readonly additions = new Subject<number>();
  readonly isOpen = this.opened.asReadonly();
  readonly filters = this.currentFilters.asReadonly();
  readonly added$ = this.additions.asObservable();

  open(): void { this.opened.set(true); }

  minimize(): void { this.opened.set(false); }
  setFilters(filters: AnimeChatFilters): void { this.currentFilters.set(filters); }
  notifyAdded(id: number): void { this.additions.next(id); }

  reset(): void {
    this.opened.set(false);
    this.currentFilters.set(defaultFilters);
  }
}
