import { DecimalPipe } from '@angular/common';
import { Component, input, output, signal } from '@angular/core';
import { videoLink } from 'src/app/interfaces/catalog-navigation';
import { RouterLink } from '@angular/router';
import { AnimeCard } from 'src/app/services/myanime.service';

@Component({
  selector: 'app-tarjetas',
  imports: [DecimalPipe, RouterLink],
  templateUrl: './tarjetas.component.html',
  styleUrls: ['./tarjetas.component.css']
})
export class TarjetasComponent {

  readonly data = input.required<AnimeCard>();
  readonly compare = input(false);
  readonly selected = input(false);
  readonly comparisonFull = input(false);
  readonly compareToggle = output<void>();
  readonly videoLink = videoLink;
  readonly preview = output<boolean>();
  readonly failedCover = signal<string | null>(null);
}
