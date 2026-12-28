import { DecimalPipe, NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, HostListener, OnDestroy, OnInit, inject, viewChild
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Observable, Subscription, concatMap, from, timeout, toArray } from 'rxjs';
import { videoFiles, videoLink } from '../../interfaces/catalog-navigation';
import { Video } from '../../interfaces/video.interface';
import { LoginService } from '../../services/login.service';
import {
  TraktChart, TraktDismissalItem, TraktDiscoveryTitle, TraktExploreRequest, TraktKind, TraktService, TraktViewDto,
  traktEpisode
} from '../../services/trakt.service';
import { VideoService } from '../../services/video.service';
import { SynopsisComponent } from '../synopsis.component';
import { CinemaNavComponent } from './cinema-nav.component';
import {
  ExploreViewConfig, FilterChip, GENRES, LIST_OPTIONS, MAX_QUERY, MAX_VIEWS, SavedView, SORT_OPTIONS, STATUS_OPTIONS,
  TraktFilters, TraktPreset, activeChips as buildFilterChips, defaultFilters, filterError as filterValidation,
  genreName, normalizeFilters, presets as explorePresets, queryToConfig, rangeError as rangeValidation,
  sanitizeView, sanitizeViewName, sanitizeViews, stateToQuery, toApiFilters, yearError as yearValidation
} from './trakt-discovery-filters';

@Component({
  imports: [SynopsisComponent, CinemaNavComponent, DecimalPipe, FormsModule, NgTemplateOutlet, RouterLink],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './trakt-discovery.component.html',
  styleUrls: ['./trakt-tracking.component.css', './trakt-discovery.component.css']
})
export class TraktDiscoveryComponent implements OnInit, OnDestroy {
  readonly trakt = inject(TraktService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly video = inject(VideoService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly changeDetector = inject(ChangeDetectorRef);
  private readonly login = inject(LoginService);
  private readonly userKey = String(this.login.accountId ?? this.login.username ?? '');
  private readonly viewsKey = 'nehli-trakt-discovery:' + this.userKey;
  private readonly compareKey = 'nehli-trakt-compare:' + this.userKey;
  private readonly lastSearchKey = 'nehli-trakt-last-search:' + this.userKey;
  private readonly panelsKey = 'nehli-trakt-panels:' + this.userKey;
  private request?: Subscription;
  private catalogRequest?: Subscription;
  private viewsRequest?: Subscription;
  private viewMutationRequest?: Subscription;
  private actionRequest?: Subscription;
  private drawRequest?: Subscription;
  private drawSaveRequest?: Subscription;
  private relatedRequest?: Subscription;
  private recommendRequest?: Subscription;
  private dismissalsRequest?: Subscription;
  private catalog?: Video;
  private activeQuery?: { config: ExploreViewConfig; seed: number };
  private loadedCount = 0;
  private initialFromUrl = false;
  private pristineQuery = '';
  private appliedDefaultView = false;
  private readonly titleOrder = new Intl.Collator('es', { numeric: true });

  readonly resultsHeading = viewChild<ElementRef<HTMLElement>>('resultsHeading');
  readonly detailDialog = viewChild<ElementRef<HTMLDialogElement>>('detail');
  readonly thisYear = new Date().getFullYear();
  readonly maxViews = MAX_VIEWS;
  readonly maxQuery = MAX_QUERY;
  readonly pageSize = 24;
  readonly skeletons = Array.from({ length: 12 }, (_, index) => index);
  readonly genres = GENRES;
  readonly statusOptions = STATUS_OPTIONS;
  readonly sortOptions = SORT_OPTIONS;
  readonly listOptions = LIST_OPTIONS;
  readonly presets = explorePresets(this.thisYear);

  type: TraktKind = 'movie';
  chart: TraktChart = 'popular';
  query = '';
  filters: TraktFilters = defaultFilters();
  includeGenreQuery = '';
  excludeGenreQuery = '';
  hasSearched = false;
  loading = false;
  loadingMore = false;
  rateLimited = false;
  connectionRequired = false;
  catalogError = false;
  error = '';
  warning = '';
  partial = false;
  moreError = '';
  items: TraktDiscoveryTitle[] = [];
  selected?: TraktDiscoveryTitle;
  total = 0;
  more = false;

  readonly links = new Map<string, ReturnType<typeof videoLink>>();
  readonly failedPosters = new Set<string>();
  compared: TraktDiscoveryTitle[] = [];

  panels: Record<string, boolean> = {};
  linkMessage = '';
  lastSearch: ExploreViewConfig | null = null;
  viewName = '';
  saveAsDefault = false;
  viewMessage = '';
  viewsLoading = false;
  viewBusy = false;
  saved: SavedView[] = [];
  renamingView: string | null = null;
  renameValue = '';

  drawUseFilters = false;
  drawWeighted = false;
  drawLoading = false;
  drawMessage = '';
  drawResult?: TraktDiscoveryTitle;
  drawCount = 0;
  drawHistory: number[] = [];
  drawSaving = false;

  actionBusyKey: string | null = null;
  actionMessage = '';

  recommendations: TraktDiscoveryTitle[] = [];
  recommendedLoading = false;
  recommendedLoaded = false;
  recommendedIncomplete = false;
  recommendedConnectionRequired = false;
  recommendedError = '';

  relatedFor?: TraktDiscoveryTitle;
  relatedItems: TraktDiscoveryTitle[] = [];
  relatedLoading = false;
  relatedError = '';

  dismissalsType: TraktKind = 'movie';
  dismissals: TraktDismissalItem[] = [];
  dismissalsNext: number | null = null;
  dismissalsLoading = false;
  dismissalsLoaded = false;
  dismissalsError = '';

  get yearError(): string { return yearValidation(this.filters, this.thisYear); }
  get rangeError(): string { return rangeValidation(this.filters); }
  get filterError(): string { return filterValidation(this.filters, this.thisYear); }

  get advancedFilterCount(): number {
    const { match, include, minScore, maxScore, minVotes, maxVotes, minRuntime, maxRuntime,
      status, certification, language, country, network, list } = this.filters;
    return [
      include.length > 1 && match === 'any', minScore !== null, maxScore !== null,
      minVotes !== null, maxVotes !== null, minRuntime !== null, maxRuntime !== null,
      !!status, !!certification.trim(), !!language.trim(), !!country.trim(), !!network.trim(), !!list
    ].filter(Boolean).length;
  }

  get activeChips(): FilterChip[] { return buildFilterChips(this.filters); }

  get activePresetId(): string {
    const current = stateToQuery(this.currentConfig());
    return this.presets.find(preset => stateToQuery(preset) === current)?.id ?? '';
  }

  get canRestoreLastSearch(): boolean {
    if (!this.lastSearch) return false;
    return stateToQuery(this.currentConfig()) !== stateToQuery(this.lastSearch);
  }

  get heroPosters(): TraktDiscoveryTitle[] {
    return this.items.filter(item => item.poster && !this.posterFailed(item)).slice(0, 3);
  }

  get resultsTitle(): string {
    const query = this.activeQuery?.config.query;
    if (query) return 'Resultados de «' + query + '»';
    return this.activeQuery?.config.chart === 'trending' ? 'En tendencia' : 'Populares';
  }

  get showEmpty(): boolean {
    return this.hasSearched && !this.loading && !this.error && this.items.length === 0;
  }

  get compareBestRating(): number | null {
    const values = this.compared.map(item => item.rating)
      .filter((rating): rating is number => typeof rating === 'number' && Number.isFinite(rating));
    return values.length ? Math.max(...values) : null;
  }

  get compareSummary(): string {
    if (this.compared.length < 2) return '';
    const parts: string[] = [];
    if (this.compareBestRating !== null) {
      const best = this.compared.find(item => item.rating === this.compareBestRating);
      if (best) parts.push('Mejor nota Trakt: ' + best.title + ' (' + this.compareBestRating + ')');
    }
    const available = this.compared.filter(item => this.inLibrary(item)).map(item => item.title);
    parts.push(available.length ? 'Disponible en Nehli: ' + available.join(', ') : 'Ninguno está disponible en Nehli');
    return parts.join(' · ');
  }

  ngOnInit(): void {
    const initial = queryToConfig(this.route.snapshot.queryParamMap.toString(), this.thisYear);
    this.initialFromUrl = Boolean(initial);
    this.lastSearch = this.readLastSearch();
    this.compared = this.readCompare();
    this.saved = this.readViews();
    this.panels = this.readPanels();
    if (initial) {
      this.appliedDefaultView = true;
      this.applyConfig(initial);
      this.search({ updateUrl: false, persist: false });
    } else {
      const cachedDefault = this.saved.find(entry => entry.isDefault);
      if (cachedDefault) {
        this.appliedDefaultView = true;
        this.applyConfig(cachedDefault.config);
      }
      this.pristineQuery = stateToQuery(this.currentConfig());
      this.search({ updateUrl: false, persist: false });
    }
    if (this.panels['recommended']) this.loadRecommendations();
    if (this.panels['dismissed']) this.loadDismissals();
    this.loadCatalog();
    this.loadViews();
  }

  togglePanel(key: string, event: Event): void {
    const open = (event.target as HTMLDetailsElement).open;
    this.onPanelToggle(key, open);
    if (key === 'recommended' && open && !this.recommendedLoaded) this.loadRecommendations();
    if (key === 'dismissed' && open && !this.dismissalsLoaded) this.loadDismissals();
  }

  onPanelToggle(key: string, open: boolean): void {
    if (this.panels[key] === open) return;
    this.panels = { ...this.panels, [key]: open };
    try { localStorage.setItem(this.panelsKey, JSON.stringify(this.panels)); }
    catch { /* El almacenamiento local no está disponible. */ }
  }

  private readPanels(): Record<string, boolean> {
    try {
      const raw: unknown = JSON.parse(localStorage.getItem(this.panelsKey) ?? 'null');
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
      const panels: Record<string, boolean> = {};
      for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
        if (['draw', 'advanced', 'saved', 'recommended', 'dismissed'].includes(key) && typeof value === 'boolean') {
          panels[key] = value;
        }
      }
      return panels;
    } catch { return {}; }
  }

  async copyLink(): Promise<void> {
    const href = typeof window !== 'undefined' ? window.location.href : this.router.url;
    try {
      if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) throw new Error('Sin portapapeles');
      await navigator.clipboard.writeText(href);
      this.linkMessage = 'Enlace copiado al portapapeles.';
    } catch {
      this.linkMessage = 'No se pudo copiar el enlace; cópialo desde la barra de direcciones.';
    }
    this.changeDetector.markForCheck();
  }

