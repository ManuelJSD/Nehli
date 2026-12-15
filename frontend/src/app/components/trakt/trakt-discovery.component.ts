import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, inject } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { LoginService } from '../../services/login.service';
import { RouterLink } from '@angular/router';
import { SynopsisComponent } from '../synopsis.component';
import { CinemaNavComponent } from './cinema-nav.component';
import { Subscription } from 'rxjs';
import { videoFiles, videoLink } from '../../interfaces/catalog-navigation';
import { Video } from '../../interfaces/video.interface';
import { TraktChart, TraktDiscoveryTitle, TraktKind, TraktService, traktEpisode } from '../../services/trakt.service';
import { VideoService } from '../../services/video.service';
import { findTraktLibraryTitle, traktLibrary } from './trakt-library';

type DiscoverySort = 'ranking' | 'score' | 'recent' | 'runtime' | 'title';

interface DiscoveryFilters {
  genre: string;
  status: string;
  from: number | null;
  to: number | null;
  score: number | null;
  minutes: number | null;
  inLibrary: boolean;
  sort: DiscoverySort;
}

interface DiscoveryView {
  name: string;
  type: TraktKind;
  chart: TraktChart;
  query: string;
  filters: DiscoveryFilters;
}

const genres: Record<string, string> = {
  action: 'Acción', adventure: 'Aventuras', animation: 'Animación', comedy: 'Comedia',
  crime: 'Crimen', documentary: 'Documental', drama: 'Drama', family: 'Familiar',
  fantasy: 'Fantasía', history: 'Historia', horror: 'Terror', music: 'Música',
  mystery: 'Misterio', romance: 'Romance', 'science-fiction': 'Ciencia ficción',
  thriller: 'Suspense', war: 'Bélico', western: 'Wéstern'
};

const statuses: Record<string, string> = {
  'returning series': 'En emisión', ended: 'Terminada', canceled: 'Cancelada',
  'in production': 'En producción', planned: 'Prevista', upcoming: 'Próximamente'
};

function defaultFilters(): DiscoveryFilters {
  return { genre: '', status: '', from: null, to: null, score: null, minutes: null, inLibrary: false, sort: 'ranking' };
}

