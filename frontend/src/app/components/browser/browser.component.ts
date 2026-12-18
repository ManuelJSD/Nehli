import { displayName, seasonNumber } from 'src/app/interfaces/display-name';
import { videoFiles, videoLink } from 'src/app/interfaces/catalog-navigation';
import { ActivatedRoute, Router } from '@angular/router';
import { AfterViewInit, ChangeDetectionStrategy, ChangeDetectorRef, Component, NgZone, ElementRef, OnDestroy, OnInit, QueryList, ViewChild, ViewChildren } from '@angular/core';
import { MalService } from '../../services/mal.service';
import { catchError, concatMap, from, interval, map, Observable, of, Subscription, timer } from 'rxjs';
import { AnimeMatch, Video, WatchProgress } from 'src/app/interfaces/video.interface';
import { LoginService } from 'src/app/services/login.service';
import { VideoService } from 'src/app/services/video.service';
import { WatchProgressService } from 'src/app/services/watch-progress.service';
import { ViewingService } from 'src/app/services/viewing.service';
import { exactTraktMatch, traktKind, traktQuery, TraktService, TraktTitle } from '../../services/trakt.service';
import { environments } from 'src/environments/environments';

interface CatalogTitle {
  displayTitle: string;
  category: string;
  title: string;
  imageUrl: string;
  playUrl: string[];
}

interface ContinueWatching extends WatchProgress {
  title: string;
  episode: string;
  imageUrl: string;
  playUrl: string[];
  percent: number;
  time: string;
}

interface TitleInfo {
  title?: string;
  synopsis?: string;
  rating?: number | null;
  provider?: 'mal';
  synopsisLanguage?: 'en' | 'es';
  sourceUrl?: string;
  coverUrl?: string;
  year?: number;
  genres?: string[];
}

@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
  selector: 'app-browser',
  templateUrl: './browser.component.html',
  styleUrls: ['./browser.component.css']
})
export class BrowserComponent implements OnInit, AfterViewInit, OnDestroy {
  @ViewChild('featuredSection') private featuredSection?: ElementRef<HTMLElement>;
  @ViewChild('titleDialog', { static: true }) private titleDialog!: ElementRef<HTMLDialogElement>;

  @ViewChildren('catalogCard', { read: ElementRef }) private cards!: QueryList<ElementRef<HTMLElement>>;
  readonly traktCards = new Map<string, TraktTitle | null>();
  private readonly cardRequests = new Subscription();
  private readonly visibleCards = new Set<HTMLElement>();
  private cardObserver?: IntersectionObserver;
  private cardConnected = false;
  private cardBusy = false;

  shelfChoice?: 'continue' | 'recent';

  get activeShelf(): 'continue' | 'recent' {
    if (!this.continueWatching.length) return 'recent';
    if (!this.recentTitles.length) return 'continue';
    return this.shelfChoice || 'continue';
  }

  continueWatching: ContinueWatching[] = [];
  recentTitles: { title: CatalogTitle; link: ReturnType<typeof videoLink>; name: string; date: number }[] = [];
  categories: string[] = [];
  visibleTitles: CatalogTitle[] = [];
  libraryFilter = 'all';
  watchlist = new Set<string>();
  watchlistBusy = true;
  watchlistError = '';
  private episodeProgress = new Map<string, Pick<WatchProgress, 'completed' | 'position'>>();
  private viewingRequests = new Subscription();
  featured?: CatalogTitle;
  featuredInfo?: TitleInfo;
  featuredPaused = false;
  selectedTitle?: CatalogTitle;
  selectedInfo?: TitleInfo;
  seriesGroups: { name: string; episodes: ReturnType<typeof videoFiles>; expanded: boolean }[] = [];
  watched = new Set<string>();
  trackingBusy = false;
  trackingError = '';
  private trackingRequest?: Subscription;
  private catalog?: Video;

  get nextUnwatched() {
    const file = this.seriesGroups.flatMap(group => group.episodes).find(item => !this.watched.has(item.relPath));
    return file && this.selectedTitle ? videoLink(this.selectedTitle.category, this.selectedTitle.title, file) : undefined;
  }