  ngOnDestroy(): void {
    this.request?.unsubscribe();
    this.catalogRequest?.unsubscribe();
    this.viewsRequest?.unsubscribe();
    this.viewMutationRequest?.unsubscribe();
    this.actionRequest?.unsubscribe();
    this.drawRequest?.unsubscribe();
    this.drawSaveRequest?.unsubscribe();
    this.relatedRequest?.unsubscribe();
    this.recommendRequest?.unsubscribe();
    this.dismissalsRequest?.unsubscribe();
  }

  titleKey(item: { type: TraktKind; id: number }): string { return item.type + ':' + item.id; }
  posterFailed(item: { type: TraktKind; id: number }): boolean { return this.failedPosters.has(this.titleKey(item)); }
  markPosterFailed(item: { type: TraktKind; id: number }): void { this.failedPosters.add(this.titleKey(item)); }
  genreLabel(genre: string): string { return genreName(genre); }
  typeLabel(item: { type: TraktKind }): string { return item.type === 'movie' ? 'Película' : 'Serie'; }
  statusLabel(status?: string | null): string {
    return status ? STATUS_OPTIONS.find(option => option.id === status)?.name ?? status : '';
  }
  sortLabel(sort: string): string { return SORT_OPTIONS.find(option => option.id === sort)?.name ?? sort; }
  runtimeLabel(item: Pick<TraktDiscoveryTitle, 'runtime' | 'type'>): string {
    return item.runtime ? item.runtime + ' min' + (item.type === 'show' ? ' por episodio' : '') : '';
  }
  traktPage(item: TraktDiscoveryTitle): string {
    return 'https://trakt.tv/' + (item.type === 'movie' ? 'movies/' : 'shows/') + item.id;
  }
  linkFor(item: TraktDiscoveryTitle): ReturnType<typeof videoLink> | undefined { return this.links.get(this.titleKey(item)); }
  inLibrary(item: TraktDiscoveryTitle): boolean { return item.inLibrary === true || this.links.has(this.titleKey(item)); }
  inWatchlist(item: TraktDiscoveryTitle): boolean { return item.personal?.inWatchlist === true; }
  genresLabel(item: Pick<TraktDiscoveryTitle, 'genres'>): string {
    return (item.genres ?? []).map(genreName).join(', ');
  }

