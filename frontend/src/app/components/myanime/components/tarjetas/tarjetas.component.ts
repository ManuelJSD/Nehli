import { DecimalPipe } from '@angular/common';
import { Component, input, output, signal } from '@angular/core';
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
  readonly preview = output<boolean>();
  readonly failedCover = signal<string | null>(null);
}