  episodeDisplay(name: string): string { return displayName(name); }
  readonly episodeLink = videoLink;

  titleDisplay(entry: CatalogTitle, resolved?: string): string {
    return resolved && resolved !== entry.title ? resolved : entry.displayTitle;
  }
  selectedCategory = '';
  isLoading = true;
  isError = false;
  loadingDetails = false;
  canEdit = false;
  fromReview = false;
  editing = false;
  editorBusy = false;
  searchingAnime = false;
  editError = '';
  editSuccess = '';
  editTitle = '';
  editSynopsis = '';
  editImage?: string | null;
  hasEditImage = false;
  editImageName = '';
  animeQuery = '';
  animeResults: AnimeMatch[] = [];
  animeMatch?: AnimeMatch;
  private editorRequest?: Subscription;
  private animeRequest?: Subscription;

  private titles: CatalogTitle[] = [];
  private catalogRequest?: Subscription;
  private categoryRequest?: Subscription;
  private progressRequest?: Subscription;
  private featuredRequest?: Subscription;
  private featuredTimer?: Subscription;
  private featuredQueue: CatalogTitle[] = [];
  private detailRequest?: Subscription;

  constructor(private zone: NgZone, private videoService: VideoService, private changeDetector: ChangeDetectorRef, private progress: WatchProgressService, private login: LoginService, private route: ActivatedRoute, private router: Router, private viewing: ViewingService, private trakt: TraktService, private mal: MalService) {}

  ngOnInit(): void {
    this.canEdit = this.login.isAdmin();
    this.viewingRequests.add(this.viewing.get().subscribe({
      next: result => {
        this.watchlist = new Set(result.watchlist.map(entry => this.titleKey(entry)));
        this.watchlistBusy = false;
        this.filterTitles();
      },
      error: () => { this.watchlistError = 'No se pudo cargar Ver más tarde.'; }
    }));
    this.categoryRequest = this.route.queryParamMap.subscribe(params => this.applyCategory(params.get('category')));
    this.loadCatalog();
  }

  ngAfterViewInit(): void {
    if (typeof IntersectionObserver === 'undefined') return;
    this.cardRequests.add(this.trakt.status().subscribe({
      next: status => {
        if (!status.available || !status.connected) return;
        this.cardConnected = true;
        this.cardObserver = new IntersectionObserver(entries => {
          for (const entry of entries) {
            const card = entry.target as HTMLElement;
            if (entry.isIntersecting) this.visibleCards.add(card);
            else this.visibleCards.delete(card);
          }
          this.loadNextCard();
        });
        const observe = () => {
          this.cardObserver?.disconnect();
          this.visibleCards.clear();
          for (const card of this.cards) this.cardObserver?.observe(card.nativeElement);
        };
        observe();
        this.cardRequests.add(this.cards.changes.subscribe(observe));
      },
      error: () => {}
    }));
  }

  private loadNextCard(): void {
    if (!this.cardConnected || this.cardBusy) return;
    for (const card of this.visibleCards) {
      const key = card.dataset['titleKey'];
      if (!key || this.traktCards.has(key)) continue;
      const entry = this.visibleTitles.find(item => this.titleKey(item) === key);
      if (!entry) continue;
      const type = traktKind(entry.category);
      const query = traktQuery(entry.displayTitle);
      if (!type || !query) continue;
      this.cardBusy = true;
      const resume = (delay: number) => this.cardRequests.add(timer(delay).subscribe(() => {
        this.cardBusy = false;
        this.loadNextCard();
      }));
      this.cardRequests.add(this.trakt.search(type, query).subscribe({
        next: matches => {
          this.traktCards.set(key, exactTraktMatch(matches, entry.displayTitle) ?? null);
          this.changeDetector.markForCheck();
          resume(8000);
        },
        error: error => {
          if (error.status === 429) resume(60_000);
          else { this.traktCards.set(key, null); resume(8000); }
        }
      }));
      return;
    }
  }