  selectedGenreNames(selected: readonly string[], fallback: string): string {
    return selected.map(genreName).join(', ') || fallback;
  }

  matchingGenres(query: string): string[] {
    const normalize = (value: string) => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();
    const search = normalize(query);
    return GENRES
      .filter(genre => !search || normalize(genreName(genre)).includes(search) || genre.includes(search))
      .sort((a, b) => this.titleOrder.compare(genreName(a), genreName(b)));
  }

  toggleGenre(list: string[], genre: string, opposite: string[]): void {
    const index = list.indexOf(genre);
    if (index >= 0) list.splice(index, 1);
    else {
      list.push(genre);
      const conflict = opposite.indexOf(genre);
      if (conflict >= 0) opposite.splice(conflict, 1);
    }
  }

  select(type: TraktKind, chart: TraktChart): void {
    if (type === this.type && chart === this.chart && !this.query.trim()) return;
    this.resetDrawForKind(type);
    this.type = type;
    this.chart = chart;
    this.query = '';
    if (type !== 'show') this.filters.status = '';
    this.search();
  }

  onSortChange(sort: string): void {
    this.filters.sort = sort;
    if (this.hasSearched && !this.filterError) this.search();
  }

  applyPreset(preset: TraktPreset): void {
    this.resetDrawForKind(preset.kind);
    this.type = preset.kind;
    this.chart = preset.chart;
    this.query = preset.query;
    this.filters = normalizeFilters(preset.filters, this.thisYear);
    this.includeGenreQuery = this.excludeGenreQuery = '';
    this.search();
  }

  removeChip(chip: FilterChip): void {
    chip.remove(this.filters);
    if (this.hasSearched) this.search();
  }

  clearFilters(): void {
    this.filters = defaultFilters();
    this.includeGenreQuery = this.excludeGenreQuery = '';
    if (this.hasSearched) this.search();
  }

  relaxFiltersAndSearch(): void {
    this.filters = defaultFilters();
    this.includeGenreQuery = this.excludeGenreQuery = '';
    this.search();
  }

  widenYearsAndSearch(): void {
    this.filters.from = Math.max(1870, this.thisYear - 9);
    this.filters.to = this.thisYear;
    this.search();
  }

  showDismissedAndSearch(): void {
    this.filters.hideDismissed = false;
    this.search();
  }

  resetAll(): void {
    this.resetDrawForKind('movie');
    this.type = 'movie';
    this.chart = 'popular';
    this.query = '';
    this.filters = defaultFilters();
    this.includeGenreQuery = this.excludeGenreQuery = '';
    this.search();
  }

  restoreLastSearch(): void {
    if (!this.lastSearch) return;
    this.applyConfig(this.lastSearch);
    this.search();
  }

  showMore(): void {
    if (this.loading || this.loadingMore || !this.more || !this.activeQuery) return;
    this.loadingMore = true;
    this.moreError = '';
    const { config, seed } = this.activeQuery;
    this.loadRequest({
      ...config, filters: toApiFilters(config.filters), limit: this.pageSize, offset: this.loadedCount, seed
    }, true);
  }

  search(options: { updateUrl?: boolean; persist?: boolean } = {}): void {
    if (this.filterError) {
      this.changeDetector.markForCheck();
      return;
    }
    this.request?.unsubscribe();
    this.request = undefined;
    this.loading = true;
    this.loadingMore = false;
    this.hasSearched = true;
    this.rateLimited = false;
    this.connectionRequired = false;
    this.error = '';
    this.moreError = '';
    this.warning = '';
    this.partial = false;
    this.items = [];
    this.total = 0;
    this.more = false;
    this.loadedCount = 0;
    const applied = this.appliedFilters();
    this.filters = normalizeFilters(applied, this.thisYear);
    if (this.type !== 'show') this.filters.status = '';
    const config: ExploreViewConfig = {
      kind: this.type, chart: this.chart, query: this.query.trim(),
      filters: normalizeFilters(this.filters, this.thisYear)
    };
    const seed = this.filters.sort === 'random' ? Math.floor(Math.random() * 2_147_483_647) : 0;
    this.activeQuery = { config, seed };
    if (options.persist !== false) this.persistLastSearch(config);
    if (options.updateUrl !== false) this.updateUrl(config);
    this.loadRequest({
      ...config, filters: toApiFilters(config.filters), limit: this.pageSize, offset: 0, seed
    }, false);
  }

  private appliedFilters(): TraktFilters {
    const filters = normalizeFilters(this.filters, this.thisYear);
    if (this.type !== 'show') filters.status = '';
    return filters;
  }

  private loadRequest(body: TraktExploreRequest, append: boolean): void {
    this.request = this.trakt.explore(body).pipe(timeout(100_000)).subscribe({
      next: response => {
        this.loading = false;
        this.loadingMore = false;
        const incoming = response.items || [];
        if (append) {
          const merged = new Map(this.items.map(item => [this.titleKey(item), item]));
          for (const item of incoming) merged.set(this.titleKey(item), item);
          this.items = [...merged.values()];
          this.loadedCount += incoming.length;
        } else {
          this.items = incoming;
          this.loadedCount = incoming.length;
          this.failedPosters.clear();
        }
        this.total = typeof response.total === 'number' ? response.total : this.items.length;
        this.more = response.more === true;
        this.partial = response.partial === true;
        this.warning = response.warning || '';
        this.updateLinks();
        this.changeDetector.markForCheck();
        if (!append) this.focusResults();
      },
      error: error => {
        this.loading = false;
        this.loadingMore = false;
        const message = error?.error?.message || 'No se pudieron cargar los títulos de Trakt.';
        if (append) {
          this.moreError = message;
        } else {
          this.rateLimited = error?.status === 429;
          this.connectionRequired = error?.status === 409;
          this.error = message;
        }
        this.changeDetector.markForCheck();
      }
    });
  }

  private focusResults(): void {
    setTimeout(() => this.resultsHeading()?.nativeElement.focus(), 0);
  }

  private currentConfig(): ExploreViewConfig {
    return {
      kind: this.type, chart: this.chart, query: this.query.trim(), filters: this.appliedFilters()
    };
  }

