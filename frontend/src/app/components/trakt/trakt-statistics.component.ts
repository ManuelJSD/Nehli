import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, inject } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { CinemaNavComponent } from './cinema-nav.component';
import { Subscription } from 'rxjs';
import { TraktService, TraktStatistics } from '../../services/trakt.service';

@Component({
  selector: 'app-trakt-statistics',
  imports: [CinemaNavComponent, DecimalPipe, RouterLink],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './trakt-statistics.component.html',
  styleUrls: ['./trakt-tracking.component.css', './trakt-statistics.component.css']
})
export class TraktStatisticsComponent implements OnInit, OnDestroy {
  private readonly trakt = inject(TraktService);
  private readonly monthFormat = new Intl.DateTimeFormat('es', { month: 'short', year: '2-digit', timeZone: 'UTC' });
  private request?: Subscription;
  data?: TraktStatistics;
  loading = true;
  needsConnection = false;
  error = '';
  maxViews = 1;
  maxRatings = 1;
  totalRatings = 0;

  ngOnInit(): void { this.load(); }
  ngOnDestroy(): void { this.request?.unsubscribe(); }

  load(): void {
    this.request?.unsubscribe();
    this.loading = true;
    this.error = '';
    this.needsConnection = false;
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    this.request = this.trakt.statistics(timezone).subscribe({
      next: data => {
        this.data = data;
        this.maxViews = Math.max(1, ...data.months.flatMap(month => [month.movies, month.episodes]));
        this.maxRatings = Math.max(1, ...data.ratings.map(rating => rating.count));
        this.totalRatings = data.ratings.reduce((total, rating) => total + rating.count, 0);
        this.loading = false;
      },
      error: response => {
        this.loading = false;
        this.needsConnection = response.status === 409;
        this.error = response.error?.message || 'No se pudieron cargar las estadísticas de Trakt.';
      }
    });
  }

  monthLabel(month: string): string {
    return this.monthFormat.format(new Date(month + '-01T00:00:00Z'));
  }

  duration(minutes: number): string {
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor(minutes / 60) % 24;
    const remainder = minutes % 60;
    return [days && days + ' d', hours && hours + ' h', (remainder || !minutes) && remainder + ' min']
      .filter(Boolean).join(' ');
  }
}