  ngOnDestroy(): void {
    this.cardObserver?.disconnect();
    this.cardRequests.unsubscribe();
    this.viewingRequests.unsubscribe();
    this.trackingRequest?.unsubscribe();
    this.categoryRequest?.unsubscribe();
    this.cancelEdit();
    this.catalogRequest?.unsubscribe();
    this.progressRequest?.unsubscribe();
    this.featuredRequest?.unsubscribe();
    this.featuredTimer?.unsubscribe();
    this.detailRequest?.unsubscribe();
  }

  loadCatalog(): void {
    this.catalogRequest?.unsubscribe();
    this.progressRequest?.unsubscribe();
    this.featuredRequest?.unsubscribe();
    this.featuredTimer?.unsubscribe();
    this.continueWatching = [];
    this.isLoading = true;
    this.isError = false;
    this.catalogRequest = this.videoService.getVideos().subscribe({
      next: videos => {
        this.catalog = videos;
        this.titles = this.buildCatalog(videos);
        this.recentTitles = this.titles.flatMap(title => {
          const files = videoFiles(videos[title.category][title.title]);
          const latest = files.reduce((best, file) => (file.addedAt || 0) > (best.addedAt || 0) ? file : best, files[0]);
          return latest?.addedAt ? [{
            title, link: videoLink(title.category, title.title, latest),
            name: files.length > 1 ? displayName(latest.name) : '', date: latest.addedAt
          }] : [];
        }).sort((a, b) => b.date - a.date).slice(0, 12);
        this.progressRequest = this.progress.list(true).subscribe({
          next: progress => {
            this.episodeProgress = new Map(progress.map(item => [item.path, item]));
            this.continueWatching = this.buildContinueWatching(videos, progress.filter(item => !item.completed));
            this.filterTitles();
          },
          error: () => {}
        });
        this.categories = Array.from(new Set(this.titles.map(entry => entry.category)));
        this.featuredQueue = [];
        this.featuredInfo = undefined;
        this.applyCategory(this.route.snapshot.queryParamMap.get('category'));
        this.isLoading = false;
        this.openReviewEntry();
        this.advanceFeatured();
        this.scheduleFeatured();
      },
      error: () => {
        this.isLoading = false;
        this.isError = true;
      }
    });
  }

  get canRotateFeatured(): boolean {
    return this.titles.length > 1;
  }

  advanceFeatured(): void {
    if (!this.featuredQueue.length) {
      this.featuredQueue = [...this.titles];
      for (let index = this.featuredQueue.length - 1; index > 0; index--) {
        const random = Math.floor(Math.random() * (index + 1));
        [this.featuredQueue[index], this.featuredQueue[random]] = [this.featuredQueue[random], this.featuredQueue[index]];
      }
      const last = this.featuredQueue.length - 1;
      if (last > 0 && this.featuredQueue[last] === this.featured) {
        [this.featuredQueue[0], this.featuredQueue[last]] = [this.featuredQueue[last], this.featuredQueue[0]];
      }
    }

    this.featured = this.featuredQueue.pop();
    this.featuredInfo = undefined;
    this.featuredRequest?.unsubscribe();
    if (!this.featured) return;
    const { category, title } = this.featured;
    this.featuredRequest = this.videoService.getVideoInfo(category, title).subscribe({
      next: info => { this.featuredInfo = info; },
      error: () => {}
    });
  }

  nextFeatured(): void {
    this.advanceFeatured();
    this.scheduleFeatured();
  }

  toggleFeaturedPause(): void {
    this.featuredPaused = !this.featuredPaused;
    this.scheduleFeatured();
  }

  private scheduleFeatured(): void {
    this.featuredTimer?.unsubscribe();
    if (!this.canRotateFeatured || this.featuredPaused) return;
    this.featuredTimer = interval(15_000).subscribe(() => {
      if (document.hidden || this.selectedTitle || this.selectedCategory) return;
      if (this.featuredSection?.nativeElement.matches(':hover, :focus-within')) return;
      this.advanceFeatured();
    });
  }

