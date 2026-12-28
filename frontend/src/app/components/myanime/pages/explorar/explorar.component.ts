import { DecimalPipe } from '@angular/common';
import { ChangeDetectorRef, Component, ElementRef, HostListener, OnDestroy, OnInit, inject, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Observable, Subscription, concatMap, from, timeout, toArray } from 'rxjs';
import { videoLink } from 'src/app/interfaces/catalog-navigation';
import { LoginService } from 'src/app/services/login.service';
import {
  AnimeRecommendation, AnimeStatus, AnimeView, HiddenAnime, MalAnime, MalService, animeFormats, animeStatuses
} from 'src/app/services/mal.service';
import { AnimeCard } from 'src/app/services/myanime.service';
import { animeTagGroups } from './anime-tag-groups';
import {
  AIRING_OPTIONS, DRAW_SOURCES, DRAW_SOURCES as drawSources, Filters, FilterChip, LIST_OPTIONS, MAX_VIEWS, MAX_YEARS,
  Preset, RATING_OPTIONS, SEASON_OPTIONS, SORT_OPTIONS, SOURCE_OPTIONS, STATUS_IDS, SavedView,
  activeChips as buildFilterChips, defaultFilters, filterYearError, filtersToQuery, normalizeFilters, optionName,
  presets as explorePresets, queryToFilters, toApiFilters
} from './explorar-filters';
import { AnimeDiscoveryComponent } from '../../components/anime-discovery/anime-discovery.component';
import { AnimePreview } from '../../components/anime-detail/anime-detail.component';
import { TarjetasComponent } from '../../components/tarjetas/tarjetas.component';
import { broadcastLabel } from '../../anime-broadcast';

type RecommendationCard = AnimeRecommendation & { sequel?: boolean; trackingStatus?: string };

