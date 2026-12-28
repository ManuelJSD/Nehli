import { DecimalPipe } from '@angular/common';
import { Component, computed, input, output, signal } from '@angular/core';
import { videoLink } from 'src/app/interfaces/catalog-navigation';
import { RouterLink } from '@angular/router';
import { AnimeCard } from 'src/app/services/myanime.service';
import { animeFormats, animeStatuses } from 'src/app/services/mal.service';
import { broadcastLabel } from '../../anime-broadcast';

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
  readonly quickActions = input(false);
  readonly actionBusy = input(false);
  readonly compareToggle = output<void>();
  readonly dismissAnime = output<void>();
  readonly planAnime = output<void>();
  readonly moreLike = output<void>();
  readonly videoLink = videoLink;
  readonly preview = output<boolean>();
  readonly failedCover = signal<string | null>(null);
  readonly planned = computed(() => this.data().trackingStatus === 'plan_to_watch');
  readonly trackingLabel = computed(() => {
    const status = this.data().trackingStatus;
    if (!status) return '';
    return animeStatuses.find(entry => entry.id === status)?.label ?? status;
  });
  private readonly formatNames = new Map(animeFormats.map(format => [format.id, format.name]));

  formatLabel(format?: string): string {
    return format ? this.formatNames.get(format) ?? '' : '';
  }

  duration(item: AnimeCard): string {
    if (!item.episodes || !item.episodeDuration) return '';
    const minutes = Math.round(item.episodes * item.episodeDuration / 60);
    if (minutes < 60) return minutes + ' min';
    const hours = Math.floor(minutes / 60);
    return hours + ' h' + (minutes % 60 ? ' ' + minutes % 60 + ' min' : '');
  }

  extraLine(item: AnimeCard): string {
    const parts = [this.formatLabel(item.format), this.duration(item), broadcastLabel(item.broadcast)];
    if (item.studios?.length) parts.push(item.studios.slice(0, 2).join(', '));
    return parts.filter(Boolean).join(' · ');
  }
}