  private openReviewEntry(): void {
    if (!this.canEdit) return;
    const query = this.route.snapshot.queryParamMap;
    const category = query.get('reviewCategory');
    const title = query.get('reviewTitle');
    if (!category || !title) return;
    const entry = this.titles.find(item => item.category === category && item.title === title);
    if (!entry) return;
    this.fromReview = true;
    this.openTitle(entry);
    this.startEdit();
  }

  setCategory(category: string): void {
    void this.router.navigate([], {
      relativeTo: this.route, queryParams: { category: category || null }, queryParamsHandling: 'merge', replaceUrl: true
    });
  }

  private applyCategory(category: string | null): void {
    this.selectedCategory = category && this.categories.includes(category) ? category : '';
    this.filterTitles();
  }

  setLibraryFilter(value: string): void {
    this.libraryFilter = value;
    this.filterTitles();
  }

  titleKey(entry: Pick<CatalogTitle, 'category' | 'title'>): string {
    return JSON.stringify([entry.category, entry.title]);
  }

  isSaved(entry: CatalogTitle): boolean { return this.watchlist.has(this.titleKey(entry)); }

  toggleSaved(entry: CatalogTitle): void {
    if (this.watchlistBusy) return;
    const saved = !this.isSaved(entry);
    this.watchlistBusy = true;
    this.watchlistError = '';
    this.viewingRequests.add(this.viewing.save(entry, saved).subscribe({
      next: () => {
        if (saved) this.watchlist.add(this.titleKey(entry));
        else this.watchlist.delete(this.titleKey(entry));
        this.watchlistBusy = false;
        this.filterTitles();
      },
      error: () => { this.watchlistBusy = false; this.watchlistError = 'No se pudo guardar el cambio.'; }
    }));
  }

  private filterTitles(): void {
    this.visibleTitles = this.titles.filter(entry => {
      if (this.selectedCategory && entry.category !== this.selectedCategory) return false;
      if (this.libraryFilter === 'all') return true;
      if (this.libraryFilter === 'saved') return this.isSaved(entry);
      const source = this.catalog?.[entry.category]?.[entry.title];
      const episodes = source ? videoFiles(source) : [];
      const progress = episodes.map(episode => this.episodeProgress.get(episode.relPath));
      const watched = !!progress.length && progress.every(item => item?.completed);
      const started = progress.some(item => item?.completed || (item?.position ?? 0) > 0);
      return this.libraryFilter === (watched ? 'watched' : started ? 'started' : 'pending');
    });
  }

  openTitle(entry: CatalogTitle): void {
    this.editSuccess = '';
    this.detailRequest?.unsubscribe();
    this.selectedEpisodes.clear();
    this.malReview.clear();
    this.selectedTitle = entry;
    this.trackingRequest?.unsubscribe();
    this.trackingBusy = false;
    this.trackingError = '';
    this.watched = new Set();
    this.seriesGroups = [];
    const catalogEntry = this.catalog?.[entry.category]?.[entry.title];
    const episodes = catalogEntry ? videoFiles(catalogEntry) : [];
    if (episodes.length > 1 || (episodes.length === 1 && traktKind(entry.category) === 'show')) {
      const groups = new Map<number, typeof episodes>();
      const order = new Intl.Collator('es', { numeric: true });
      for (const episode of episodes.sort((a, b) => order.compare(a.name, b.name))) {
        const season = seasonNumber(episode.name) ?? Infinity;
        const files = groups.get(season) || [];
        files.push(episode);
        groups.set(season, files);
      }
      this.seriesGroups = [...groups].sort(([a], [b]) => a - b).map(([season, files]) => ({
        name: Number.isFinite(season) ? 'Temporada ' + season : 'Episodios', episodes: files, expanded: false
      }));
      this.trackingBusy = true;
      this.trackingRequest = this.progress.watched(entry.category, entry.title).subscribe({
        next: paths => { this.watched = new Set(paths); this.trackingBusy = false; },
        error: () => { this.trackingBusy = false; this.trackingError = 'No se pudo consultar el progreso.'; }
      });
    }
    this.selectedInfo = undefined;
    this.loadingDetails = true;
    this.changeDetector.detectChanges();
    this.titleDialog.nativeElement.showModal();
    this.detailRequest = this.videoService.getVideoInfo(entry.category, entry.title).subscribe({
      next: info => {
        this.selectedInfo = info;
        this.loadingDetails = false;
      },
      error: () => { this.loadingDetails = false; }
    });
  }

