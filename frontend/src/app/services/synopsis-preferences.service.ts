import { Injectable, inject, signal } from '@angular/core';
import { finalize } from 'rxjs';
import { LoginService } from './login.service';
import { ViewingService } from './viewing.service';

@Injectable({ providedIn: 'root' })
export class SynopsisPreferencesService {
  private readonly login = inject(LoginService);
  private readonly viewing = inject(ViewingService);
  private account?: number;
  private generation = 0;
  readonly enabled = signal(false);
  readonly ready = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');

  load(): void {
    const id = this.login.accountId;
    if (this.account === id && (this.ready() || this.busy())) return;
    if (this.account !== id) {
      this.account = id;
      this.enabled.set(false);
      this.ready.set(false);
    }
    if (id === undefined) return;
    const generation = ++this.generation;
    this.busy.set(true);
    this.error.set('');
    this.viewing.get().pipe(finalize(() => {
      if (generation === this.generation) this.busy.set(false);
    })).subscribe({
      next: result => {
        if (generation !== this.generation || id !== this.login.accountId) return;
        this.enabled.set(result.translateSynopsis === true);
        this.ready.set(true);
      },
      error: () => {
        if (generation === this.generation) this.error.set('No se pudo cargar la preferencia de traducción.');
      }
    });
  }

  save(enabled: boolean): void {
    if (!this.ready() || this.busy() || this.account !== this.login.accountId) return;
    const generation = ++this.generation;
    this.busy.set(true);
    this.error.set('');
    this.viewing.translateSynopsis(enabled).pipe(finalize(() => {
      if (generation === this.generation) this.busy.set(false);
    })).subscribe({
      next: () => {
        if (generation === this.generation && this.account === this.login.accountId) this.enabled.set(enabled);
      },
      error: () => {
        if (generation === this.generation) this.error.set('No se pudo guardar la preferencia de traducción.');
      }
    });
  }
}