  private applyConfig(config: ExploreViewConfig): void {
    this.resetDrawForKind(config.kind);
    this.type = config.kind;
    this.chart = config.chart;
    this.query = config.query;
    this.filters = normalizeFilters(config.filters, this.thisYear);
    if (this.type !== 'show') this.filters.status = '';
    this.includeGenreQuery = this.excludeGenreQuery = '';
  }

  private resetDrawForKind(kind: TraktKind): void {
    if (this.type === kind) return;
    this.drawHistory = [];
    this.drawResult = undefined;
    this.drawMessage = '';
  }

  private updateUrl(config: ExploreViewConfig): void {
    const params: Record<string, string> = Object.fromEntries(new URLSearchParams(stateToQuery(config)));
    void this.router.navigate([], {
      relativeTo: this.route, queryParams: params, replaceUrl: true
    }).catch(() => undefined);
  }

  updateLinks(): void {
    this.links.clear();
    if (!this.catalog) return;
    const all = [
      ...this.items, ...this.compared, ...this.recommendations, ...this.relatedItems,
      ...(this.drawResult ? [this.drawResult] : [])
    ];
    const seen = new Set<string>();
    for (const title of all) {
      const key = this.titleKey(title);
      if (seen.has(key)) continue;
      seen.add(key);
      const target = title.local;
      if (!target) continue;
      const entry = this.catalog[target.category]?.[target.title];
      if (!entry) continue;
      const files = videoFiles(entry).filter(file => !/\b(?:sample|trailer|tráiler|teaser)\b/i.test(file.name));
      const sorted = files.map(file => ({
        file, episode: title.type === 'show' ? traktEpisode(file.name, file.relPath) : undefined
      })).sort((a, b) => (a.episode?.season ?? 100) - (b.episode?.season ?? 100) ||
        (a.episode?.episode ?? 1000) - (b.episode?.episode ?? 1000) ||
        this.titleOrder.compare(a.file.name, b.file.name));
      if (sorted[0]) this.links.set(key, videoLink(target.category, target.title, sorted[0].file));
    }
  }

  loadCatalog(): void {
    this.catalogError = false;
    this.catalogRequest?.unsubscribe();
    this.catalogRequest = this.video.getVideos().pipe(timeout(30_000)).subscribe({
      next: catalog => {
        this.catalog = catalog;
        this.updateLinks();
        this.changeDetector.markForCheck();
      },
      error: () => {
        this.catalogError = true;
        this.changeDetector.markForCheck();
      }
    });
  }

  showDetails(item: TraktDiscoveryTitle): void {
    this.selected = item;
    const dialog = this.detailDialog()?.nativeElement;
    if (dialog && !dialog.open) dialog.showModal();
  }

  backdropClose(event: MouseEvent, dialog: HTMLDialogElement): void {
    if (event.target === dialog) dialog.close();
  }

  isCompared(item: TraktDiscoveryTitle): boolean {
    return this.compared.some(entry => this.titleKey(entry) === this.titleKey(item));
  }

  toggleComparison(item: TraktDiscoveryTitle): void {
    if (this.isCompared(item)) {
      this.compared = this.compared.filter(entry => this.titleKey(entry) !== this.titleKey(item));
    } else if (this.compared.length < 3) {
      this.compared = [...this.compared, item];
    }
    this.syncComparison();
    this.updateLinks();
  }

  clearComparison(): void {
    this.compared = [];
    this.syncComparison();
  }

  isBestRating(item: TraktDiscoveryTitle): boolean {
    return this.compared.length > 1 && this.compareBestRating !== null && item.rating === this.compareBestRating;
  }

  private syncComparison(): void {
    try { localStorage.setItem(this.compareKey, JSON.stringify(this.compared)); }
    catch { /* El almacenamiento local no está disponible. */ }
  }

  private readCompare(): TraktDiscoveryTitle[] {
    try {
      const raw: unknown = JSON.parse(localStorage.getItem(this.compareKey) ?? '[]');
      if (!Array.isArray(raw)) return [];
      const items: TraktDiscoveryTitle[] = [];
      const seen = new Set<string>();
      for (const entry of raw) {
        const item = normalizeStoredTitle(entry);
        if (!item || seen.has(this.titleKey(item))) continue;
        seen.add(this.titleKey(item));
        items.push(item);
        if (items.length >= 3) break;
      }
      return items;
    } catch { return []; }
  }

  toggleWatchlist(item: TraktDiscoveryTitle): void {
    if (this.actionBusyKey) return;
    const key = this.titleKey(item);
    const removing = this.inWatchlist(item);
    this.actionBusyKey = key;
    this.actionMessage = '';
    this.actionRequest?.unsubscribe();
    this.actionRequest = this.trakt.watchlist(removing ? 'remove' : 'add', item).pipe(timeout(15_000)).subscribe({
      next: () => {
        this.actionBusyKey = null;
        this.setWatchlistLocally(item, !removing);
        this.actionMessage = removing
          ? '«' + item.title + '» quitado de tu watchlist de Trakt.'
          : '«' + item.title + '» añadido a tu watchlist de Trakt.';
        this.changeDetector.markForCheck();
      },
      error: error => {
        this.actionBusyKey = null;
        this.actionMessage = error?.error?.message || 'No se pudo actualizar tu watchlist de Trakt.';
        this.changeDetector.markForCheck();
      }
    });
  }

  dismissTitle(item: TraktDiscoveryTitle, dialog?: HTMLDialogElement): void {
    if (this.actionBusyKey) return;
    const key = this.titleKey(item);
    this.actionBusyKey = key;
    this.actionMessage = '';
    this.actionRequest?.unsubscribe();
    this.actionRequest = this.trakt.dismissTitle(item.type, item.id).pipe(timeout(15_000)).subscribe({
      next: () => {
        this.actionBusyKey = null;
        this.removeTitleLocally(item);
        this.refreshDismissalsAfterChange();
        if (dialog?.open) dialog.close();
        this.actionMessage = '«' + item.title + '» marcado como «No me interesa». Desmarca «Ocultar descartados» para volver a verlo.';
        this.changeDetector.markForCheck();
      },
      error: error => {
        this.actionBusyKey = null;
        this.actionMessage = error?.error?.message || 'No se pudo guardar el descarte.';
        this.changeDetector.markForCheck();
      }
    });
  }

