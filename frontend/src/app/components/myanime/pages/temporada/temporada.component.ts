import { ChangeDetectionStrategy, Component, OnDestroy, OnInit } from '@angular/core';
import { Subscription } from 'rxjs';
import { AnimeCard, MyanimeService } from '../../../../services/myanime.service';
import { MalService, animeFormats } from 'src/app/services/mal.service';

@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
  selector: 'app-temporada',
  templateUrl: './temporada.component.html',
  styleUrls: ['../anime-page.css', './temporada.component.css', '../anime-filter-choices.css']
})
export class TemporadaComponent implements OnInit, OnDestroy {
  Temporadas: AnimeCard[] = [];
  anioSeleccionado = new Date().getFullYear();
  anios = Array.from({ length: this.anioSeleccionado - 1917 + 1 }, (_, index) => this.anioSeleccionado - index);
  readonly seasons = [
    { id: 'winter', label: 'Invierno' }, { id: 'spring', label: 'Primavera' },
    { id: 'summer', label: 'Verano' }, { id: 'fall', label: 'Otoño' }
  ];
  selectedSeason = this.seasons[Math.floor(new Date().getMonth() / 3)].id;
  isLoading = true;
  isError = false;
  rateLimited = false;
  formats: string[] = [];
  genres: number[] = [];
  readonly formatOptions = animeFormats;
  airing = '';
  minScore = '';
  scoreOrder = 'popular';
  hideWatched = false;
  watchedLoading = false;
  watchedMessage = '';
  private watchedIds?: Set<number>;
  private watchedRequest?: Subscription;
  readonly genreOptions = [
    { id: 1, title: 'Acción' }, { id: 2, title: 'Aventuras' }, { id: 4, title: 'Comedia' },
    { id: 8, title: 'Drama' }, { id: 10, title: 'Fantasía' }, { id: 14, title: 'Terror' },
    { id: 62, title: 'Isekai' }, { id: 7, title: 'Misterio' }, { id: 22, title: 'Romance' },
    { id: 24, title: 'Ciencia ficción' }, { id: 36, title: 'Recuentos de la vida' },
    { id: 37, title: 'Sobrenatural' }, { id: 40, title: 'Psicológico' }
  ];
  private request?: Subscription;

  constructor(private animeService: MyanimeService, private mal: MalService) {}

  get seasonTitle(): string {
    return this.seasons.find(season => season.id === this.selectedSeason)?.label + ' de ' + this.anioSeleccionado;
  }

  get filteredSeason(): AnimeCard[] {
    const items = this.Temporadas.filter(item =>
      (!this.hideWatched || !this.watchedIds?.has(item.id)) &&
      (!this.formats.length || this.formats.includes(item.format ?? '')) &&
      (!this.genres.length || this.genres.some(genre => item.genreIds?.includes(genre))) &&
      (!this.airing || item.airingStatus === this.airing) && (!this.minScore || (item.score ?? 0) >= Number(this.minScore)));
    if (this.scoreOrder === 'score') items.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
    if (this.scoreOrder === 'score_asc') items.sort((a, b) => (a.score ?? 11) - (b.score ?? 11));
    return items;
  }

  get activeFilters(): number {
    return [this.formats.length, this.genres.length, this.airing, this.minScore, this.hideWatched].filter(Boolean).length;
  }

  resetFilters(): void {
    this.formats = [];
    this.genres = [];
    this.airing = this.minScore = '';
    this.hideWatched = false;
    this.watchedMessage = '';
    this.watchedRequest?.unsubscribe();
    this.watchedLoading = false;
  }

  toggleWatched(): void {
    this.watchedMessage = '';
    if (this.hideWatched) {
      this.hideWatched = false;
      return;
    }
    this.watchedLoading = true;
    this.watchedRequest = this.mal.completedIds().subscribe({
      next: ids => {
        this.watchedIds = new Set(ids);
        this.hideWatched = true;
        this.watchedLoading = false;
      },
      error: error => {
        this.watchedLoading = false;
        this.watchedMessage = error.status === 409
          ? 'Revisa la vinculación de tu cuenta de MyAnimeList en Seguimiento.'
          : 'No se pudo consultar tu lista de MyAnimeList. Inténtalo de nuevo.';
      }
    });
  }

  toggleChoice<T>(selection: T[], value: T): void {
    const index = selection.indexOf(value);
    if (index < 0) selection.push(value);
    else selection.splice(index, 1);
  }

  ngOnInit(): void { this.load(); }
  ngOnDestroy(): void {
    this.request?.unsubscribe();
    this.watchedRequest?.unsubscribe();
  }

  selectSeason(season: string): void {
    if (this.selectedSeason === season) return;
    this.selectedSeason = season;
    this.load();
  }

  load(): void {
    this.request?.unsubscribe();
    this.isLoading = true;
    this.isError = false;
    this.request = this.animeService.obtenerSeason(this.selectedSeason, this.anioSeleccionado).subscribe({
      next: data => { this.Temporadas = data; this.isLoading = false; },
      error: error => { this.rateLimited = error.status === 429; this.isError = true; this.isLoading = false; }
    });
  }
}
