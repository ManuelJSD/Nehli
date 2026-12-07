import { CommonModule, Location } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Subscription, finalize } from 'rxjs';
import { AnimeStatus, AnimeTracking, MalAnime, MalService, MalStatus, animeStatuses } from 'src/app/services/mal.service';

@Component({
  selector: 'app-anime-seguimiento',
  imports: [CommonModule, FormsModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './seguimiento.component.html',
  styleUrl: './seguimiento.component.css'
})
export class SeguimientoComponent implements OnInit, OnDestroy {
  private readonly mal = inject(MalService);
  private readonly route = inject(ActivatedRoute);
  private readonly location = inject(Location);
  private readonly requests = new Subscription();
  private pageRequest?: Subscription;
  private offset = 0;
  readonly statuses = animeStatuses;
  readonly scores = Array.from({ length: 11 }, (_, i) => i);
  config?: MalStatus;
  mode: 'list' | 'search' = 'list';
  filter: AnimeStatus | '' = '';
  query = '';
  searched = '';
  items: MalAnime[] = [];
  more = false;
  loading = false;
  loadingStatus = true;
  connecting = false;
  accountError = '';
  pageError = '';
  saving = false;
  editing?: MalAnime;
  draft: AnimeTracking = { status: 'plan_to_watch', episodes: 0, score: 0 };
  editError = '';
  feedback = '';

  get needsConfiguredAddress(): boolean {
    return Boolean(this.config?.redirectUri && new URL(this.config.redirectUri).origin !== window.location.origin);
  }

  ngOnInit(): void {
    const params = this.route.snapshot.queryParamMap;
    this.query = this.searched = (params.get('q') || '').trim().slice(0, 100);
    if (this.searched.length >= 2) this.mode = 'search';
    if (params.has('code') || params.has('error') || params.has('state')) {
      this.location.replaceState('/anime/seguimiento');
      const code = params.get('code');
      const state = params.get('state');
      if (code && state && !params.has('error')) {
        this.connecting = true;
        this.requests.add(this.mal.connect(code, state).pipe(finalize(() => this.connecting = false)).subscribe({
          next: () => { this.feedback = 'Cuenta de MyAnimeList vinculada.'; this.loadStatus(); },
          error: error => { this.accountError = this.message(error); this.loadStatus(); }
        }));
        return;
      }
      this.accountError = 'La autorización de MyAnimeList no se completó.';
    }
    this.loadStatus();
  }

  ngOnDestroy(): void {
    this.pageRequest?.unsubscribe();
    this.requests.unsubscribe();
  }

  loadStatus(): void {
    this.loadingStatus = true;
    this.requests.add(this.mal.status().pipe(finalize(() => this.loadingStatus = false)).subscribe({
      next: config => {
        this.config = config;
        if (!config.username) this.mode = 'search';
        this.loadPage();
      },
      error: error => this.accountError = this.message(error)
    }));
  }

  authorize(): void {
    if (this.connecting) return;
    this.accountError = '';
    this.connecting = true;
    this.requests.add(this.mal.authorize().subscribe({
      next: ({ url }) => window.location.assign(url),
      error: error => { this.accountError = this.message(error); this.connecting = false; }
    }));
  }

  disconnect(): void {
    if (this.connecting || this.saving) return;
    this.accountError = '';
    this.connecting = true;
    this.requests.add(this.mal.disconnect().pipe(finalize(() => this.connecting = false)).subscribe({
      next: () => {
        if (this.config) this.config = { ...this.config, username: undefined };
        this.editing = undefined;
        this.feedback = 'Cuenta de MyAnimeList desvinculada.';
        this.searched = '';
        this.changeMode('search');
      },
      error: error => this.accountError = this.message(error)
    }));
  }

  changeMode(mode: 'list' | 'search'): void {
    this.mode = mode;
    this.loadPage();
  }

  setFilter(status: AnimeStatus | ''): void {
    this.filter = status;
    this.loadPage();
  }

  search(): void {
    this.searched = this.query.trim();
    this.loadPage();
  }

  loadPage(append = false): void {
    this.pageRequest?.unsubscribe();
    this.pageError = '';
    this.editing = undefined;
    if (!append) {
      this.items = [];
      this.offset = 0;
      this.more = false;
    }
    if (this.mode === 'search' && (this.searched.length < 2 || !this.config?.searchAvailable)) return;
    if (this.mode === 'list' && !this.config?.username) return;
    this.loading = true;
    const source = this.mode === 'list' ? this.mal.list(this.filter, this.offset) : this.mal.search(this.searched, this.offset);
    this.pageRequest = source.pipe(finalize(() => this.loading = false)).subscribe({
      next: page => {
        const previous = new Set(this.items.map(item => item.id));
        this.items = this.items.concat(page.items.filter(item => !previous.has(item.id)));
        this.offset += 24;
        this.more = page.more;
      },
      error: error => this.pageError = this.message(error)
    });
  }

  addEpisode(item: MalAnime): void {
    if (!item.tracking || this.saving) return;
    const episodes = item.tracking.episodes + 1;
    if (episodes > (item.episodes || 10000)) return;
    const status = episodes === item.episodes ? 'completed' :
      item.tracking.status === 'plan_to_watch' ? 'watching' : item.tracking.status;
    this.save(item, { ...item.tracking, episodes, status });
  }

  edit(item: MalAnime): void {
    this.editError = '';
    this.draft = item.tracking ? { ...item.tracking } : { status: 'plan_to_watch', episodes: 0, score: 0 };
    this.editing = item;
  }

  save(item: MalAnime, entry: AnimeTracking): void {
    if (!this.config?.username || this.saving) return;
    this.editError = '';
    this.pageError = '';
    this.feedback = '';
    if (!Number.isInteger(entry.episodes) || entry.episodes < 0 || entry.episodes > (item.episodes || 10000)) {
      this.editError = 'Comprueba el número de episodios vistos.';
      return;
    }
    this.saving = true;
    this.requests.add(this.mal.save(item.id, entry).pipe(finalize(() => this.saving = false)).subscribe({
      next: tracking => {
        item.tracking = tracking;
        this.editing = undefined;
        this.feedback = 'Guardado en MyAnimeList: ' + item.title;
        if (this.mode === 'list' && this.filter && this.filter !== tracking.status) this.loadPage();
      },
      error: error => {
        if (this.editing) this.editError = this.message(error);
        else this.pageError = this.message(error);
      }
    }));
  }

  statusLabel(status: AnimeStatus): string {
    return this.statuses.find(item => item.id === status)?.label ?? '';
  }

  private message(error: HttpErrorResponse): string {
    return error.error?.message || 'No se pudo completar la operación con MyAnimeList.';
  }
}