  dismissRecommendation(item: TraktDiscoveryTitle, dialog?: HTMLDialogElement): void {
    this.dismissTitle(item, dialog);
  }

  private setWatchlistLocally(item: TraktDiscoveryTitle, value: boolean): void {
    const key = this.titleKey(item);
    const apply = (entry: TraktDiscoveryTitle): TraktDiscoveryTitle => this.titleKey(entry) === key
      ? {
        ...entry,
        personal: { watched: entry.personal?.watched ?? false, inWatchlist: value }
      }
      : entry;
    this.items = this.items.map(apply);
    this.recommendations = this.recommendations.map(apply);
    this.relatedItems = this.relatedItems.map(apply);
    if (this.drawResult && this.titleKey(this.drawResult) === key) this.drawResult = apply(this.drawResult);
    const compared = this.compared.map(apply);
    const changed = compared.some((entry, index) => entry !== this.compared[index]);
    if (changed) {
      this.compared = compared;
      this.syncComparison();
    }
  }

  private removeTitleLocally(item: TraktDiscoveryTitle): void {
    const key = this.titleKey(item);
    const before = this.items.length;
    this.items = this.items.filter(entry => this.titleKey(entry) !== key);
    if (before !== this.items.length) this.total = Math.max(0, this.total - (before - this.items.length));
    this.recommendations = this.recommendations.filter(entry => this.titleKey(entry) !== key);
    this.relatedItems = this.relatedItems.filter(entry => this.titleKey(entry) !== key);
    if (this.compared.some(entry => this.titleKey(entry) === key)) {
      this.compared = this.compared.filter(entry => this.titleKey(entry) !== key);
      this.syncComparison();
    }
    if (this.drawResult && this.titleKey(this.drawResult) === key) this.drawResult = undefined;
    if (this.relatedFor && this.titleKey(this.relatedFor) === key) this.clearRelated();
    if (this.selected && this.titleKey(this.selected) === key) this.selected = undefined;
    this.dismissals = this.dismissals.filter(entry => this.titleKey(entry) !== key);
  }

  changeDrawUseFilters(useFilters: boolean): void {
    this.drawUseFilters = useFilters;
    this.resetDrawHistory();
    this.drawMessage = '';
  }

  resetDrawHistory(): void {
    this.drawHistory = [];
    this.drawMessage = '';
  }

  drawRandom(): void {
    if (this.drawLoading) return;
    this.drawMessage = '';
    if (this.drawUseFilters && this.filterError) {
      this.drawMessage = this.filterError;
      return;
    }
    const filters = this.drawUseFilters
      ? this.appliedFilters()
      : normalizeFilters({ from: Math.max(1870, this.thisYear - 2), to: this.thisYear }, this.thisYear);
    const config: ExploreViewConfig = this.drawUseFilters
      ? { kind: this.type, chart: this.chart, query: this.query.trim(), filters }
      : { kind: this.type, chart: 'popular', query: '', filters };
    this.drawLoading = true;
    this.drawRequest?.unsubscribe();
    this.drawRequest = this.trakt.explore({
      ...config, filters: toApiFilters(filters), draw: true, weighted: this.drawWeighted,
      excludeIds: this.drawHistory.slice(-500),
      previousId: this.drawResult?.type === config.kind ? this.drawResult.id : 0
    }).pipe(timeout(100_000)).subscribe({
      next: response => {
        const [item] = response.items || [];
        this.drawCount = typeof response.count === 'number' ? response.count : 0;
        this.drawResult = item;
        const messages: string[] = [];
        if (response.warning) messages.push(response.warning);
        else if (response.partial) messages.push('El catálogo disponible era parcial; el sorteo puede no incluir todos los títulos.');
        if (item) {
          const id = item.id;
          if (response.reset) {
            this.drawHistory = [id];
            messages.push('Ya habían salido todos los títulos elegibles; se reinició el historial del sorteo.');
          } else {
            this.drawHistory = [...this.drawHistory.filter(entry => entry !== id), id].slice(-500);
          }
        } else {
          messages.push('No hay títulos que cumplan estas reglas.');
        }
        this.drawMessage = messages.join(' ');
        this.drawLoading = false;
        this.updateLinks();
        this.changeDetector.markForCheck();
      },
      error: error => {
        this.drawResult = undefined;
        this.drawLoading = false;
        this.drawMessage = error?.error?.message || 'No se pudo completar el sorteo.';
        this.changeDetector.markForCheck();
      }
    });
  }

  saveDrawResult(): void {
    if (!this.drawResult || this.drawSaving || this.inWatchlist(this.drawResult)) return;
    const result = this.drawResult;
    this.drawSaving = true;
    this.drawMessage = '';
    this.drawSaveRequest?.unsubscribe();
    this.drawSaveRequest = this.trakt.watchlist('add', result).pipe(timeout(15_000)).subscribe({
      next: () => {
        this.drawSaving = false;
        this.setWatchlistLocally(result, true);
        this.drawMessage = '«' + result.title + '» añadido a tu watchlist de Trakt.';
        this.changeDetector.markForCheck();
      },
      error: error => {
        this.drawSaving = false;
        this.drawMessage = error?.error?.message || 'No se pudo añadir a tu watchlist de Trakt.';
        this.changeDetector.markForCheck();
      }
    });
  }

  loadRecommendations(force = false): void {
    if (this.recommendedLoading || (!force && this.recommendedLoaded)) return;
    this.recommendedLoading = true;
    this.recommendedError = '';
    this.recommendedConnectionRequired = false;
    this.recommendRequest?.unsubscribe();
    this.recommendRequest = this.trakt.forYou().pipe(timeout(60_000)).subscribe({
      next: data => {
        this.recommendations = data.items || [];
        this.recommendedIncomplete = data.incomplete === true;
        this.recommendedLoaded = true;
        this.recommendedLoading = false;
        this.updateLinks();
        this.changeDetector.markForCheck();
      },
      error: error => {
        this.recommendedLoading = false;
        this.recommendedConnectionRequired = error?.status === 409;
        this.recommendedError = error?.error?.message || (error?.status === 409
          ? 'Vincula tu cuenta de Trakt en Seguimiento para ver recomendaciones.'
          : 'No se pudieron cargar las recomendaciones.');
        this.changeDetector.markForCheck();
      }
    });
  }

