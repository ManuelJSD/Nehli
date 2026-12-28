import { Component, computed, input, output, viewChild } from '@angular/core';
import { AnimeCard } from 'src/app/services/myanime.service';
import { AnimeSectionComponent } from '../anime-section/anime-section.component';
import { TarjetasComponent } from '../tarjetas/tarjetas.component';
import { AnimeDetailComponent, AnimePreview } from '../anime-detail/anime-detail.component';

@Component({
  selector: 'app-anime-discovery',
  imports: [AnimeSectionComponent, TarjetasComponent, AnimeDetailComponent],
  templateUrl: './anime-discovery.component.html',
  styleUrl: './anime-discovery.component.css'
})
export class AnimeDiscoveryComponent {
  readonly details = viewChild.required(AnimeDetailComponent);
  readonly title = input.required<string>();
  readonly description = input('');
  readonly items = input.required<AnimeCard[]>();
  readonly loading = input(false);
  readonly error = input(false);
  readonly errorMessage = input('');
  readonly showEmpty = input(true);
  readonly customEmpty = input(false);
  readonly rateLimited = input(false);
  readonly warning = input('');
  readonly compare = input(false);
  readonly quickActions = input(false);
  readonly moreLikeEnabled = input(false);
  readonly actionBusyId = input<number | null>(null);
  readonly selectedIds = input<readonly number[]>([]);
  readonly compareToggle = output<AnimeCard>();
  readonly dismissAnime = output<AnimeCard>();
  readonly planAnime = output<AnimeCard>();
  readonly moreLike = output<AnimeCard>();
  readonly reload = output<void>();
  readonly skeletons = Array.from({ length: 8 }, (_, index) => index);
  readonly artwork = computed(() => this.loading() || this.error() ? [] : this.items().filter(item => item.cover).slice(0, 3));

  detailCompare(preview: AnimePreview): void {
    this.compareToggle.emit(this.cardFor(preview));
  }

  detailMoreLike(preview: AnimePreview): void {
    this.moreLike.emit(this.cardFor(preview));
  }

  detailPlan(preview: AnimePreview): void {
    this.planAnime.emit(this.cardFor(preview));
  }

  detailDismiss(preview: AnimePreview): void {
    this.dismissAnime.emit(this.cardFor(preview));
  }

  private cardFor(preview: AnimePreview): AnimeCard {
    const item = this.items().find(entry => entry.id === preview.id);
    if (item) return item;
    const source = preview as Partial<AnimeCard> & AnimePreview;
    return {
      id: source.id, title: source.title, cover: source.cover ?? null,
      year: source.year ?? '', episodes: source.episodes ?? 0,
      score: source.score ?? source.mean ?? null, genres: source.genres,
      genreIds: source.genreIds, studios: source.studios, format: source.format,
      airingStatus: source.airingStatus, broadcast: source.broadcast, episodeDuration: source.episodeDuration,
      source: source.source, rating: source.rating, season: source.season, members: source.members,
      inLibrary: source.inLibrary, localEpisodeCount: source.localEpisodeCount, localEpisode: source.localEpisode,
      trackingStatus: source.trackingStatus,
      url: source.url ?? 'https://myanimelist.net/anime/' + source.id
    };
  }
}
