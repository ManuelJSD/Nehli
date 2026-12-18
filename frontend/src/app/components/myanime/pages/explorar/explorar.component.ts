import { HttpClient } from '@angular/common/http';
import { ChangeDetectorRef, Component, OnDestroy, inject } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Subscription, timeout } from 'rxjs';
import { environments } from 'src/environments/environments';
import { LoginService } from 'src/app/services/login.service';
import { MalAnime, animeFormats } from 'src/app/services/mal.service';
import { AnimeCard } from 'src/app/services/myanime.service';
import { animeTagGroups } from './anime-tag-groups';
import { AnimeDiscoveryComponent } from '../../components/anime-discovery/anime-discovery.component';

interface Filters {
  from: number; to: number; include: number[]; exclude: number[]; match: 'all' | 'any';
  formats: string[]; studio: string; maxEpisodes: number | null; maxMinutes: number | null;
  airing: string; list: string; library: boolean; minScore: number | null; sort: string;
}

interface SavedView { name: string; filters: Filters; }

@Component({
  selector: 'app-explorar-anime',
  imports: [DecimalPipe, FormsModule, AnimeDiscoveryComponent],
  templateUrl: './explorar.component.html',
  styleUrls: ['../anime-page.css', '../anime-filter-choices.css', './explorar.component.css']
})
export class ExplorarComponent implements OnDestroy {
  private readonly changeDetector = inject(ChangeDetectorRef);
  private readonly http = inject(HttpClient);
  private readonly login = inject(LoginService);
  private readonly storageKey = 'nehli-anime-views:' + (this.login.accountId ?? this.login.username);
  private request?: Subscription;
  private drawRequest?: Subscription;
  drawSource: 'catalogue' | 'unlisted' | 'plan_to_watch' = 'plan_to_watch';
  drawUseFilters = false;
  drawLoading = false;
  drawMessage = '';
  drawResult?: AnimeCard;
  drawCount = 0;
  private results: AnimeCard[] = [];
  private orderedResults: AnimeCard[] = [];
  private readonly pageSize = 24;
  readonly maxYears = 10;
  readonly thisYear = new Date().getFullYear();
  readonly formats = animeFormats;
  readonly tagGroups = animeTagGroups;
  readonly tags = animeTagGroups.flatMap(group => group.tags);
  includeTagQuery = '';
  excludeTagQuery = '';
  filters = this.defaults();
  visible: AnimeCard[] = [];
  compared: AnimeCard[] = [];
  compareIds: number[] = [];
  readonly airingLabels: Record<string, string> = {
    finished_airing: 'Terminada', currently_airing: 'En emisión', not_yet_aired: 'Aún sin estrenar'
  };

  toggleComparison(item: AnimeCard): void {
    if (this.compareIds.includes(item.id)) this.compared = this.compared.filter(entry => entry.id !== item.id);
    else if (this.compared.length < 3) this.compared = [...this.compared, item];
    this.compareIds = this.compared.map(entry => entry.id);
  }

  duration(item: AnimeCard): string {
    if (!item.episodes || !item.episodeDuration) return 'Sin datos';
    const minutes = Math.round(item.episodes * item.episodeDuration / 60);
    const hours = Math.floor(minutes / 60);
    return hours ? hours + ' h ' + minutes % 60 + ' min' : minutes + ' min';
  }
  hasSearched = false;
  loading = false;
  rateLimited = false;
  error = '';
  viewName = '';
  viewMessage = '';
  saved = this.readViews();

  get count(): number { return this.results.length; }