  moreLike(item: TraktDiscoveryTitle, dialog?: HTMLDialogElement): void {
    if (dialog?.open) dialog.close();
    this.relatedFor = item;
    this.relatedItems = [];
    this.relatedError = '';
    this.relatedLoading = true;
    this.relatedRequest?.unsubscribe();
    this.relatedRequest = this.trakt.related(item.type, item.id).pipe(timeout(30_000)).subscribe({
      next: ({ items }) => {
        if (this.relatedFor !== item) return;
        this.relatedItems = items || [];
        this.relatedLoading = false;
        this.updateLinks();
        this.changeDetector.markForCheck();
      },
      error: error => {
        if (this.relatedFor !== item) return;
        this.relatedLoading = false;
        this.relatedError = error?.error?.message || 'No se pudieron cargar títulos relacionados.';
        this.changeDetector.markForCheck();
      }
    });
  }

  clearRelated(): void {
    this.relatedRequest?.unsubscribe();
    this.relatedFor = undefined;
    this.relatedItems = [];
    this.relatedError = '';
    this.relatedLoading = false;
  }

  private refreshDismissalsAfterChange(): void {
    this.dismissalsRequest?.unsubscribe();
    this.dismissalsLoading = false;
    this.dismissalsLoaded = false;
    this.dismissals = [];
    this.dismissalsNext = null;
    this.dismissalsError = '';
    if (this.panels['dismissed']) this.loadDismissals();
  }

  loadDismissals(reset = true): void {
    if (this.dismissalsLoading || (reset && this.dismissalsLoaded)) return;
    this.dismissalsRequest?.unsubscribe();
    if (reset) {
      this.dismissals = [];
      this.dismissalsNext = null;
      this.dismissalsLoaded = false;
    }
    this.dismissalsLoading = true;
    this.dismissalsError = '';
    this.dismissalsRequest = this.trakt.dismissals(this.dismissalsType, reset ? 0 : this.dismissalsNext ?? 0)
      .pipe(timeout(20_000)).subscribe({
        next: ({ items, next }) => {
          const merged = new Map(this.dismissals.map(item => [this.titleKey(item), item]));
          for (const item of items || []) merged.set(this.titleKey(item), item);
          this.dismissals = [...merged.values()];
          this.dismissalsNext = next;
          this.dismissalsLoading = false;
          this.dismissalsLoaded = true;
          this.changeDetector.markForCheck();
        },
        error: error => {
          this.dismissalsLoading = false;
          this.dismissalsError = error?.error?.message || 'No se pudieron cargar los títulos descartados.';
          this.changeDetector.markForCheck();
        }
      });
  }

  changeDismissalsType(type: TraktKind): void {
    if (type === this.dismissalsType) return;
    this.dismissalsType = type;
    this.dismissalsLoaded = false;
    this.loadDismissals(true);
  }

  restoreDismissal(item: TraktDismissalItem): void {
    if (this.actionBusyKey) return;
    const key = this.titleKey(item);
    this.actionBusyKey = key;
    this.actionMessage = '';
    this.actionRequest?.unsubscribe();
    this.actionRequest = this.trakt.restoreTitle(item.type, item.id).pipe(timeout(15_000)).subscribe({
      next: () => {
        this.actionBusyKey = null;
        this.dismissals = this.dismissals.filter(entry => this.titleKey(entry) !== key);
        this.actionMessage = '«' + item.title + '» volverá a aparecer en tus resultados y recomendaciones.';
        this.changeDetector.markForCheck();
      },
      error: error => {
        this.actionBusyKey = null;
        this.actionMessage = error?.error?.message || 'No se pudo restaurar el título.';
        this.changeDetector.markForCheck();
      }
    });
  }

  private sanitizeViews(raw: unknown): SavedView[] { return sanitizeViews(raw, this.thisYear); }

  private readViews(): SavedView[] {
    try { return this.sanitizeViews(JSON.parse(localStorage.getItem(this.viewsKey) ?? '[]')); }
    catch { return []; }
  }

  private cacheViews(views: SavedView[]): void {
    try { localStorage.setItem(this.viewsKey, JSON.stringify(views)); }
    catch { /* El almacenamiento local no está disponible. */ }
  }

  private loadViews(): void {
    this.viewsLoading = true;
    this.viewsRequest?.unsubscribe();
    this.viewsRequest = this.trakt.views().pipe(timeout(15_000)).subscribe({
      next: ({ views }) => {
        this.viewsLoading = false;
        const remote = this.sanitizeViews(views);
        if (!remote.length && this.saved.length) {
          this.migrateLocalViews(this.saved);
        } else {
          this.saved = remote;
          this.cacheViews(remote);
          this.applyRemoteDefaultIfPristine();
        }
        this.changeDetector.markForCheck();
      },
      error: () => {
        this.viewsLoading = false;
        this.viewMessage = 'No se pudieron sincronizar las vistas con tu cuenta; se muestran las guardadas en este navegador.';
        this.changeDetector.markForCheck();
      }
    });
  }

  private migrateLocalViews(local: SavedView[]): void {
    this.viewBusy = true;
    this.viewMutationRequest?.unsubscribe();
    this.viewMutationRequest = from(local).pipe(
      concatMap(view => this.trakt.saveView(view.name, view.config, view.isDefault)),
      toArray(), timeout(30_000)
    ).subscribe({
      next: responses => {
        this.viewBusy = false;
        const latest = responses.at(-1);
        this.saved = latest ? this.sanitizeViews(latest.views) : local;
        this.cacheViews(this.saved);
        this.viewMessage = 'Se sincronizaron tus vistas guardadas con tu cuenta.';
        this.changeDetector.markForCheck();
      },
      error: () => {
        this.viewBusy = false;
        this.cacheViews(local);
        this.viewMessage = 'No se pudieron sincronizar las vistas; se conservan en este navegador.';
        this.changeDetector.markForCheck();
      }
    });
  }

  private applyRemoteDefaultIfPristine(): void {
    if (this.initialFromUrl || this.appliedDefaultView || !this.hasSearched) return;
    const view = this.saved.find(entry => entry.isDefault);
    if (!view || stateToQuery(this.currentConfig()) !== this.pristineQuery) return;
    this.appliedDefaultView = true;
    this.applyConfig(view.config);
    this.search({ updateUrl: false, persist: false });
  }

