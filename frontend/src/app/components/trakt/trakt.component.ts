import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, Input, OnChanges, OnDestroy, SimpleChanges, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { SynopsisComponent } from '../synopsis.component';
import { Subscription, finalize } from 'rxjs';
import { exactTraktMatch, traktEpisode, traktKind, traktQuery, watchedOnTrakt, TraktEpisode, TraktKind, TraktPersonal, TraktService, TraktTitle } from '../../services/trakt.service';

@Component({
  selector: 'app-trakt',
  imports: [SynopsisComponent, CommonModule, FormsModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './trakt.component.html',
  styleUrl: './trakt.component.css'
})
export class TraktComponent implements OnChanges, OnDestroy {
  @Input() category = '';
  @Input() title = '';
  @Input() libraryTitle = '';
  @Input() year?: string | number | null;
  @Input() hasSynopsis = false;
  @Input() settings = true;
  private readonly trakt = inject(TraktService);
  private request?: Subscription;
  private statusRequest?: Subscription;
  private personalRequest?: Subscription;
  personal?: TraktPersonal;
  personalLoading = false;
  personalCheckedAt?: Date;

  refreshPersonal(): void {
    if (!this.selected || this.busy || this.personalLoading) return;
    this.error = '';
    this.loadPersonal(this.selected);
  }
  readonly episodeNumber = traktEpisode;
  private initialized = false;
  showSearch = false;
  available = false;
  connected = false;
  device?: { code: string; url: string };
  loading = true;
  busy = false;
  query = '';
  results: TraktTitle[] | null = null;
  selected?: TraktTitle;
  rating: number | null = null;
  message = '';
  error = '';

  get type(): TraktKind | null {
    return traktKind(this.category);
  }

  ngOnInit(): void {
    if (!this.settings && !this.type) return;
    this.initialized = true;
    this.loadStatus();
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (!changes['title'] && !changes['year'] && !changes['category']) return;
    this.request?.unsubscribe();
    this.personalRequest?.unsubscribe();
    this.showSearch = false;
    this.query = traktQuery(this.title);
    this.results = null;
    this.selected = undefined;
    this.personal = undefined;
    this.rating = null;
    this.message = this.error = '';
    if (this.initialized && !this.settings && this.available) this.search(true);
  }

  ngOnDestroy(): void { this.request?.unsubscribe(); this.statusRequest?.unsubscribe(); this.personalRequest?.unsubscribe(); }

  loadStatus(): void {
    this.statusRequest?.unsubscribe();
    this.loading = true;
    this.statusRequest = this.trakt.status().pipe(finalize(() => this.loading = false)).subscribe({
      next: ({ available, connected }) => { this.available = available; this.connected = connected;
        if (!this.settings && available && !this.results && !this.selected) this.search(true); },
      error: error => this.fail(error)
    });
  }

  authorize(): void {
    this.run(() => this.trakt.authorize().subscribe({
      next: device => this.device = device,
      error: error => this.fail(error)
    }));
  }

  checkAuthorization(): void {
    this.run(() => this.trakt.connect().subscribe({
      next: ({ status }) => {
        if (status === 'pending') {
          this.message = 'Trakt aún no ha confirmado la autorización. Completa el paso en Trakt y vuelve a comprobar.';
          return;
        }
        this.device = undefined;
        if (status === 'connected') {
          this.connected = true;
          this.message = 'Cuenta de Trakt vinculada.';
        } else {
          this.error = status === 'denied' ? 'Autorización rechazada en Trakt.' : 'El código ha caducado. Genera otro.';
        }
      },
      error: error => this.fail(error)
    }));
  }

  disconnect(): void {
    this.run(() => this.trakt.disconnect().subscribe({
      next: () => { this.connected = false; this.message = 'Cuenta de Trakt desvinculada.'; },
      error: error => this.fail(error)
    }));
  }

  search(automatic = false): void {
    const type = this.type;
    if (!type || !this.query.trim()) return;
    const saved = this.trakt.matches.get(this.libraryTitle);
    if (automatic && saved?.type === type) return this.select(saved);
    this.personalRequest?.unsubscribe();
    this.personal = undefined;
    this.selected = undefined;
    this.results = null;
    this.run(() => this.trakt.search(type, this.query.trim()).subscribe({
      next: results => {
        this.results = results;
        if (!automatic) return;
        const match = exactTraktMatch(results, this.title, this.year);
        if (match) this.select(match);
      },
      error: error => this.fail(error)
    }));
  }

  select(title: TraktTitle): void {
    this.selected = title;
    this.showSearch = false;
    this.rating = null;
    this.message = this.error = '';
    if (this.libraryTitle) this.trakt.matches.set(this.libraryTitle, title);
    if (this.connected) this.loadPersonal(title);
  }

  private loadPersonal(title: TraktTitle): void {
    this.personalRequest?.unsubscribe();
    this.personal = undefined;
    this.personalLoading = true;
    this.personalCheckedAt = undefined;
    this.personalRequest = this.trakt.personal(title).pipe(finalize(() => this.personalLoading = false)).subscribe({
      next: personal => { this.personal = personal; this.rating = personal.rating; this.personalCheckedAt = new Date(); },
      error: error => this.fail(error)
    });
  }

  episodeWatched(episode: TraktEpisode): boolean {
    return !!this.personal && watchedOnTrakt(this.personal, episode);
  }

  sync(action: 'history' | 'ratings', episode?: TraktEpisode): void {
    const title = this.selected;
    if (!title) return;
    const details = action === 'ratings' ? { rating: this.rating ?? undefined } : episode ?? {};
    this.run(() => this.trakt.sync(action, title, details).subscribe({
      next: () => {
        this.message = action === 'ratings' ? 'Puntuación guardada en Trakt.' : 'Registrado como visto en Trakt.';
        this.loadPersonal(title);
      },
      error: error => { this.fail(error); if (error.status === 409) this.loadStatus(); }
    }));
  }

  private run(subscribe: () => Subscription): void {
    if (this.busy) return;
    this.message = this.error = '';
    this.busy = true;
    this.request = subscribe();
    this.request.add(() => this.busy = false);
  }

  private fail(error: { error?: { message?: string } }): void {
    this.error = error.error?.message || 'No se pudo conectar con Trakt.';
  }
}