  markEpisode(path: string): void {
    const entry = this.selectedTitle;
    if (!entry || this.trackingBusy) return;
    this.markEpisodes([path], !this.watched.has(path));
  }

  readonly malReview = new Map<string, { watched?: boolean | null; error?: string; busy?: boolean; checkedAt?: Date }>();

  reviewMalEpisode(path: string, send = false): void {
    const entry = this.selectedTitle;
    const previous = this.malReview.get(path);
    if (!entry || previous?.busy) return;
    this.malReview.set(path, { ...previous, busy: true, error: undefined });
    const details = { category: entry.category, title: entry.title, path };
    const request: Observable<{ watched: boolean | null } | null> = send ? this.mal.markPlaybackEpisode(details).pipe(
      map(episode => episode ? { watched: true } : null)
    ) : this.mal.playbackEpisodeDetails(details);
    request.subscribe({
      next: result => {
        if (this.selectedTitle !== entry) return;
        this.malReview.set(path, result ? { watched: result.watched, checkedAt: new Date() } :
          { ...previous, busy: false, error: send ? 'Solo se puede avanzar al siguiente episodio de tu lista de MAL.' : 'Asocia la serie con MyAnimeList para consultar este episodio.' });
      },
      error: () => {
        if (this.selectedTitle === entry) this.malReview.set(path, { ...previous, busy: false, error: 'No se pudo consultar o actualizar MyAnimeList.' });
      }
    });
  }

  importWatchedEpisode(path: string): void { this.markEpisodes([path], true); }

  readonly selectedEpisodes = new Set<string>();

  selectEpisode(path: string, selected: boolean): void {
    if (selected) this.selectedEpisodes.add(path);
    else this.selectedEpisodes.delete(path);
  }

  markSelectedEpisodes(completed: boolean): void {
    this.markEpisodes([...this.selectedEpisodes], completed);
  }

  markSeason(episodes: ReturnType<typeof videoFiles>): void {
    this.markEpisodes(episodes.map(episode => episode.relPath), true);
  }

  private markEpisodes(paths: string[], completed: boolean): void {
    const entry = this.selectedTitle;
    const pending = paths.filter(path => this.watched.has(path) !== completed);
    if (!entry || this.trackingBusy || !pending.length) return;
    this.trackingBusy = true;
    this.trackingError = '';
    let failed = 0;
    this.trackingRequest = from(pending).pipe(concatMap(path =>
      this.progress.mark(entry.category, entry.title, path, completed).pipe(
        map(() => path),
        catchError(() => { failed++; return of(null); })
      )
    )).subscribe({
      next: path => {
        if (path === null) return;
        if (completed) this.watched.add(path);
        else this.watched.delete(path);
        this.episodeProgress.set(path, { completed, position: 0 });
      },
      complete: () => {
        this.filterTitles();
        this.trackingBusy = false;
        if (failed) this.trackingError = 'Episodios que no se pudieron actualizar: ' + failed + '.';
      }
    });
  }

  watchedCount(episodes: ReturnType<typeof videoFiles>): number {
    return episodes.filter(file => this.watched.has(file.relPath)).length;
  }

  closeTitle(): void {
    this.titleDialog.nativeElement.close();
  }

  clearTitle(): void {
    this.cancelEdit();
    this.detailRequest?.unsubscribe();
    this.selectedTitle = undefined;
  }

  get isAnime(): boolean {
    return this.normalize(this.selectedTitle?.category || '') === 'anime';
  }

