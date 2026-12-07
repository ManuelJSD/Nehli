import { ChangeDetectionStrategy, Component, OnDestroy, OnInit } from '@angular/core';
import { Subscription } from 'rxjs';
import { AnimeCard, MyanimeService } from '../../../../services/myanime.service';

@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
  selector: 'app-temporada',
  templateUrl: './temporada.component.html',
  styleUrls: ['../anime-page.css']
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
  private request?: Subscription;

  constructor(private animeService: MyanimeService) {}

  get seasonTitle(): string {
    return this.seasons.find(season => season.id === this.selectedSeason)?.label + ' de ' + this.anioSeleccionado;
  }

  ngOnInit(): void { this.load(); }
  ngOnDestroy(): void { this.request?.unsubscribe(); }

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
