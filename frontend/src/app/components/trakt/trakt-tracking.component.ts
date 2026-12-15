import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CinemaNavComponent } from './cinema-nav.component';
import { Subscription } from 'rxjs';
import { videoFiles, videoLink } from '../../interfaces/catalog-navigation';
import { Video } from '../../interfaces/video.interface';
import { TraktService, TraktTrackingItem, TraktTrackingSection, traktEpisode } from '../../services/trakt.service';
import { VideoService } from '../../services/video.service';
import { findTraktLibraryTitle, traktLibrary } from './trakt-library';

@Component({
  selector: 'app-trakt-tracking',
  imports: [CinemaNavComponent, RouterLink],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './trakt-tracking.component.html',
  styleUrl: './trakt-tracking.component.css'
})
export class TraktTrackingComponent implements OnInit, OnDestroy {
  readonly trakt = inject(TraktService);
  private readonly video = inject(VideoService);
  private readonly requests = new Subscription();
  private request?: Subscription;
  private catalog?: Video;
  readonly links = new Map<number, ReturnType<typeof videoLink>>();
  readonly failedPosters = new Set<string>();
  readonly sections: { id: TraktTrackingSection; label: string }[] = [
    { id: 'shows', label: 'Series en curso' },
    { id: 'watchlist', label: 'Películas por ver' },
    { id: 'movieRatings', label: 'Películas puntuadas' },
    { id: 'showRatings', label: 'Series puntuadas' }
  ];
  section: TraktTrackingSection = 'shows';
  items: TraktTrackingItem[] = [];
  page = 1;
  pages = 1;
  available = false;
  connected = false;
  checking = true;
  loading = false;
  catalogError = false;
  error = '';

  ngOnInit(): void { this.checkConnection(); }

  ngOnDestroy(): void {
    this.request?.unsubscribe();
    this.requests.unsubscribe();
  }

  checkConnection(): void {
    this.checking = true;
    this.error = '';
    this.requests.add(this.trakt.status().subscribe({
      next: ({ available, connected }) => {
        this.checking = false;
        this.available = available;
        this.connected = connected;
        if (connected) {
          this.load();
          this.loadCatalog();
        }
      },
      error: () => { this.checking = false; this.error = 'No se pudo comprobar la conexión con Trakt.'; }
    }));
  }

  select(section: TraktTrackingSection): void {
    if (section === this.section) return;
    this.section = section;
    this.page = this.pages = 1;
    this.load();
  }

  load(page = this.page): void {
    this.request?.unsubscribe();
    this.page = page;
    this.loading = true;
    this.error = '';
    this.request = this.trakt.tracking(this.section, page).subscribe({
      next: ({ items, pages }) => {
        this.items = items;
        this.failedPosters.clear();
        this.pages = pages;
        this.updateLinks();
        this.loading = false;
      },
      error: response => {
        this.loading = false;
        this.error = response.error?.message || 'No se pudo cargar el seguimiento.';
      }
    });
  }

  loadCatalog(): void {
    this.catalogError = false;
    this.requests.add(this.video.getVideos().subscribe({
      next: catalog => { this.catalog = catalog; this.updateLinks(); },
      error: () => { this.catalogError = true; }
    }));
  }

  episodeLabel(season: number, episode: number): string {
    return 'T' + String(season).padStart(2, '0') + 'E' + String(episode).padStart(2, '0');
  }

  private updateLinks(): void {
    this.links.clear();
    if (!this.catalog || this.section !== 'shows') return;
    const library = traktLibrary(this.catalog, this.trakt.matches);
    for (const item of this.items) {
      const next = item.nextEpisode;
      if (!next) continue;
      const candidate = findTraktLibraryTitle(library, { ...item, overview: '', runtime: null });
      if (!candidate) continue;
      const matching = videoFiles(candidate.entry).filter(file => {
        const number = traktEpisode(file.name, file.relPath);
        return number?.season === next.season && number.episode === next.episode;
      });
      if (matching.length === 1) this.links.set(item.id, videoLink(candidate.category, candidate.title, matching[0]));
    }
  }
}