  saveView(): void {
    if (this.viewBusy) return;
    const name = sanitizeViewName(this.viewName);
    if (!name) {
      this.viewMessage = 'Introduce un nombre de hasta 60 caracteres sin barras.';
      return;
    }
    if (this.saved.some(view => view.name.toLowerCase() === name.toLowerCase())) {
      this.viewMessage = 'Ya existe una vista con ese nombre.';
      return;
    }
    if (this.saved.length >= MAX_VIEWS) {
      this.viewMessage = 'Puedes guardar hasta ' + MAX_VIEWS + ' vistas.';
      return;
    }
    if (this.filterError) {
      this.viewMessage = this.filterError;
      return;
    }
    const config = this.currentConfig();
    const makeDefault = this.saveAsDefault;
    const fallback: SavedView[] = [
      ...this.saved.map(view => ({ ...view, isDefault: makeDefault ? false : view.isDefault })),
      { name, config, isDefault: makeDefault }
    ];
    this.viewName = '';
    this.saveAsDefault = false;
    this.mutateViews(this.trakt.saveView(name, config, makeDefault), fallback, 'Vista guardada.');
  }

  openView(view: SavedView): void {
    this.applyConfig(view.config);
    this.search();
  }

  overwriteView(view: SavedView): void {
    if (this.viewBusy) return;
    if (this.filterError) {
      this.viewMessage = this.filterError;
      return;
    }
    const config = this.currentConfig();
    const fallback = this.saved.map(entry => entry === view ? { ...entry, config } : entry);
    this.mutateViews(this.trakt.saveView(view.name, config, view.isDefault), fallback,
      'Vista «' + view.name + '» actualizada.');
  }

  deleteView(view: SavedView): void {
    if (this.viewBusy) return;
    const fallback = this.saved.filter(entry => entry !== view);
    this.mutateViews(this.trakt.deleteView(view.name), fallback, 'Vista eliminada.');
  }

  duplicateView(view: SavedView): void {
    if (this.viewBusy) return;
    if (this.saved.length >= MAX_VIEWS) {
      this.viewMessage = 'Puedes guardar hasta ' + MAX_VIEWS + ' vistas.';
      return;
    }
    const used = new Set(this.saved.map(entry => entry.name.toLowerCase()));
    const base = view.name + ' (copia)';
    let name = '';
    for (let index = 1; index < 1000; index++) {
      const suffix = index === 1 ? '' : ' (' + index + ')';
      const candidate = base.slice(0, 60 - suffix.length).trimEnd() + suffix;
      if (!used.has(candidate.toLowerCase())) { name = candidate; break; }
    }
    if (!name) {
      this.viewMessage = 'No se pudo encontrar un nombre libre para la copia.';
      return;
    }
    const copy: SavedView = { name, config: view.config, isDefault: false };
    this.mutateViews(this.trakt.saveView(name, copy.config, false), [...this.saved, copy],
      'Vista duplicada como «' + name + '».');
  }

  toggleDefault(view: SavedView): void {
    if (this.viewBusy) return;
    if (view.isDefault) {
      const fallback = this.saved.map(entry => ({ ...entry, isDefault: false }));
      this.mutateViews(this.trakt.saveView(view.name, view.config, false), fallback,
        'Vista predeterminada desmarcada.');
    } else {
      const fallback = this.saved.map(entry => ({ ...entry, isDefault: entry === view }));
      this.mutateViews(this.trakt.setDefaultView(view.name), fallback,
        '«' + view.name + '» será la vista predeterminada.');
    }
  }

  startRename(view: SavedView): void {
    this.renamingView = view.name;
    this.renameValue = view.name;
  }

  cancelRename(): void {
    this.renamingView = null;
    this.renameValue = '';
  }

  confirmRename(view: SavedView): void {
    if (this.viewBusy) return;
    const to = sanitizeViewName(this.renameValue);
    if (!to) {
      this.viewMessage = 'Introduce un nombre de hasta 60 caracteres sin barras.';
      return;
    }
    if (to.toLowerCase() === view.name.toLowerCase()) {
      this.cancelRename();
      return;
    }
    if (this.saved.some(entry => entry.name.toLowerCase() === to.toLowerCase())) {
      this.viewMessage = 'Ya existe una vista con ese nombre.';
      return;
    }
    const fallback = this.saved.map(entry => entry === view ? { ...entry, name: to } : entry);
    this.cancelRename();
    this.mutateViews(this.trakt.renameView(view.name, to), fallback, 'Vista renombrada.');
  }

  private mutateViews(request$: Observable<{ views: TraktViewDto[] }>, fallback: SavedView[],
                       successMessage: string): void {
    this.viewMutationRequest?.unsubscribe();
    const previous = this.saved;
    this.viewBusy = true;
    this.viewMessage = '';
    this.saved = fallback;
    this.cacheViews(fallback);
    this.changeDetector.markForCheck();
    this.viewMutationRequest = request$.pipe(timeout(20_000)).subscribe({
      next: ({ views }) => {
        this.viewBusy = false;
        this.saved = this.sanitizeViews(views);
        this.cacheViews(this.saved);
        this.viewMessage = successMessage;
        this.changeDetector.markForCheck();
      },
      error: error => {
        this.viewBusy = false;
        if ([400, 404, 409].includes(error?.status)) {
          this.saved = previous;
          this.cacheViews(previous);
          this.viewMessage = error?.error?.message || 'No se pudo guardar la vista.';
        } else {
          this.viewMessage = successMessage + ' (solo en este navegador: no se pudo conectar con el servidor).';
        }
        this.changeDetector.markForCheck();
      }
    });
  }

  exportViews(): void {
    if (!this.saved.length) {
      this.viewMessage = 'No hay vistas que exportar.';
      return;
    }
    const payload = JSON.stringify({
      version: 1, exportedAt: new Date().toISOString(),
      views: this.saved.map(view => ({ name: view.name, config: view.config, isDefault: view.isDefault }))
    }, null, 2);
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'nehli-vistas-cine-series.json';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
    this.viewMessage = 'Vistas exportadas.';
  }

