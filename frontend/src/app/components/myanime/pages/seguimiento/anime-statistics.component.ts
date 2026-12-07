import { CommonModule } from '@angular/common';
import { Component, computed, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { videoLink } from 'src/app/interfaces/catalog-navigation';
import { AnimeRanking, AnimeScoreGroup, AnimeStatistics, animeStatuses } from 'src/app/services/mal.service';

const formatLabels: Record<string, string> = {
  tv: 'Series de TV', movie: 'Películas', ova: 'OVA', ona: 'ONA', special: 'Especiales',
  tv_special: 'Especiales de TV', music: 'Vídeos musicales', unknown: 'Sin formato'
};

@Component({
  selector: 'app-anime-statistics',
  imports: [CommonModule, RouterLink],
  templateUrl: './anime-statistics.component.html',
  styleUrl: './anime-statistics.component.css'
})
export class AnimeStatisticsComponent {
  readonly data = input.required<AnimeStatistics>();
  readonly statusLabels = animeStatuses;
  readonly videoLink = videoLink;
  readonly score = signal<AnimeScoreGroup | undefined>(undefined);
  readonly rankingOrder = signal<'count' | 'mean'>('count');
  readonly selectedDecade = signal('all');
  readonly decade = computed(() => this.data().decades.find(group => String(group.decade) === this.selectedDecade()));
  readonly topGenres = computed(() => this.rank((this.decade() ?? this.data()).genres));
  readonly topStudios = computed(() => this.rank((this.decade() ?? this.data()).studios));
  readonly comparisonView = signal<'higher' | 'lower'>('higher');
  readonly pendingView = signal<'all' | 'local'>('all');
  readonly pendingLimit = signal(8);
  readonly available = computed(() => this.data().pending.filter(item => item.localEpisode));
  readonly closeToFinishing = computed(() => this.data().pending.filter(item => item.remaining === 1).length);
  readonly pending = computed(() => this.pendingView() === 'local' ? this.available() : this.data().pending);
  readonly scorePeak = computed(() => Math.max(1, ...this.data().scores.map(group => group.titles.length)));
  readonly yearPeak = computed(() => Math.max(1, ...this.data().years.map(group => group.count)));
  readonly formats = computed(() => this.data().formats.map(group => ({
    ...group, name: formatLabels[group.label] ?? 'Otros formatos'
  })));
  readonly formatTimes = computed(() => this.formats().filter(format => format.episodes > 0)
    .sort((a, b) => b.seconds - a.seconds || b.episodes - a.episodes));
  readonly duration = computed(() => this.formatDuration(this.data().seconds));

  formatDuration(seconds: number): string {
    const minutes = Math.round(seconds / 60);
    if (!minutes) return seconds ? '< 1 min' : '—';
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor(minutes % 1440 / 60);
    if (days) return days + ' d' + (hours ? ' ' + hours + ' h' : '');
    return hours ? hours + ' h ' + minutes % 60 + ' min' : minutes + ' min';
  }

  selectPending(view: 'all' | 'local'): void {
    this.pendingView.set(view);
    this.pendingLimit.set(8);
  }

  showMorePending(): void {
    this.pendingLimit.update(limit => limit + 8);
  }

  statusLabel(status: string): string {
    return this.statusLabels.find(item => item.id === status)?.label ?? '';
  }

  selectScore(group: AnimeScoreGroup): void {
    this.score.update(previous => previous?.score === group.score ? undefined : group);
  }

  private rank(groups: AnimeRanking[]): AnimeRanking[] {
    const order = this.rankingOrder();
    return groups.filter(group => order === 'count' || group.mean !== null).sort((a, b) => {
      const difference = order === 'count' ? b.count - a.count : (b.mean ?? 0) - (a.mean ?? 0);
      return difference || b.rated - a.rated || a.name.localeCompare(b.name);
    }).slice(0, 8);
  }
}