  startEdit(): void {
    const entry = this.selectedTitle;
    if (!entry) return;
    this.editing = true;
    this.editorBusy = true;
    this.editError = '';
    this.editImage = undefined;
    this.editImageName = '';
    this.animeMatch = undefined;
    this.animeQuery = this.selectedInfo?.title || entry.title;
    this.animeResults = [];
    this.editorRequest = this.videoService.getCatalogEdit(entry.category, entry.title).subscribe({
      next: data => {
        this.editTitle = data.title || '';
        this.editSynopsis = data.synopsis || '';
        this.hasEditImage = data.hasImage;
        this.animeMatch = data.match;
        if (data.previousAnimeTitle) this.animeQuery = data.previousAnimeTitle;
        this.editorBusy = false;
      },
      error: () => {
        this.editing = false;
        this.editorBusy = false;
        this.editError = 'No se pudo abrir el editor.';
      }
    });
  }

  cancelEdit(): void {
    this.editorRequest?.unsubscribe();
    this.animeRequest?.unsubscribe();
    this.editing = false;
    this.editorBusy = false;
    this.searchingAnime = false;
    this.editError = '';
  }

  searchAnime(): void {
    const entry = this.selectedTitle;
    const query = this.animeQuery.trim();
    if (!entry || !query) return;
    this.animeRequest?.unsubscribe();
    this.searchingAnime = true;
    this.editError = '';
    this.animeRequest = this.videoService.searchAnimeMatch(entry.category, entry.title, query).subscribe({
      next: results => {
        this.animeResults = results;
        this.searchingAnime = false;
        if (!results.length) this.editError = 'No se encontraron coincidencias en MyAnimeList.';
      },
      error: () => {
        this.searchingAnime = false;
        this.editError = 'No se pudo consultar MyAnimeList.';
      }
    });
  }

  openEditImagePicker(input: HTMLInputElement): void {
    this.editError = '';
    try {
      if (typeof input.showPicker === 'function') {
        input.showPicker();
        return;
      }
    } catch {
      // Algunos navegadores solo permiten abrir el selector mediante click().
    }
    try {
      input.click();
    } catch {
      this.editError = 'El navegador no pudo abrir el selector. Puedes arrastrar o pegar una imagen.';
    }
  }

  selectEditImage(input: HTMLInputElement): void {
    const file = input.files?.[0];
    if (file) this.readEditImage(file, input);
  }

  dropEditImage(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    const file = event.dataTransfer?.files[0];
    if (file && !this.editorBusy) this.readEditImage(file);
  }

  pasteEditImage(event: ClipboardEvent): void {
    const file = Array.from(event.clipboardData?.files || []).find(item => item.type.startsWith('image/'));
    if (!file || this.editorBusy) return;
    event.preventDefault();
    this.readEditImage(file);
  }

