import { Component, computed, input, output, viewChild } from '@angular/core';
import { AnimeCard } from 'src/app/services/myanime.service';
import { AnimeSectionComponent } from '../anime-section/anime-section.component';
import { TarjetasComponent } from '../tarjetas/tarjetas.component';
import { AnimeDetailComponent } from '../anime-detail/anime-detail.component';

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
  readonly rateLimited = input(false);
  readonly compare = input(false);
  readonly selectedIds = input<readonly number[]>([]);
  readonly compareToggle = output<AnimeCard>();
  readonly reload = output<void>();
  readonly artwork = computed(() => this.loading() || this.error() ? [] : this.items().filter(item => item.cover).slice(0, 3));
}