  async importViews(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file || this.viewBusy) return;
    if (file.size > 512_000) {
      this.viewMessage = 'El archivo es demasiado grande para contener vistas de Explorar.';
      return;
    }
    let raw: unknown;
    try { raw = JSON.parse(await file.text()); }
    catch {
      this.viewMessage = 'El archivo no contiene JSON válido.';
      return;
    }
    const list = Array.isArray(raw) ? raw
      : raw && typeof raw === 'object' ? (raw as Record<string, unknown>)['views'] : null;
    const imported = this.sanitizeViews(list);
    if (!imported.length) {
      this.viewMessage = 'No se encontraron vistas válidas en el archivo.';
      return;
    }
    const existing = new Set(this.saved.map(view => view.name.toLowerCase()));
    let hasDefault = this.saved.some(view => view.isDefault);
    const added: SavedView[] = [];
    let skipped = 0;
    for (const view of imported) {
      if (this.saved.length + added.length >= MAX_VIEWS || existing.has(view.name.toLowerCase())) {
        skipped++;
        continue;
      }
      existing.add(view.name.toLowerCase());
      const isDefault = view.isDefault && !hasDefault;
      if (isDefault) hasDefault = true;
      added.push({ ...view, isDefault });
    }
    if (!added.length) {
      this.viewMessage = 'Las vistas del archivo ya existen o has alcanzado el límite de ' + MAX_VIEWS + '.';
      return;
    }
    const previous = this.saved;
    const fallback = [...this.saved, ...added];
    this.viewBusy = true;
    this.viewMessage = '';
    this.saved = fallback;
    this.cacheViews(fallback);
    this.changeDetector.markForCheck();
    this.viewMutationRequest?.unsubscribe();
    this.viewMutationRequest = from(added).pipe(
      concatMap(view => this.trakt.saveView(view.name, view.config, view.isDefault)),
      toArray(), timeout(30_000)
    ).subscribe({
      next: responses => {
        this.viewBusy = false;
        const latest = responses.at(-1);
        this.saved = latest ? this.sanitizeViews(latest.views) : fallback;
        this.cacheViews(this.saved);
        this.viewMessage = 'Vistas importadas: ' + added.length + (skipped ? ' · omitidas: ' + skipped : '');
        this.changeDetector.markForCheck();
      },
      error: error => {
        this.viewBusy = false;
        if ([400, 404, 409].includes(error?.status)) {
          this.saved = previous;
          this.cacheViews(previous);
          this.viewMessage = error?.error?.message || 'No se pudieron importar las vistas.';
        } else {
          this.viewMessage = 'Vistas importadas solo en este navegador: no se pudo conectar con el servidor.';
        }
        this.changeDetector.markForCheck();
      }
    });
  }

  private menuDetails(): HTMLDetailsElement[] {
    return Array.from(this.host.nativeElement.querySelectorAll<HTMLDetailsElement>(
      'details.choice-menu[open], details.cinema-draw[open], details.explorer-advanced[open], ' +
      'details.saved-views[open], details.recommended[open], details.dismissed-panel[open]'
    ));
  }

  @HostListener('document:click', ['$event'])
  closeMenusFromOutside(event: MouseEvent): void {
    const target = event.target;
    if (!(target instanceof Node)) return;
    for (const menu of this.menuDetails()) {
      if (!menu.contains(target)) menu.open = false;
    }
  }

  @HostListener('document:keydown.escape', ['$event'])
  closeMenusWithEscape(event: Event): void {
    const target = event.target;
    if (target instanceof Element && target.closest('dialog[open]')) return;
    const open = this.menuDetails();
    if (!open.length) return;
    const active = document.activeElement;
    const current = open.find(menu => active instanceof Node && menu.contains(active)) ?? open[open.length - 1];
    current.open = false;
    current.querySelector('summary')?.focus();
  }

  private persistLastSearch(config: ExploreViewConfig): void {
    this.lastSearch = config;
    try { localStorage.setItem(this.lastSearchKey, JSON.stringify(config)); }
    catch { /* El almacenamiento local no está disponible. */ }
  }

  private readLastSearch(): ExploreViewConfig | null {
    try {
      const raw: unknown = JSON.parse(localStorage.getItem(this.lastSearchKey) ?? 'null');
      return sanitizeView({ name: 'última', config: raw }, this.thisYear)?.config ?? null;
    } catch { return null; }
  }
}

function normalizeStoredTitle(value: unknown): TraktDiscoveryTitle | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const data = value as Record<string, unknown>;
  const id = data['id'];
  const type = data['type'];
  const title = data['title'];
  if (!Number.isInteger(id) || (id as number) <= 0 || !['movie', 'show'].includes(type as string) ||
      typeof title !== 'string' || !title.trim()) return null;
  const numberOrNull = (input: unknown): number | null =>
    typeof input === 'number' && Number.isFinite(input) ? input : null;
  const stringOrNull = (input: unknown): string | null => typeof input === 'string' ? input : null;
  const genres = Array.isArray(data['genres'])
    ? data['genres'].filter((genre): genre is string => typeof genre === 'string') : [];
  const localRaw = data['local'];
  const local = localRaw && typeof localRaw === 'object' &&
    typeof (localRaw as Record<string, unknown>)['category'] === 'string' &&
    typeof (localRaw as Record<string, unknown>)['title'] === 'string'
    ? {
      category: (localRaw as Record<string, unknown>)['category'] as string,
      title: (localRaw as Record<string, unknown>)['title'] as string
    } : undefined;
  const personalRaw = data['personal'];
  const personal = personalRaw && typeof personalRaw === 'object'
    ? {
      watched: (personalRaw as Record<string, unknown>)['watched'] === true,
      inWatchlist: (personalRaw as Record<string, unknown>)['inWatchlist'] === true
    } : undefined;
  return {
    id: id as number, type: type as TraktKind, title: title.trim(),
    year: numberOrNull(data['year']), overview: typeof data['overview'] === 'string' ? data['overview'] : '',
    rating: numberOrNull(data['rating']), runtime: numberOrNull(data['runtime']),
    poster: stringOrNull(data['poster']), genres, status: stringOrNull(data['status']),
    votes: numberOrNull(data['votes']), certification: stringOrNull(data['certification']),
    language: stringOrNull(data['language']), country: stringOrNull(data['country']),
    network: stringOrNull(data['network']), released: stringOrNull(data['released']),
    firstAired: stringOrNull(data['firstAired']), inLibrary: data['inLibrary'] === true,
    ...(numberOrNull(data['rank']) !== null && { rank: numberOrNull(data['rank']) as number }),
    ...(local && { local }), ...(personal && { personal })
  };
}