@Component({
  selector: 'app-explorar-anime',
  imports: [DecimalPipe, FormsModule, RouterLink, AnimeDiscoveryComponent, TarjetasComponent],
  templateUrl: './explorar.component.html',
  styleUrls: ['../anime-page.css', '../anime-filter-choices.css', './explorar.component.css']
})
export class ExplorarComponent implements OnInit, OnDestroy {
  private readonly changeDetector = inject(ChangeDetectorRef);
  private readonly mal = inject(MalService);
  private readonly login = inject(LoginService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly userKey = String(this.login.accountId ?? this.login.username ?? '');
  private readonly viewsKey = 'nehli-anime-views:' + this.userKey;
  private readonly lastSearchKey = 'nehli-anime-last-search:' + this.userKey;
  private readonly compareKey = 'nehli-anime-compare:' + this.userKey;
  private readonly panelsKey = 'nehli-anime-panels:' + this.userKey;
  private readonly recommendCacheKey = 'nehli-anime-for-you:' + this.userKey;
  private readonly tagNames = new Map<number, string>(animeTagGroups.flatMap(group => group.tags)
    .map(tag => [tag.id, tag.name] as const));
  private readonly formatNames = new Map<string, string>(animeFormats.map(format => [format.id, format.name] as const));
  private request?: Subscription;
  private drawRequest?: Subscription;
  private drawSaveRequest?: Subscription;
  private actionRequest?: Subscription;
  private viewsRequest?: Subscription;
  private viewMutationRequest?: Subscription;
  private recommendRequest?: Subscription;
  private relatedRequest?: Subscription;
  private dismissalsRequest?: Subscription;
  private activeQuery?: { filters: Filters; seed: number };
  private loadedCount = 0;
  private defaultApplied = false;
  private readonly defaultStudios = ['MAPPA', 'Madhouse', 'Production I.G', 'ufotable', 'WIT Studio', 'Studio Ghibli',
    'Toei Animation', 'Sunrise', 'BONES', 'A-1 Pictures', 'Kyoto Animation', 'Shaft', 'TRIGGER', 'J.C.Staff',
    'CloverWorks', 'Pierrot', 'David Production', 'Science SARU', 'White Fox', 'Orange', 'P.A. Works',
    'TMS Entertainment', 'OLM', 'Studio Deen', 'Nippon Animation', 'Tatsunoko Production', 'Gainax', 'Khara'];
  readonly resultsHeading = viewChild<ElementRef<HTMLElement>>('resultsHeading');

  readonly thisYear = new Date().getFullYear();
  readonly maxYears = MAX_YEARS;
  readonly maxViews = MAX_VIEWS;
  readonly pageSize = 24;
  readonly formats = animeFormats;
  readonly tagGroups = animeTagGroups;
  readonly tags = animeTagGroups.flatMap(group => group.tags);
  readonly sortOptions = SORT_OPTIONS;
  readonly airingOptions = AIRING_OPTIONS;
  readonly seasonOptions = SEASON_OPTIONS;
  readonly sourceOptions = SOURCE_OPTIONS;
  readonly ratingOptions = RATING_OPTIONS;
  readonly listOptions = LIST_OPTIONS;
  readonly drawSources = DRAW_SOURCES;
  readonly broadcastLabel = broadcastLabel;
  readonly videoLink = videoLink;
  readonly discovery = viewChild.required<AnimeDiscoveryComponent>('discovery');
  readonly relatedHeading = viewChild<ElementRef<HTMLElement>>('relatedHeading');
  readonly presets = explorePresets(this.thisYear);
  readonly airingLabels: Record<string, string> = {
    finished_airing: 'Terminada', currently_airing: 'En emisión', not_yet_aired: 'Aún sin estrenar'
  };
  readonly statusLabels = new Map(animeStatuses.map(status => [status.id, status.label] as const));

  filters: Filters = defaultFilters(this.thisYear);
  includeTagQuery = '';
  excludeTagQuery = '';
  hasSearched = false;
  loading = false;
  loadingMore = false;
  rateLimited = false;
  error = '';
  warning = '';
  partial = false;
  results: AnimeCard[] = [];
  total = 0;
  more = false;
  lastSearch: Filters | null = null;
  compared: AnimeCard[] = [];
  compareIds: number[] = [];
  actionBusyId: number | null = null;
  actionMessage = '';
  copyMessage = '';
  panels: Record<string, boolean> = {};

  viewName = '';
  saveAsDefault = false;
  viewMessage = '';
  viewsLoading = false;
  viewBusy = false;
  saved: SavedView[] = [];
  renamingView: string | null = null;
  renameValue = '';

  drawSource = 'plan_to_watch';
  drawUseFilters = false;
  drawWeighted = false;
  drawLoading = false;
  drawMessage = '';
  drawResult?: AnimeCard;
  drawCount = 0;
  drawHistory: number[] = [];
  drawSaving = false;

  recommendations: RecommendationCard[] = [];
  recommendedLoading = false;
  recommendedLoaded = false;
  recommendedIncomplete = false;
  recommendedError = '';

  relatedFor?: AnimeCard;
  relatedItems: AnimeCard[] = [];
  relatedLoading = false;
  relatedError = '';

  dismissals: HiddenAnime[] = [];
  dismissalsNext: number | null = null;
  dismissalsLoading = false;
  dismissalsLoaded = false;
  dismissalsError = '';

  get count(): number { return this.total; }

  get canRestoreLastSearch(): boolean {
    if (!this.lastSearch) return false;
    return filtersToQuery(this.lastSearch, this.thisYear)
      !== filtersToQuery(normalizeFilters(this.filters, this.thisYear), this.thisYear);
  }

  get yearError(): string {
    return filterYearError(this.filters, this.thisYear);
  }

  get rangeError(): string {
    const { minEpisodes, maxEpisodes, minScore, maxScore, minMembers, maxMembers } = this.filters;
    if (minEpisodes !== null && maxEpisodes !== null && minEpisodes > maxEpisodes) {
      return 'El mínimo de episodios no puede superar el máximo.';
    }
    if (minScore !== null && maxScore !== null && minScore > maxScore) {
      return 'La nota mínima no puede superar la nota máxima.';
    }
    if (minMembers !== null && maxMembers !== null && minMembers > maxMembers) {
      return 'El mínimo de miembros no puede superar el máximo.';
    }
    return '';
  }

  get advancedFilterCount(): number {
    const { match, include, formats, excludeFormats, minEpisodes, maxEpisodes, maxMinutes, minScore, maxScore,
      minMembers, maxMembers, airing, season, source, rating, list } = this.filters;
    return [include.length > 1 && match === 'any', formats.length, excludeFormats.length, minEpisodes !== null,
      maxEpisodes !== null, maxMinutes !== null, minScore !== null, maxScore !== null, minMembers !== null,
      maxMembers !== null, !!airing, !!season, !!source, !!rating, !!list].filter(Boolean).length;
  }

  get activeChips(): FilterChip[] {
    return buildFilterChips(this.filters, this.thisYear, this.tagNames, this.formatNames);
  }

  get activePresetId(): string {
    const current = filtersToQuery(normalizeFilters(this.filters, this.thisYear), this.thisYear);
    return this.presets.find(preset => filtersToQuery(preset.filters, this.thisYear) === current)?.id ?? '';
  }

  get studioSuggestions(): string[] {
    const names = new Set(this.defaultStudios);
    for (const item of [...this.results, ...this.compared]) {
      for (const studio of item.studios ?? []) if (studio) names.add(studio);
    }
    for (const studio of this.drawResult?.studios ?? []) if (studio) names.add(studio);
    return [...names].sort((a, b) => a.localeCompare(b, 'es'));
  }

  ngOnInit(): void {
    const initial = queryToFilters(this.route.snapshot.queryParamMap.toString(), this.thisYear);
    this.lastSearch = this.readLastSearch();
    this.compared = this.readCompare();
    this.compareIds = this.compared.map(item => item.id);
    this.saved = this.readViews();
    this.panels = this.readPanels();
    if (initial) {
      this.defaultApplied = true;
      this.filters = initial;
    } else {
      const cachedDefault = this.saved.find(entry => entry.isDefault);
      if (cachedDefault) {
        this.defaultApplied = true;
        this.filters = normalizeFilters(cachedDefault.filters, this.thisYear);
      }
    }
    this.search({ updateUrl: false, persist: false });
    this.hydrateRecommendations();
    if (this.panels['recommended'] && !this.recommendedLoaded) this.loadRecommendations();
    if (this.panels['dismissed']) this.loadDismissals();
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
      const raw = JSON.parse(localStorage.getItem(this.panelsKey) ?? '{}');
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

  trackingOf(item: { trackingStatus?: string; tracking?: { status?: string } | null }): string {
    return item.trackingStatus ?? item.tracking?.status ?? '';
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

  toggle<T>(values: T[], value: T, opposite?: T[]): void {
    const index = values.indexOf(value);
    if (index >= 0) values.splice(index, 1);
    else {
      values.push(value);
      const conflict = opposite?.indexOf(value) ?? -1;
      if (conflict >= 0) opposite?.splice(conflict, 1);
    }
  }

  selectionNames(selected: readonly (string | number)[], options: readonly { id: string | number; name: string }[],
                 fallback: string): string {
    return options.filter(option => selected.includes(option.id)).map(option => option.name).join(', ') || fallback;
  }

  formatLabel(format?: string): string {
    return format ? this.formatNames.get(format) ?? format : 'Sin datos';
  }

  trackingLabel(status?: string | null): string {
    return status ? this.statusLabels.get(status as AnimeStatus) ?? status : 'Sin datos';
  }

  sortLabel(sort: string): string {
    return optionName(SORT_OPTIONS, sort, 'Popularidad');
  }

  seasonLabel(season?: string): string {
    return optionName(SEASON_OPTIONS, season || '', 'Sin datos');
  }

  sourceLabel(source?: string): string {
    return optionName(SOURCE_OPTIONS, source || '', 'Sin datos');
  }

  ratingLabel(rating?: string): string {
    return optionName(RATING_OPTIONS, rating || '', 'Sin datos');
  }

  isStatusDrawSource(source: string): boolean {
    return (STATUS_IDS as readonly string[]).includes(source);
  }

  drawSourceLabel(source: string): string {
    return optionName(DRAW_SOURCES, source, 'Mi lista de MAL');
  }

  duration(item: AnimeCard): string {
    if (!item.episodes || !item.episodeDuration) return 'Sin datos';
    const minutes = Math.round(item.episodes * item.episodeDuration / 60);
    const hours = Math.floor(minutes / 60);
    return hours ? hours + ' h ' + minutes % 60 + ' min' : minutes + ' min';
  }

  clear(): void {
    this.filters = defaultFilters(this.thisYear);
    this.includeTagQuery = this.excludeTagQuery = '';
    if (this.hasSearched) this.search();
    else this.updateUrl(undefined);
  }

  search(options: { updateUrl?: boolean; persist?: boolean } = {}): void {
    this.request?.unsubscribe();
    this.request = undefined;
    this.loading = false;
    this.loadingMore = false;
    this.hasSearched = true;
    this.rateLimited = false;
    this.error = '';
    this.warning = '';
    this.partial = false;
    this.results = [];
    this.total = 0;
    this.more = false;
    this.actionMessage = '';
    this.activeQuery = undefined;
    this.loadedCount = 0;
    if (this.yearError) {
      this.error = this.yearError;
      this.changeDetector.markForCheck();
      return;
    }
    if (this.rangeError) {
      this.error = this.rangeError;
      this.changeDetector.markForCheck();
      return;
    }
    this.defaultApplied = true;
    this.filters = normalizeFilters(this.filters, this.thisYear);
    const filters = structuredClone(this.filters);
    const seed = filters.sort === 'random' ? Math.floor(Math.random() * 2_147_483_647) : 0;
    this.activeQuery = { filters, seed };
    if (options.persist !== false) this.persistLastSearch(filters);
    if (options.updateUrl !== false) this.updateUrl(filters);
    this.loading = true;
    this.loadRequest({ ...toApiFilters(filters), limit: this.pageSize, offset: 0, seed }, false);
  }

  onSortChange(sort: string): void {
    this.filters.sort = sort;
    if (this.hasSearched) this.search();
  }

  applyPreset(preset: Preset): void {
    this.filters = normalizeFilters(preset.filters, this.thisYear);
    this.includeTagQuery = this.excludeTagQuery = '';
    this.search();
  }

  removeChip(chip: FilterChip): void {
    chip.remove(this.filters);
    if (this.hasSearched) this.search();
  }

  showMore(): void {
    if (this.loading || this.loadingMore || !this.more || !this.activeQuery) return;
    this.loadingMore = true;
    const { filters, seed } = this.activeQuery;
    this.loadRequest({ ...toApiFilters(filters), limit: this.pageSize, offset: this.loadedCount, seed }, true);
  }

  restoreLastSearch(): void {
    if (!this.lastSearch) return;
    this.filters = normalizeFilters(this.lastSearch, this.thisYear);
    this.includeTagQuery = this.excludeTagQuery = '';
    this.search();
  }

  resetFiltersAndSearch(): void {
    this.filters = defaultFilters(this.thisYear);
    this.includeTagQuery = this.excludeTagQuery = '';
    this.search();
  }

  relaxFiltersAndSearch(): void {
    this.filters = { ...defaultFilters(this.thisYear), from: this.filters.from, to: this.filters.to };
    this.includeTagQuery = this.excludeTagQuery = '';
    this.search();
  }

  widenYearsAndSearch(): void {
    this.filters.from = Math.max(1917, this.thisYear - 9);
    this.filters.to = this.thisYear;
    this.search();
  }

  showDismissedAndSearch(): void {
    this.filters.hideDismissed = false;
    this.search();
  }

  async copyLink(): Promise<void> {
    const href = typeof window !== 'undefined' ? window.location.href : this.router.url;
    try {
      if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) throw new Error('Sin portapapeles');
      await navigator.clipboard.writeText(href);
      this.copyMessage = 'Enlace copiado al portapapeles.';
    } catch {
      this.copyMessage = 'No se pudo copiar el enlace; cópialo desde la barra de direcciones.';
    }
    this.changeDetector.markForCheck();
  }

  private loadRequest(body: Record<string, unknown>, append: boolean): void {
    this.request = this.mal.explore(body).pipe(timeout(100_000)).subscribe({
      next: response => {
        this.loading = false;
        this.loadingMore = false;
        const items = (response.items || []).map(item => this.toCard(item));
        if (append) {
          const merged = new Map(this.results.map(entry => [entry.id, entry]));
          for (const item of items) if (!merged.has(item.id)) merged.set(item.id, item);
          this.results = [...merged.values()];
          this.loadedCount += items.length;
        } else {
          const merged = new Map<number, AnimeCard>();
          for (const item of items) if (!merged.has(item.id)) merged.set(item.id, item);
          this.results = [...merged.values()];
          this.loadedCount = items.length;
        }
        this.total = typeof response.total === 'number' ? response.total : this.results.length;
        this.more = response.more === true;
        this.partial = response.partial === true;
        this.warning = response.warning || '';
        this.changeDetector.markForCheck();
        if (!append) this.focusResults();
      },
      error: error => {
        this.loading = false;
        this.loadingMore = false;
        if (append) {
          this.actionMessage = error.error?.message || 'No se pudieron cargar más títulos.';
          this.changeDetector.markForCheck();
          return;
        }
        this.rateLimited = error.status === 429;
        this.error = error.error?.message || 'No se pudo completar la búsqueda en MyAnimeList.';
        this.changeDetector.markForCheck();
      }
    });
  }

  private focusResults(): void {
    setTimeout(() => {
      this.resultsHeading()?.nativeElement.focus();
    }, 0);
  }

  private toCard(item: MalAnime): AnimeCard {
    return {
      id: item.id, title: item.alternativeTitle || item.title, cover: item.cover, year: item.year,
      episodes: item.episodes, score: item.mean, genres: item.genres, genreIds: item.genreIds,
      format: item.format, airingStatus: item.airingStatus, broadcast: item.broadcast,
      episodeDuration: item.episodeDuration,
      studios: item.studios, source: item.source, rating: item.rating, season: item.season,
      members: item.members, inLibrary: item.inLibrary, localEpisodeCount: item.localEpisodeCount,
      localEpisode: item.localEpisode, trackingStatus: item.tracking?.status,
      url: 'https://myanimelist.net/anime/' + item.id
    };
  }

  previewOf(item: Partial<AnimeCard> & AnimePreview): AnimeCard {
    return this.previewCard(item);
  }

  private previewCard(preview: Partial<AnimeCard> & AnimePreview): AnimeCard {
    const existing = this.results.find(item => item.id === preview.id)
      ?? this.compared.find(item => item.id === preview.id)
      ?? this.relatedItems.find(item => item.id === preview.id)
      ?? (this.drawResult?.id === preview.id ? this.drawResult : undefined);
    if (existing) return existing;
    const recommendation = this.recommendations.find(item => item.id === preview.id);
    if (recommendation) return this.toCard(recommendation);
    const source = preview;
    return {
      id: source.id, title: source.title, cover: source.cover ?? null, year: source.year ?? '',
      episodes: source.episodes ?? 0, score: source.score ?? source.mean ?? null, genres: source.genres,
      genreIds: source.genreIds, studios: source.studios, format: source.format,
      airingStatus: source.airingStatus, broadcast: source.broadcast, episodeDuration: source.episodeDuration,
      inLibrary: source.inLibrary, localEpisodeCount: source.localEpisodeCount, localEpisode: source.localEpisode,
      source: source.source, rating: source.rating, season: source.season, members: source.members,
      trackingStatus: source.trackingStatus ?? (source as { tracking?: { status?: string } }).tracking?.status,
      url: source.url ?? 'https://myanimelist.net/anime/' + source.id
    };
  }

  toggleComparison(item: AnimeCard | AnimePreview): void {
    if (this.compareIds.includes(item.id)) {
      this.compared = this.compared.filter(entry => entry.id !== item.id);
    } else if (this.compared.length < 3) {
      this.compared = [...this.compared, this.previewCard(item)];
    }
    this.syncComparison();
  }

  clearComparison(): void {
    this.compared = [];
    this.syncComparison();
  }

  get compareBestScore(): number | null {
    const scores = this.compared.map(item => item.score)
      .filter((score): score is number => typeof score === 'number' && Number.isFinite(score));
    return scores.length ? Math.max(...scores) : null;
  }

  isBestScore(item: AnimeCard): boolean {
    return this.compared.length > 1 && this.compareBestScore !== null && item.score === this.compareBestScore;
  }

  get compareBestMembers(): number | null {
    const values = this.compared.map(item => item.members)
      .filter((members): members is number => typeof members === 'number' && Number.isFinite(members));
    return values.length ? Math.max(...values) : null;
  }

  isBestMembers(item: AnimeCard): boolean {
    return this.compared.length > 1 && this.compareBestMembers !== null && item.members === this.compareBestMembers;
  }

  get compareSummary(): string {
    if (this.compared.length < 2) return '';
    const parts: string[] = [];
    const scored = this.compared.filter(item => typeof item.score === 'number')
      .sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
    if (scored.length) parts.push('Mejor nota MAL: ' + scored[0].title + ' (' + scored[0].score + ')');
    const available = this.compared.filter(item => item.inLibrary).map(item => item.title);
    parts.push(available.length ? 'Disponible en Nehli: ' + available.join(', ') : 'Ninguno está disponible en Nehli');
    return parts.join(' · ');
  }

  private syncComparison(): void {
    this.compareIds = this.compared.map(item => item.id);
    try { localStorage.setItem(this.compareKey, JSON.stringify(this.compared)); }
    catch { /* El almacenamiento local no está disponible. */ }
  }

  private readCompare(): AnimeCard[] {
    try {
      const raw = JSON.parse(localStorage.getItem(this.compareKey) ?? '[]');
      if (!Array.isArray(raw)) return [];
      return raw.filter(item => item && typeof item === 'object' &&
        Number.isInteger(item.id) && typeof item.title === 'string')
        .slice(0, 3).map(item => ({
          ...item,
          cover: typeof item.cover === 'string' ? item.cover : null,
          year: typeof item.year === 'string' ? item.year : '',
          episodes: Number.isInteger(item.episodes) ? item.episodes : 0,
          score: typeof item.score === 'number' ? item.score : null,
          url: typeof item.url === 'string' ? item.url : 'https://myanimelist.net/anime/' + item.id
        }));
    } catch { return []; }
  }

  dismissFromExplorer(item: AnimeCard | AnimePreview): void {
    this.dismissTitle(item.id, item.title);
  }

  dismissRecommendation(item: AnimeRecommendation): void {
    this.dismissTitle(item.id, item.title);
  }

  private dismissTitle(id: number, title: string): void {
    if (this.actionBusyId !== null) return;
    this.actionBusyId = id;
    this.actionMessage = '';
    this.actionRequest?.unsubscribe();
    this.actionRequest = this.mal.dismissAnime(id, true).pipe(timeout(15_000)).subscribe({
      next: () => {
        this.actionBusyId = null;
        this.removeTitleLocally(id, title);
        this.refreshDismissalsAfterChange();
        this.writeRecommendationsCache();
        if (this.discovery().details().hasOpen(id)) this.discovery().details().dismissOpen();
        this.changeDetector.markForCheck();
      },
      error: error => {
        this.actionBusyId = null;
        this.actionMessage = error.error?.message || 'No se pudo guardar el descarte.';
        this.changeDetector.markForCheck();
      }
    });
  }

  planFromExplorer(item: AnimeCard | AnimePreview): void {
    this.planTitle(item.id, item.title, item.trackingStatus);
  }

  planRecommendation(item: RecommendationCard): void {
    this.planTitle(item.id, item.title, this.trackingOf(item));
  }

  private planTitle(id: number, title: string, trackingStatus?: string): void {
    if (trackingStatus || this.actionBusyId !== null) return;
    this.actionBusyId = id;
    this.actionMessage = '';
    this.actionRequest?.unsubscribe();
    this.actionRequest = this.mal.save(id, { status: 'plan_to_watch', episodes: 0, score: 0 })
      .pipe(timeout(20_000)).subscribe({
        next: () => {
          this.actionBusyId = null;
          this.setTrackingLocally(id, 'plan_to_watch');
          this.writeRecommendationsCache();
          this.discovery().details().markTracked(id, 'plan_to_watch');
          this.actionMessage = '«' + title + '» añadido a pendientes en MyAnimeList.';
          this.changeDetector.markForCheck();
        },
        error: error => {
          this.actionBusyId = null;
          this.actionMessage = error.error?.message || 'No se pudo añadir a pendientes en MyAnimeList.';
          this.changeDetector.markForCheck();
        }
      });
  }

  dismissDismissal(item: HiddenAnime): void {
    if (this.actionBusyId !== null) return;
    this.actionBusyId = item.id;
    this.actionMessage = '';
    this.actionRequest?.unsubscribe();
    this.actionRequest = this.mal.dismissAnime(item.id, true).pipe(timeout(15_000)).subscribe({
      next: () => {
        this.actionBusyId = null;
        this.dismissals = this.dismissals.filter(entry => entry.id !== item.id);
        this.actionMessage = '«' + item.title + '» sigue descartado.';
        this.changeDetector.markForCheck();
      },
      error: error => {
        this.actionBusyId = null;
        this.actionMessage = error.error?.message || 'No se pudo actualizar el descarte.';
        this.changeDetector.markForCheck();
      }
    });
  }

  private removeTitleLocally(id: number, title: string): void {
    const before = this.results.length;
    this.results = this.results.filter(item => item.id !== id);
    const removed = before - this.results.length;
    if (removed) this.total = Math.max(0, this.total - removed);
    this.recommendations = this.recommendations.filter(item => item.id !== id);
    this.relatedItems = this.relatedItems.filter(item => item.id !== id);
    if (this.relatedFor?.id === id) this.clearRelated();
    if (this.compared.some(item => item.id === id)) {
      this.compared = this.compared.filter(item => item.id !== id);
      this.syncComparison();
    }
    if (this.drawResult?.id === id) this.drawResult = undefined;
    this.actionMessage = '«' + title + '» marcado como «No me interesa». Desmarca «Ocultar descartados» para volver a verlo.';
  }

  private setTrackingLocally(id: number, status: string): void {
    this.results = this.results.map(item => item.id === id ? { ...item, trackingStatus: status } : item);
    this.relatedItems = this.relatedItems.map(item => item.id === id ? { ...item, trackingStatus: status } : item);
    this.recommendations = this.recommendations.map(item => item.id === id ? {
      ...item, trackingStatus: status,
      tracking: item.tracking ? { ...item.tracking, status: status as AnimeStatus } : item.tracking
    } : item);
    this.compared = this.compared.map(item => item.id === id ? { ...item, trackingStatus: status } : item);
    this.syncComparison();
    if (this.drawResult?.id === id) this.drawResult = { ...this.drawResult, trackingStatus: status };
  }

  moreLike(item: { id: number; title: string; genreIds?: number[]; studios?: string[] }): void {
    const card = this.previewCard(item as Partial<AnimeCard> & AnimePreview);
    this.relatedFor = card;
    this.relatedItems = [];
    this.relatedError = '';
    this.relatedLoading = true;
    this.relatedRequest?.unsubscribe();
    setTimeout(() => this.relatedHeading()?.nativeElement.focus(), 0);
    this.relatedRequest = this.mal.related(item.id).pipe(timeout(30_000)).subscribe({
      next: ({ items }) => {
        if (this.relatedFor?.id !== item.id) return;
        this.relatedItems = (items || []).map(entry => this.toCard(entry));
        this.relatedLoading = false;
        this.changeDetector.markForCheck();
      },
      error: error => {
        if (this.relatedFor?.id !== item.id) return;
        this.relatedLoading = false;
        this.relatedError = error.error?.message || 'No se pudieron cargar títulos relacionados.';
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

  useRelatedAsFilters(): void {
    const source = this.relatedFor;
    if (!source) return;
    this.clearRelated();
    this.moreLikeFrom(source);
  }

  moreLikeFrom(item: { id: number; title: string; genreIds?: number[]; studios?: string[] }): void {
    const source: { genreIds?: number[]; studios?: string[] } =
      this.results.find(entry => entry.id === item.id)
      ?? this.recommendations.find(entry => entry.id === item.id)
      ?? this.relatedItems.find(entry => entry.id === item.id)
      ?? (this.drawResult?.id === item.id ? this.drawResult : undefined)
      ?? this.compared.find(entry => entry.id === item.id)
      ?? item;
    const explicit = new Set([9, 49, 12]);
    const genres = (source.genreIds ?? []).filter(id => this.tagNames.has(id) && !explicit.has(id));
    const studios = source.studios ?? [];
    if (!genres.length && !studios.length) {
      this.actionMessage = '«' + item.title + '» no tiene géneros ni estudio suficientes para buscar títulos similares.';
      return;
    }
    const studio = studios[0] ?? '';
    const include = studio ? genres.slice(0, 1) : genres.slice(0, 2);
    this.filters = {
      ...defaultFilters(this.thisYear), from: Math.max(1917, this.thisYear - 9), to: this.thisYear,
      include, match: 'all', studio, sort: include.length ? 'score' : 'popular'
    };
    this.includeTagQuery = this.excludeTagQuery = '';
    this.search();
    this.actionMessage = 'Mostrando títulos similares a «' + item.title + '»' + (studio ? ' de ' + studio : '') + '.';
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
    const after = reset ? undefined : this.dismissalsNext ?? undefined;
    this.dismissalsRequest = this.mal.hiddenAnime(after).pipe(timeout(20_000)).subscribe({
      next: ({ items, next }) => {
        const merged = new Map(this.dismissals.map(item => [item.id, item]));
        for (const item of items || []) merged.set(item.id, item);
        this.dismissals = [...merged.values()];
        this.dismissalsNext = next;
        this.dismissalsLoading = false;
        this.dismissalsLoaded = true;
        this.changeDetector.markForCheck();
      },
      error: error => {
        this.dismissalsLoading = false;
        this.dismissalsError = error.error?.message || 'No se pudieron cargar los títulos descartados.';
        this.changeDetector.markForCheck();
      }
    });
  }

  restoreDismissal(item: HiddenAnime): void {
    if (this.actionBusyId !== null) return;
    this.actionBusyId = item.id;
    this.actionMessage = '';
    this.actionRequest?.unsubscribe();
    this.actionRequest = this.mal.dismissAnime(item.id, false).pipe(timeout(15_000)).subscribe({
      next: () => {
        this.actionBusyId = null;
        this.dismissals = this.dismissals.filter(entry => entry.id !== item.id);
        this.invalidateRecommendations();
        this.actionMessage = '«' + item.title + '» restaurado. Ya puede aparecer de nuevo en Explorar y recomendaciones.';
        this.changeDetector.markForCheck();
      },
      error: error => {
        this.actionBusyId = null;
        this.actionMessage = error.error?.message || 'No se pudo restaurar el título.';
        this.changeDetector.markForCheck();
      }
    });
  }

  changeDrawSource(source: string): void {
    this.drawSource = source;
    this.resetDrawHistory();
    this.drawMessage = '';
  }

  changeDrawUseFilters(useFilters: boolean): void {
    this.drawUseFilters = useFilters;
    this.resetDrawHistory();
    this.drawMessage = '';
  }

  resetDrawHistory(): void {
    this.drawHistory = [];
  }

  drawAnime(): void {
    if (this.drawLoading) return;
    this.drawMessage = '';
    const validation = this.drawUseFilters ? (this.yearError || this.rangeError) : '';
    if (validation) {
      this.drawMessage = validation;
      return;
    }
    const filters = this.drawUseFilters
      ? normalizeFilters(this.filters, this.thisYear)
      : { ...defaultFilters(this.thisYear), from: Math.max(1917, this.thisYear - 2), to: this.thisYear };
    const list = this.drawSource === 'catalogue' ? '' : this.drawSource;
    const allListed = !this.drawUseFilters && this.isStatusDrawSource(this.drawSource);
    this.drawLoading = true;
    this.drawRequest?.unsubscribe();
    this.drawRequest = this.mal.explore({
      ...toApiFilters(filters), list, draw: true, allListed, weighted: this.drawWeighted,
      excludeIds: this.drawHistory.slice(-500), previousId: this.drawResult?.id ?? 0
    }).pipe(timeout(100_000)).subscribe({
      next: ({ items, count, reset }) => {
        const [item] = items || [];
        this.drawCount = typeof count === 'number' ? count : 0;
        this.drawResult = item ? this.toCard(item) : undefined;
        if (item) {
          const id = item.id;
          if (reset) {
            this.drawHistory = [id];
            this.drawMessage = 'Ya habían salido todos los títulos elegibles; se reinició el historial del sorteo.';
          } else {
            this.drawHistory = [...this.drawHistory.filter(entry => entry !== id), id].slice(-500);
          }
        } else {
          this.drawMessage = 'No hay animes que cumplan estas reglas.';
        }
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

  saveDrawResult(): void {
    if (!this.drawResult || this.drawSaving || this.drawResult.trackingStatus) return;
    const result = this.drawResult;
    this.drawSaving = true;
    this.drawMessage = '';
    this.drawSaveRequest?.unsubscribe();
    this.drawSaveRequest = this.mal.save(result.id, { status: 'plan_to_watch', episodes: 0, score: 0 })
      .pipe(timeout(20_000)).subscribe({
        next: () => {
          this.drawSaving = false;
          this.setTrackingLocally(result.id, 'plan_to_watch');
          this.drawMessage = '«' + result.title + '» añadido a pendientes en MyAnimeList.';
          this.changeDetector.markForCheck();
        },
        error: error => {
          this.drawSaving = false;
          this.drawMessage = error.error?.message || 'No se pudo añadir a pendientes en MyAnimeList.';
          this.changeDetector.markForCheck();
        }
      });
  }

  loadRecommendations(force = false): void {
    if (this.recommendedLoading || (!force && this.recommendedLoaded)) return;
    this.recommendedLoading = true;
    this.recommendedError = '';
    this.recommendRequest?.unsubscribe();
    this.recommendRequest = this.mal.forYou().pipe(timeout(60_000)).subscribe({
      next: data => {
        this.recommendations = [
          ...data.sequels.map(item => ({ ...item, sequel: true })),
          ...data.recommendations.map(item => ({ ...item, sequel: false }))
        ];
        this.recommendedIncomplete = data.incomplete;
        this.recommendedLoaded = true;
        this.recommendedLoading = false;
        this.writeRecommendationsCache();
        this.changeDetector.markForCheck();
      },
      error: error => {
        this.recommendedLoading = false;
        this.recommendedError = error.error?.message || (error.status === 409
          ? 'Vincula tu cuenta de MyAnimeList en Seguimiento para ver recomendaciones.'
          : 'No se pudieron cargar las recomendaciones.');
        this.changeDetector.markForCheck();
      }
    });
  }

  private hydrateRecommendations(): boolean {
    if (this.recommendedLoaded) return true;
    try {
      const raw = JSON.parse(localStorage.getItem(this.recommendCacheKey) ?? 'null') as
        { items?: unknown; incomplete?: unknown; savedAt?: unknown } | null;
      if (!raw || typeof raw !== 'object' || !Array.isArray(raw.items)) return false;
      const savedAt = typeof raw.savedAt === 'number' ? raw.savedAt : 0;
      if (!savedAt || Date.now() - savedAt > 6 * 60 * 60 * 1000) return false;
      const items = raw.items.filter((entry): entry is RecommendationCard => {
        if (!entry || typeof entry !== 'object') return false;
        const data = entry as Record<string, unknown>;
        return Number.isInteger(data['id']) && typeof data['title'] === 'string';
      });
      if (!items.length) return false;
      this.recommendations = items;
      this.recommendedIncomplete = raw.incomplete === true;
      this.recommendedLoaded = true;
      return true;
    } catch { return false; }
  }

  private writeRecommendationsCache(): void {
    if (!this.recommendedLoaded) return;
    try {
      localStorage.setItem(this.recommendCacheKey, JSON.stringify({
        items: this.recommendations, incomplete: this.recommendedIncomplete, savedAt: Date.now()
      }));
    } catch { /* El almacenamiento local no está disponible. */ }
  }

  private invalidateRecommendations(): void {
    this.recommendedLoaded = false;
    this.recommendedIncomplete = false;
    this.recommendations = [];
    try { localStorage.removeItem(this.recommendCacheKey); }
    catch { /* El almacenamiento local no está disponible. */ }
    if (this.panels['recommended']) this.loadRecommendations(true);
  }

  validViewName(value: unknown): string {
    if (typeof value !== 'string') return '';
    const name = value.trim();
    return name.length > 0 && name.length <= 60 && !/[\\/\u0000-\u001f]/.test(name) ? name : '';
  }

  private sanitizeViews(raw: unknown): SavedView[] {
    if (!Array.isArray(raw)) return [];
    const used = new Set<string>();
    const views: SavedView[] = [];
    let hasDefault = false;
    for (const entry of raw) {
      if (!entry || typeof entry !== 'object' || views.length >= MAX_VIEWS) continue;
      const data = entry as Record<string, unknown>;
      const name = this.validViewName(data['name']);
      if (!name || used.has(name.toLowerCase())) continue;
      const filters = normalizeFilters(data['filters'], this.thisYear);
      const isDefault = data['isDefault'] === true && !hasDefault;
      if (isDefault) hasDefault = true;
      used.add(name.toLowerCase());
      views.push({ name, filters, isDefault });
    }
    return views;
  }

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
    this.viewsRequest = this.mal.views().pipe(timeout(15_000)).subscribe({
      next: ({ views }) => {
        this.viewsLoading = false;
        const remote = this.sanitizeViews(views);
        if (!remote.length && this.saved.length) {
          this.migrateLocalViews(this.saved);
        } else {
          this.saved = remote;
          this.cacheViews(remote);
        }
        this.applyDefaultIfIdle();
        this.changeDetector.markForCheck();
      },
      error: () => {
        this.viewsLoading = false;
        this.viewMessage = 'No se pudieron sincronizar las vistas con tu cuenta; se muestran las guardadas en este navegador.';
        this.applyDefaultIfIdle();
        this.changeDetector.markForCheck();
      }
    });
  }

  private migrateLocalViews(local: SavedView[]): void {
    this.viewBusy = true;
    this.viewMutationRequest?.unsubscribe();
    this.viewMutationRequest = from(local).pipe(
      concatMap(view => this.mal.saveView(view.name, toApiFilters(view.filters), view.isDefault)),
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

  private applyDefaultIfIdle(): void {
    if (this.hasSearched || this.defaultApplied) return;
    const view = this.saved.find(entry => entry.isDefault);
    if (!view) return;
    this.defaultApplied = true;
    this.filters = normalizeFilters(view.filters, this.thisYear);
    this.search({ updateUrl: false });
  }

  saveView(): void {
    if (this.viewBusy) return;
    const name = this.validViewName(this.viewName);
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
    if (this.yearError || this.rangeError) {
      this.viewMessage = this.yearError || this.rangeError;
      return;
    }
    const filters = normalizeFilters(this.filters, this.thisYear);
    const makeDefault = this.saveAsDefault;
    const fallback = [
      ...this.saved.map(view => ({ ...view, isDefault: makeDefault ? false : view.isDefault })),
      { name, filters, isDefault: makeDefault }
    ];
    this.viewName = '';
    this.saveAsDefault = false;
    this.mutateViews(this.mal.saveView(name, toApiFilters(filters), makeDefault), fallback, 'Vista guardada.');
  }

  openView(view: SavedView): void {
    this.filters = normalizeFilters(view.filters, this.thisYear);
    this.includeTagQuery = this.excludeTagQuery = '';
    this.search();
  }

  overwriteView(view: SavedView): void {
    if (this.viewBusy) return;
    if (this.yearError || this.rangeError) {
      this.viewMessage = this.yearError || this.rangeError;
      return;
    }
    const filters = normalizeFilters(this.filters, this.thisYear);
    const fallback = this.saved.map(entry => entry === view ? { ...entry, filters } : entry);
    this.mutateViews(this.mal.saveView(view.name, toApiFilters(filters), view.isDefault), fallback,
      'Vista «' + view.name + '» actualizada.');
  }

  deleteView(view: SavedView): void {
    if (this.viewBusy) return;
    const fallback = this.saved.filter(entry => entry !== view);
    this.mutateViews(this.mal.deleteView(view.name), fallback, 'Vista eliminada.');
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
    const copy: SavedView = { name, filters: normalizeFilters(view.filters, this.thisYear), isDefault: false };
    this.mutateViews(this.mal.saveView(name, toApiFilters(copy.filters), false), [...this.saved, copy],
      'Vista duplicada como «' + name + '».');
  }

  toggleDefault(view: SavedView): void {
    if (this.viewBusy) return;
    if (view.isDefault) {
      const fallback = this.saved.map(entry => ({ ...entry, isDefault: false }));
      this.mutateViews(this.mal.saveView(view.name, toApiFilters(view.filters), false), fallback,
        'Vista predeterminada desmarcada.');
    } else {
      const fallback = this.saved.map(entry => ({ ...entry, isDefault: entry === view }));
      this.mutateViews(this.mal.setDefaultView(view.name), fallback,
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
    const to = this.validViewName(this.renameValue);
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
    this.mutateViews(this.mal.renameView(view.name, to), fallback, 'Vista renombrada.');
  }

  private mutateViews(request$: Observable<{ views: AnimeView[] }>, fallback: SavedView[], successMessage: string): void {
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
        if ([400, 404, 409].includes(error.status)) {
          this.saved = previous;
          this.cacheViews(previous);
          this.viewMessage = error.error?.message || 'No se pudo guardar la vista.';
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
      views: this.saved.map(view => ({ name: view.name, filters: toApiFilters(view.filters), isDefault: view.isDefault }))
    }, null, 2);
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'nehli-vistas-explorar.json';
    link.click();
    URL.revokeObjectURL(url);
    this.viewMessage = 'Vistas exportadas.';
  }

  async importViews(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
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
      concatMap(view => this.mal.saveView(view.name, toApiFilters(view.filters), view.isDefault)),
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
        if ([400, 404, 409].includes(error.status)) {
          this.saved = previous;
          this.cacheViews(previous);
          this.viewMessage = error.error?.message || 'No se pudieron importar las vistas.';
        } else {
          this.viewMessage = 'Vistas importadas solo en este navegador: no se pudo conectar con el servidor.';
        }
        this.changeDetector.markForCheck();
      }
    });
  }

  private persistLastSearch(filters: Filters): void {
    this.lastSearch = filters;
    try { localStorage.setItem(this.lastSearchKey, JSON.stringify(filters)); }
    catch { /* El almacenamiento local no está disponible. */ }
  }

  private readLastSearch(): Filters | null {
    try {
      const raw = JSON.parse(localStorage.getItem(this.lastSearchKey) ?? 'null');
      return raw && typeof raw === 'object' ? normalizeFilters(raw, this.thisYear) : null;
    } catch { return null; }
  }

  private updateUrl(filters?: Filters): void {
    const query = filters ? filtersToQuery(filters, this.thisYear) : '';
    const params: Record<string, string> = Object.fromEntries(new URLSearchParams(query));
    void this.router.navigate([], {
      relativeTo: this.route, queryParams: params, replaceUrl: true
    }).catch(() => undefined);
  }

  private menuDetails(): HTMLDetailsElement[] {
    return Array.from(this.host.nativeElement.querySelectorAll<HTMLDetailsElement>(
      'details.choice-menu[open], details.anime-draw[open], details.explorer-advanced[open], ' +
      'details.saved-views[open], details.recommended[open]'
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

  ngOnDestroy(): void {
    this.request?.unsubscribe();
    this.drawRequest?.unsubscribe();
    this.drawSaveRequest?.unsubscribe();
    this.actionRequest?.unsubscribe();
    this.viewsRequest?.unsubscribe();
    this.viewMutationRequest?.unsubscribe();
    this.recommendRequest?.unsubscribe();
    this.relatedRequest?.unsubscribe();
    this.dismissalsRequest?.unsubscribe();
  }
}
