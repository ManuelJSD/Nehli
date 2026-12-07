import { ChangeDetectionStrategy, Component, OnDestroy, OnInit } from '@angular/core';
import { Subscription } from 'rxjs';
import { AnimeCard, MyanimeService } from '../../../../services/myanime.service';

interface Genre {
  name: string;
  id: number;
}

@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
  selector: 'app-generos',
  templateUrl: './generos.component.html',
  styleUrls: ['../anime-page.css']
})
export class GenerosComponent implements OnInit, OnDestroy {
  readonly generos: Genre[] = [
    { name: 'Acción', id: 1 }, { name: 'Aventuras', id: 2 },
    { name: 'Comedia', id: 4 }, { name: 'Misterio', id: 7 }, { name: 'Drama', id: 8 },
    { name: 'Fantasía', id: 10 }, { name: 'Terror', id: 14 }, { name: 'Mecha', id: 18 },
    { name: 'Música', id: 19 }, { name: 'Romance', id: 22 }, { name: 'Escolar', id: 23 },
    { name: 'Ciencia ficción', id: 24 }, { name: 'Deportes', id: 30 }, { name: 'Recuentos de la vida', id: 36 },
    { name: 'Sobrenatural', id: 37 }, { name: 'Psicológico', id: 40 }, { name: 'Thriller', id: 41 },
    { name: 'Seinen', id: 42 }, { name: 'Josei', id: 43 }
  ];
  selectedGenero = this.generos[0];
  paginaActual = 1;
  pageCount = 1;
  generosAnime: AnimeCard[] = [];
  isLoading = true;
  isError = false;
  rateLimited = false;
  private request?: Subscription;

  constructor(private animeService: MyanimeService) {}

  ngOnInit(): void { this.load(); }
  ngOnDestroy(): void { this.request?.unsubscribe(); }

  selectGenre(genre: Genre): void {
    this.selectedGenero = genre;
    this.paginaActual = 1;
    this.load();
  }

  selectPage(page: number): void {
    if (page < 1 || page > this.pageCount) return;
    this.paginaActual = page;
    this.load();
  }

  load(): void {
    this.request?.unsubscribe();
    this.isLoading = true;
    this.isError = false;
    this.request = this.animeService.obtenerGeneros(this.selectedGenero.id, this.paginaActual).subscribe({
      next: result => {
        this.generosAnime = result.data;
        this.pageCount = result.pagination.last_visible_page;
        this.isLoading = false;
      },
      error: error => { this.rateLimited = error.status === 429; this.isError = true; this.isLoading = false; }
    });
  }
}
