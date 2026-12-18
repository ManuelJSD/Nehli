import { ChangeDetectionStrategy, Component, OnDestroy, OnInit } from '@angular/core';
import { Subscription } from 'rxjs';
import { AnimeCard, MyanimeService } from '../../../../services/myanime.service';

@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
  selector: 'app-populares',
  templateUrl: './populares.component.html',
  styleUrls: ['../anime-page.css']
})
export class PopularesComponent implements OnInit, OnDestroy {
  populares: AnimeCard[] = [];
  isLoading = true;
  isError = false;
  rateLimited = false;
  hasMore = false;
  loadingMore = false;
  loadMoreError = '';
  private page = 0;
  private request?: Subscription;

  constructor(private animeService: MyanimeService) {}

  ngOnInit(): void { this.load(); }
  ngOnDestroy(): void { this.request?.unsubscribe(); }

  load(): void {
    this.fetchPage(1);
  }

  loadMore(): void {
    if (this.hasMore && !this.loadingMore) this.fetchPage(this.page + 1);
  }

  private fetchPage(page: number): void {
    const first = page === 1;
    this.request?.unsubscribe();
    this.isLoading = first;
    this.loadingMore = !first;
    this.isError = this.rateLimited = false;
    this.loadMoreError = '';
    this.request = this.animeService.obtenerPopulares(page).subscribe({
      next: ({ data, more }) => {
        const titles = new Map((first ? [] : this.populares).map(anime => [anime.id, anime]));
        for (const anime of data) if (!titles.has(anime.id)) titles.set(anime.id, anime);
        this.populares = [...titles.values()];
        this.page = page;
        this.hasMore = more;
        this.isLoading = this.loadingMore = false;
      },
      error: error => {
        this.isLoading = this.loadingMore = false;
        this.rateLimited = error.status === 429;
        if (first) this.isError = true;
        else this.loadMoreError = this.rateLimited ? 'MyAnimeList ha limitado las consultas. Inténtalo en un momento.' :
          'No se pudo cargar la siguiente página.';
      }
    });
  }
}