@Component({
  imports: [SynopsisComponent, CinemaNavComponent, DecimalPipe, FormsModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './trakt-discovery.component.html',
  styleUrls: ['./trakt-tracking.component.css', './trakt-discovery.component.css']
})
export class TraktDiscoveryComponent implements OnInit, OnDestroy {
  readonly trakt = inject(TraktService);
  private readonly video = inject(VideoService);
  private readonly login = inject(LoginService);
  private readonly storageKey = 'nehli-trakt-discovery:' + (this.login.accountId ?? this.login.username);
  private request?: Subscription;
  private catalogRequest?: Subscription;
  private catalog?: Video;
  readonly links = new Map<number, ReturnType<typeof videoLink>>();
  readonly failedPosters = new Set<number>();
  type: TraktKind = 'movie';
  chart: TraktChart = 'popular';
  items: TraktDiscoveryTitle[] = [];
  selected?: TraktDiscoveryTitle;
  page = 1;
  more = false;
  loading = false;
  catalogError = false;
  error = '';

  query = '';
  activeQuery = '';
  filters = defaultFilters();
  private appliedFilters = defaultFilters();
  resultLimit = 24;
  compared: TraktDiscoveryTitle[] = [];
  viewName = '';
  viewError = '';
  views = this.readViews();
  loadingMore = false;
  moreError = '';

  private readonly titleOrder = new Intl.Collator('es', { numeric: true });

  get heroPosters(): TraktDiscoveryTitle[] {
    return this.items.filter(item => item.poster && !this.failedPosters.has(item.id)).slice(0, 3);
  }

  get activeFilterCount(): number {
    const { genre, status, from, to, score, minutes, inLibrary, sort } = this.appliedFilters;
    return [genre, status, from !== null || to !== null, score !== null, minutes !== null, inLibrary, sort !== 'ranking'].filter(Boolean).length;
  }

  get genreOptions(): string[] {
    const available = new Set([...Object.keys(genres), ...this.items.flatMap(item => item.genres ?? [])]);
    return [...available].sort((a, b) => this.titleOrder.compare(this.genreName(a), this.genreName(b)));
  }

  get filterError(): string {
    const { from, to, score, minutes } = this.filters;
    if ([from, to].some(year => year !== null && (!Number.isInteger(year) || year < 1870 || year > 9999)) ||
        (score !== null && (score < 0 || score > 10)) ||
        (minutes !== null && (!Number.isInteger(minutes) || minutes < 1 || minutes > 10000))) {
      return 'Comprueba los años, la nota mínima y la duración.';
    }
    return from !== null && to !== null && from > to
      ? 'El año inicial debe ser anterior o igual al final.' : '';
  }

  genreName(genre: string): string { return Object.hasOwn(genres, genre) ? genres[genre] : genre.replaceAll('-', ' '); }
  statusName(status: string): string { return Object.hasOwn(statuses, status) ? statuses[status] : status; }
  titleKey(item: TraktDiscoveryTitle): string { return item.type + ':' + item.id; }

  get visibleItems(): TraktDiscoveryTitle[] {
    const { genre, status, from, to, score, minutes, inLibrary, sort } = this.appliedFilters;
    const items = this.items.filter(item =>
      (!genre || item.genres?.includes(genre)) &&
      (!status || this.type !== 'show' || item.status === status) &&
      (from === null || (item.year !== null && item.year >= from)) &&
      (to === null || (item.year !== null && item.year <= to)) &&
      (score === null || (item.rating !== null && item.rating >= score)) &&
      (minutes === null || (item.runtime !== null && item.runtime <= minutes)) &&
      (!inLibrary || this.links.has(item.id))
    );
    if (sort === 'score') items.sort((a, b) => (b.rating ?? -1) - (a.rating ?? -1));
    if (sort === 'recent') items.sort((a, b) => (b.year ?? -1) - (a.year ?? -1));
    if (sort === 'runtime') items.sort((a, b) => (a.runtime ?? Infinity) - (b.runtime ?? Infinity));
    if (sort === 'title') items.sort((a, b) => this.titleOrder.compare(a.title, b.title));
    return items;
  }

  search(): void {
    if (this.filterError) return;
    this.activeQuery = this.query.trim();
    this.applyFilters();
  }

  applyFilters(): void {
    if (this.filterError) return;
    this.appliedFilters = { ...this.filters };
    this.load(1);
  }

  clearFilters(): void {
    this.filters = defaultFilters();
    this.applyFilters();
  }

  showMore(): void {
    if (this.resultLimit < this.visibleItems.length) this.resultLimit += 24;
    else if (this.more) {
      this.resultLimit = this.items.length + 24;
      this.load(this.page + 1);
    }
  }

  isCompared(item: TraktDiscoveryTitle): boolean {
    return this.compared.some(entry => this.titleKey(entry) === this.titleKey(item));
  }

  toggleComparison(item: TraktDiscoveryTitle): void {
    if (this.isCompared(item)) this.compared = this.compared.filter(entry => this.titleKey(entry) !== this.titleKey(item));
    else if (this.compared.length < 3) this.compared = [...this.compared, item];
  }

  saveView(): void {
    const name = this.viewName.trim();
    if (!name || this.filterError) return;
    const view = { name, type: this.type, chart: this.chart, query: this.activeQuery, filters: { ...this.appliedFilters } };
    this.writeViews([...this.views.filter(item => item.name !== name), view].slice(-20));
    if (!this.viewError) this.viewName = '';
  }

  openView(view: DiscoveryView): void {
    this.viewError = '';
    this.type = view.type;
    this.chart = view.chart;
    this.query = this.activeQuery = view.query;
    this.filters = { ...defaultFilters(), ...view.filters };
    this.applyFilters();
  }

  removeView(view: DiscoveryView): void { this.writeViews(this.views.filter(item => item !== view)); }

  private readViews(): DiscoveryView[] {
    try {
      const entries: unknown = JSON.parse(localStorage.getItem(this.storageKey) ?? '[]');
      return Array.isArray(entries) ? entries.filter(entry => entry && typeof entry.name === 'string' &&
        ['movie', 'show'].includes(entry.type) && ['popular', 'trending'].includes(entry.chart) &&
        typeof entry.query === 'string' && entry.filters && typeof entry.filters === 'object').slice(-20) : [];
    } catch { return []; }
  }

  private writeViews(views: DiscoveryView[]): void {
    this.viewError = '';
    try {
      localStorage.setItem(this.storageKey, JSON.stringify(views));
      this.views = views;
    } catch { this.viewError = 'No se pudieron guardar las vistas en este navegador.'; }
  }

  ngOnInit(): void {
    this.load();
    this.loadCatalog();
  }

  ngOnDestroy(): void {
    this.request?.unsubscribe();
    this.catalogRequest?.unsubscribe();
  }

  select(type: TraktKind, chart: TraktChart): void {
    if (type === this.type && chart === this.chart && !this.activeQuery) return;
    this.type = type;
    this.chart = chart;
    this.query = this.activeQuery = '';
    if (type !== 'show') this.filters.status = '';
    this.applyFilters();
  }

  traktPage(title: TraktDiscoveryTitle): string {
    return 'https://trakt.tv/' + (title.type === 'movie' ? 'movies/' : 'shows/') + title.id;
  }

  load(page = 1): void {
    this.request?.unsubscribe();
    const append = page > 1;
    this.loading = !append;
    this.loadingMore = append;
    this.error = this.moreError = '';
    if (!append) this.resultLimit = 24;
    const { genre, status, from, to, score, minutes, inLibrary, sort } = this.appliedFilters;
    const parameters = {
      ...(genre && { genre }),
      ...(status && this.type === 'show' && { status }),
      ...(from !== null && { from }),
      ...(to !== null && { to }),
      ...(score !== null && { score: Math.floor(score * 10) }),
      ...(minutes !== null && { minutes }),
      ...((inLibrary || sort !== 'ranking') && { all: '1' })
    };
    this.request = this.trakt.discover(this.type, this.chart, page, this.activeQuery, parameters).subscribe({
      next: ({ items, more, tooBroad }) => {
        if (tooBroad) {
          this.loading = this.loadingMore = false;
          this.items = [];
          this.more = false;
          this.error = 'Hay más de 1.000 coincidencias. Añade un género, un intervalo de años o una nota mínima para revisar todos los resultados de esa selección.';
          return;
        }
        const merged = new Map((append ? this.items : []).map(item => [item.id, item]));
        for (const item of items) if (!merged.has(item.id)) merged.set(item.id, item);
        this.items = [...merged.values()];
        this.page = page;
        this.more = more;
        if (!append) this.failedPosters.clear();
        this.updateLinks();
        this.loading = this.loadingMore = false;
      },
      error: response => {
        this.loading = this.loadingMore = false;
        const message = response.error?.message || 'No se pudieron cargar los títulos de Trakt.';
        if (append) this.moreError = message;
        else this.error = message;
      }
    });
  }

  loadCatalog(): void {
    this.catalogRequest?.unsubscribe();
    this.catalogError = false;
    this.catalogRequest = this.video.getVideos().subscribe({
      next: catalog => { this.catalog = catalog; this.updateLinks(); },
      error: () => { this.catalogError = true; }
    });
  }

  private updateLinks(): void {
    this.links.clear();
    if (!this.catalog) return;
    const library = traktLibrary(this.catalog, this.trakt.matches);
    const nameOrder = new Intl.Collator('es', { numeric: true });
    for (const title of this.items) {
      const local = findTraktLibraryTitle(library, title);
      if (!local) continue;
      const files = videoFiles(local.entry).filter(file => !/\b(?:sample|trailer|tráiler|teaser)\b/i.test(file.name));
      const sorted = files.map(file => ({ file, episode: title.type === 'show' ? traktEpisode(file.name, file.relPath) : undefined }))
        .sort((a, b) => (a.episode?.season ?? 100) - (b.episode?.season ?? 100) ||
          (a.episode?.episode ?? 1000) - (b.episode?.episode ?? 1000) || nameOrder.compare(a.file.name, b.file.name));
      if (sorted[0]) this.links.set(title.id, videoLink(local.category, local.title, sorted[0].file));
    }
  }
}