  private readEditImage(file: File, input?: HTMLInputElement): void {
    if (file.size > 700 * 1024 || !['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type)) {
      this.editError = 'Selecciona una imagen JPG, PNG, WebP o GIF de hasta 700 KiB.';
      if (input) input.value = '';
      return;
    }
    this.editorBusy = true;
    this.editError = '';
    const reader = new FileReader();
    reader.onload = () => this.zone.run(() => {
      if (this.editing && typeof reader.result === 'string') {
        this.editImage = reader.result.slice(reader.result.indexOf(',') + 1);
        this.editImageName = file.name || 'Imagen pegada';
        this.hasEditImage = true;
      }
      this.editorBusy = false;
      this.changeDetector.markForCheck();
    });
    reader.onerror = () => this.zone.run(() => {
      this.editorBusy = false;
      this.editError = 'No se pudo leer la imagen.';
      if (input) input.value = '';
      this.changeDetector.markForCheck();
    });
    reader.readAsDataURL(file);
  }

  saveEdit(): void {
    const entry = this.selectedTitle;
    if (!entry || this.editorBusy) return;
    this.editorBusy = true;
    this.editError = '';
    this.editSuccess = '';
    this.editorRequest = this.videoService.saveCatalogEdit(entry.category, entry.title, {
      displayTitle: this.editTitle,
      synopsis: this.editSynopsis,
      animeId: this.animeMatch?.id ?? null,
      animeSeason: this.animeMatch?.season ?? null,
      image: this.editImage
    }).subscribe({
      next: () => {
        this.cancelEdit();
        this.editSuccess = 'Ficha guardada.';
        this.changeDetector.markForCheck();
        const url = new URL(entry.imageUrl, document.baseURI);
        url.searchParams.set('v', String(Date.now()));
        entry.imageUrl = url.href;
        for (const item of this.continueWatching) {
          if (item.playUrl[1] === entry.category && item.playUrl[2] === entry.title) item.imageUrl = url.href;
        }
        this.detailRequest?.unsubscribe();
        this.loadingDetails = true;
        this.detailRequest = this.videoService.getVideoInfo(entry.category, entry.title).subscribe({
          next: info => {
            this.selectedInfo = info;
            if (this.featured === entry) this.featuredInfo = info;
            this.loadingDetails = false;
          },
          error: () => { this.loadingDetails = false; }
        });
      },
      error: response => {
        this.editorBusy = false;
        this.editError = response.error?.error || 'No se pudieron guardar los cambios.';
        this.changeDetector.markForCheck();
      }
    });
  }

  onThumbnailLoaded(event: Event): void {
    const image = event.target as HTMLImageElement;
    delete image.dataset['coverRetries'];
    delete image.dataset['coverSource'];
  }

  onThumbnailError(event: Event): void {
    const image = event.target as HTMLImageElement;
    if (image.src.endsWith('/miniatura_default.webp')) return;
    const source = image.dataset['coverSource'] || image.src;
    const retries = Number(image.dataset['coverRetries'] || 0);
    const delays = [1000, 3000, 6000, 12000, 20000, 30000];
    if (retries >= delays.length) {
      image.src = 'assets/images/miniatura_default.webp';
      return;
    }
    image.dataset['coverSource'] = source;
    image.dataset['coverRetries'] = String(retries + 1);
    const failedUrl = image.src;
    setTimeout(() => {
      if (!image.isConnected || image.src !== failedUrl) return;
      const url = new URL(source);
      url.searchParams.set('retry', String(Date.now()));
      image.src = url.href;
    }, delays[retries]);
  }

  trackByTitle(index: number, entry: CatalogTitle): CatalogTitle {
    return entry;
  }

  private buildCatalog(catalog: Video): CatalogTitle[] {
    return Object.entries(catalog).flatMap(([category, entries]) =>
      Object.entries(entries).map(([title, entry]) => {
        const thumbnailParams = new URLSearchParams({ category, title });
        return {
          displayTitle: displayName(title),
          category,
          title,
          imageUrl: environments.baseURL + '/api/video/thumbnail?' + thumbnailParams,
          playUrl: ['/videos', category, title, this.findFirstVideo(entry)]
        };
      })
    );
  }

  private buildContinueWatching(catalog: Video, progress: WatchProgress[]): ContinueWatching[] {
    const episodes = new Map(progress.filter(item => item.position > 0).map(item => [item.path, item]));
    if (!episodes.size) return [];
    const matching = new Map<string, ContinueWatching>();
    const visit = (entry: Video[string][string], title: CatalogTitle): void => {
      for (const video of entry.videos || []) {
        const item = episodes.get(video.relPath);
        if (!item) continue;
        const seconds = Math.floor(item.position);
        const minutes = Math.floor(seconds / 60);
        const time = minutes + ':' + String(seconds % 60).padStart(2, '0');
        matching.set(item.path, {
          ...item, title: title.displayTitle, imageUrl: title.imageUrl,
          episode: displayName(video.name),
          playUrl: ['/videos', title.category, title.title, video.name],
          percent: item.position / item.duration * 100,
          time
        });
      }
      for (const folder of Object.values<Video[string][string]>(entry.folders || {})) visit(folder, title);
    };
    for (const title of this.titles) visit(catalog[title.category][title.title], title);
    return progress.flatMap(item => {
      const match = matching.get(item.path);
      return match ? [match] : [];
    }).slice(0, 12);
  }

  private findFirstVideo(node: Video[string][string]): string {
    const first = node.videos?.[0];
    if (first) return first.name;
    for (const folder of Object.values<Video[string][string]>(node.folders || {})) {
      const filename = this.findFirstVideo(folder);
      if (filename) return filename;
    }
    return '';
  }

  private normalize(value: string): string {
    return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  }
}
