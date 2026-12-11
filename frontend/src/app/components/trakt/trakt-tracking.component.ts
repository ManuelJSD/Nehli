import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Subscription } from 'rxjs';
import { displayName } from '../../interfaces/display-name';
import { videoFiles, videoLink } from '../../interfaces/catalog-navigation';
import { Video } from '../../interfaces/video.interface';
import { TraktService, TraktTrackingItem, TraktTrackingSection, exactTraktMatch, traktEpisode, traktKind } from '../../services/trakt.service';
import { VideoService } from '../../services/video.service';

@Component({
  selector: 'app-trakt-tracking',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './trakt-tracking.component.html',
  styleUrl: './trakt-tracking.component.css'
})
export class TraktTrackingComponent implements OnInit, OnDestroy {
  private readonly trakt = inject(TraktService);
  private readonly video = inject(VideoService);
  private readonly requests = new Subscription();
  private request?: Subscription;
  private catalog?: Video;
  readonly links = new Map<number, ReturnType<typeof videoLink>>();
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
    const series = Object.entries(this.catalog).flatMap(([category, entries]) =>
      traktKind(category) === 'show' ? Object.entries(entries).map(([title, entry]) => ({
        category, title, entry, match: this.trakt.matches.get(title),
        display: displayName(title).replace(/\s+(?:temporada|season|s)\s*\d{1,2}$/i, '')
      })) : []);
    for (const item of this.items) {
      const next = item.nextEpisode;
      if (!next) continue;
      const pinned = series.filter(candidate => candidate.match?.type === 'show' && candidate.match.id === item.id);
      const candidates = pinned.length ? pinned : series.filter(candidate => {
        if (candidate.match) return false;
        const year = Number(candidate.display.match(/\((\d{4})\)\s*$/)?.[1]);
        const title = { ...item, overview: '', runtime: null };
        return !!exactTraktMatch([title], candidate.display, year || undefined);
      });
      if (candidates.length !== 1) continue;
      const [candidate] = candidates;
      const matching = videoFiles(candidate.entry).filter(file => {
        const number = traktEpisode(file.name, file.relPath);
        return number?.season === next.season && number.episode === next.episode;
      });
      if (matching.length === 1) this.links.set(item.id, videoLink(candidate.category, candidate.title, matching[0]));
    }
  }
}
