import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, inject } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { Subscription } from 'rxjs';
import { videoFiles, videoLink } from '../../interfaces/catalog-navigation';
import { Video } from '../../interfaces/video.interface';
import { TraktChart, TraktDiscoveryTitle, TraktKind, TraktService, traktEpisode } from '../../services/trakt.service';
import { VideoService } from '../../services/video.service';
import { findTraktLibraryTitle, traktLibrary } from './trakt-library';

@Component({
  imports: [DecimalPipe, RouterLink],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './trakt-discovery.component.html',
  styleUrls: ['./trakt-tracking.component.css', './trakt-discovery.component.css']
})
export class TraktDiscoveryComponent implements OnInit, OnDestroy {
  readonly trakt = inject(TraktService);
  private readonly video = inject(VideoService);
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

  ngOnInit(): void {
    this.load();
    this.loadCatalog();
  }

  ngOnDestroy(): void {
    this.request?.unsubscribe();
    this.catalogRequest?.unsubscribe();
  }

  select(type: TraktKind, chart: TraktChart): void {
    if (type === this.type && chart === this.chart) return;
    this.type = type;
    this.chart = chart;
    this.load(1);
  }

  traktPage(title: TraktDiscoveryTitle): string {
    return 'https://trakt.tv/' + (title.type === 'movie' ? 'movies/' : 'shows/') + title.id;
  }

  load(page = this.page): void {
    this.request?.unsubscribe();
    this.page = page;
    this.loading = true;
    this.error = '';
    this.request = this.trakt.discover(this.type, this.chart, page).subscribe({
      next: ({ items, more }) => {
        this.items = items;
        this.more = more;
        this.failedPosters.clear();
        this.updateLinks();
        this.loading = false;
      },
      error: response => {
        this.loading = false;
        this.error = response.error?.message || 'No se pudieron cargar los títulos de Trakt.';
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