  get yearError(): string {
    const { from, to } = this.filters;
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1917 || to > this.thisYear + 2 || to < from) {
      return 'Introduce un intervalo válido entre 1917 y ' + (this.thisYear + 2) + '.';
    }
    return to - from >= this.maxYears ? 'Elige hasta ' + this.maxYears + ' años consecutivos.' : '';
  }

  get advancedFilterCount(): number {
    const { include, match, formats, maxEpisodes, maxMinutes, minScore, airing, list } = this.filters;
    return [include.length > 1 && match === 'any', formats.length, maxEpisodes, maxMinutes, minScore, airing, list]
      .filter(Boolean).length;
  }

  matchingTags(query: string) {
    const normalize = (value: string) => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();
    const search = normalize(query);
    if (!search) return this.tagGroups;
    return this.tagGroups.map(group => ({
      ...group,
      tags: group.tags.filter(tag => normalize(tag.name).includes(search))
    })).filter(group => group.tags.length);
  }

  private defaults(): Filters {
    return { from: this.thisYear, to: this.thisYear, include: [], exclude: [], match: 'all', formats: [],
      studio: '', maxEpisodes: null, maxMinutes: null, airing: '', list: '', library: false, minScore: null, sort: 'score' };
  }

  toggle<T>(values: T[], value: T, opposite?: T[]): void {
    const index = values.indexOf(value);
    if (index >= 0) values.splice(index, 1);
    else {
      values.push(value);
      const conflict = opposite?.indexOf(value) ?? -1;
      if (conflict >= 0) opposite?.splice(conflict, 1);
    }
  }

  selectionNames(selected: readonly (string | number)[], options: readonly { id: string | number; name: string }[], fallback: string): string {
    return options.filter(option => selected.includes(option.id)).map(option => option.name).join(', ') || fallback;
  }

  clear(): void {
    this.request?.unsubscribe();
    this.filters = this.defaults();
    this.includeTagQuery = this.excludeTagQuery = '';
    this.rateLimited = false;
    this.results = this.orderedResults = this.visible = [];
    this.error = '';
    this.loading = this.hasSearched = false;
  }

  search(): void {
    this.request?.unsubscribe();
    this.loading = false;
    this.hasSearched = true;
    this.rateLimited = false;
    this.error = '';
    this.results = this.orderedResults = this.visible = [];
    const { maxEpisodes, maxMinutes, minScore } = this.filters;
    if (this.yearError) {
      this.error = this.yearError;
      return;
    }
    this.loading = true;
    this.request = this.http.post<{ items: MalAnime[] }>(environments.baseURL + '/api/mal/explore', {
      ...this.filters, sort: 'popular', maxEpisodes: maxEpisodes ?? 0, maxMinutes: maxMinutes ?? 0, minScore: minScore ?? 0
    }).pipe(timeout(100_000)).subscribe({
      next: ({ items }) => {
        this.results = items.map(item => ({
          id: item.id, title: item.alternativeTitle || item.title, cover: item.cover, year: item.year,
          episodes: item.episodes, score: item.mean, genres: item.genres, format: item.format,
          airingStatus: item.airingStatus, episodeDuration: item.episodeDuration, inLibrary: item.inLibrary,
          localEpisodeCount: item.localEpisodeCount, localEpisode: item.localEpisode, url: 'https://myanimelist.net/anime/' + item.id
        }));
        this.applySort();
        this.loading = false;
        this.changeDetector.markForCheck();
      },
      error: error => {
        this.loading = false;
        this.rateLimited = error.status === 429;
        this.error = error.error?.message || 'No se pudo completar la búsqueda en MyAnimeList.';
        this.changeDetector.markForCheck();
      }
    });
  }

  drawAnime(): void {
    this.drawMessage = '';
    if (this.drawUseFilters && this.yearError) {
      this.drawMessage = this.yearError;
      return;
    }
    const filters = this.drawUseFilters ? this.filters : {
      ...this.defaults(), from: this.thisYear - 2, to: this.thisYear
    };
    this.drawLoading = true;
    this.drawRequest = this.http.post<{ items: MalAnime[]; count: number }>(environments.baseURL + '/api/mal/explore', {
      ...filters, list: this.drawSource === 'catalogue' ? '' : this.drawSource, draw: true,
      allPending: this.drawSource === 'plan_to_watch' && !this.drawUseFilters,
      previousId: this.drawResult?.id ?? 0, maxEpisodes: filters.maxEpisodes ?? 0,
      maxMinutes: filters.maxMinutes ?? 0, minScore: filters.minScore ?? 0
    }).pipe(timeout(100_000)).subscribe({
      next: ({ items, count }) => {
        const [item] = items;
        this.drawCount = count;
        this.drawResult = item ? {
          id: item.id, title: item.alternativeTitle || item.title, cover: item.cover, year: item.year,
          episodes: item.episodes, score: item.mean, inLibrary: item.inLibrary,
          url: 'https://myanimelist.net/anime/' + item.id
        } : undefined;
        if (!item) this.drawMessage = 'No hay animes que cumplan estas reglas.';
        this.drawLoading = false;
        this.changeDetector.markForCheck();
      },
      error: error => {
        this.drawResult = undefined;
        this.drawMessage = error.error?.message || 'No se pudo completar el sorteo.';
        this.drawLoading = false;
        this.changeDetector.markForCheck();
      }
    });
  }
  applySort(): void {
    this.orderedResults = [...this.results];
    switch (this.filters.sort) {
      case 'score':
        this.orderedResults.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
        break;
      case 'score_asc':
        this.orderedResults.sort((a, b) => (a.score ?? 11) - (b.score ?? 11));
        break;
      case 'newest':
        this.orderedResults.sort((a, b) => Number(b.year) - Number(a.year));
        break;
    }
    this.visible = this.orderedResults.slice(0, Math.max(this.pageSize, this.visible.length));
  }

  showMore(): void {
    this.visible = this.orderedResults.slice(0, this.visible.length + this.pageSize);
  }

  saveView(): void {
    const name = this.viewName.trim().slice(0, 60);
    if (!name) return;
    if (this.saved.some(view => view.name.toLowerCase() === name.toLowerCase())) {
      this.viewMessage = 'Ya existe una vista con ese nombre.';
      return;
    }
    if (this.saved.length >= 30) {
      this.viewMessage = 'Puedes guardar hasta 30 vistas.';
      return;
    }
    if (this.writeViews([...this.saved, { name, filters: structuredClone(this.filters) }])) {
      this.viewName = '';
      this.viewMessage = 'Vista guardada.';
    }
  }

  openView(view: SavedView): void {
    this.filters = structuredClone(view.filters);
    this.search();
  }

  deleteView(view: SavedView): void {
    if (this.writeViews(this.saved.filter(item => item !== view))) this.viewMessage = 'Vista eliminada.';
  }

  private readViews(): SavedView[] {
    try {
      const views = JSON.parse(localStorage.getItem(this.storageKey) ?? '[]');
      return Array.isArray(views) ? views.filter(view => typeof view?.name === 'string' &&
        Array.isArray(view.filters?.include) && Array.isArray(view.filters?.exclude) &&
        Array.isArray(view.filters?.formats)).slice(0, 30) : [];
    } catch { return []; }
  }

  private writeViews(views: SavedView[]): boolean {
    try {
      localStorage.setItem(this.storageKey, JSON.stringify(views));
      this.saved = views;
      return true;
    } catch {
      this.viewMessage = 'No se pudo guardar el cambio en este navegador.';
      return false;
    }
  }

  ngOnDestroy(): void { this.request?.unsubscribe(); this.drawRequest?.unsubscribe(); }
}
