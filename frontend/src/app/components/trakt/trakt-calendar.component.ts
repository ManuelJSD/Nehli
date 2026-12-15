import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, inject } from '@angular/core';
import { CinemaNavComponent } from './cinema-nav.component';
import { Subscription } from 'rxjs';
import { TraktCalendarItem, TraktKind, TraktService } from '../../services/trakt.service';

function localDateKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return date.getFullYear() + '-' + month + '-' + day;
}

function shiftDate(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

interface CalendarDay {
  key: string;
  label: string;
  entries: { key: string; item: TraktCalendarItem; time: string }[];
}

@Component({
  selector: 'app-trakt-calendar',
  imports: [CinemaNavComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './trakt-calendar.component.html',
  styleUrls: ['./trakt-tracking.component.css', './trakt-calendar.component.css']
})
export class TraktCalendarComponent implements OnInit, OnDestroy {
  private readonly trakt = inject(TraktService);
  private readonly dayFormat = new Intl.DateTimeFormat('es', { weekday: 'long', day: 'numeric', month: 'long' });
  private readonly timeFormat = new Intl.DateTimeFormat('es', { hour: '2-digit', minute: '2-digit' });
  private readonly rangeFormat = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short', year: 'numeric' });
  private request?: Subscription;
  type: TraktKind = 'show';
  start = shiftDate(new Date(), 0);
  days: CalendarDay[] = [];
  loading = false;
  error = '';
  needsConnection = false;

  get rangeLabel(): string {
    return this.rangeFormat.formatRange(this.start, shiftDate(this.start, 6));
  }

  ngOnInit(): void { this.load(); }
  ngOnDestroy(): void { this.request?.unsubscribe(); }

  select(type: TraktKind): void {
    if (type === this.type) return;
    this.type = type;
    this.load();
  }

  moveWeek(direction: -1 | 1): void {
    this.start = shiftDate(this.start, direction * 7);
    this.load();
  }

  goToToday(): void {
    this.start = shiftDate(new Date(), 0);
    this.load();
  }

  load(): void {
    this.request?.unsubscribe();
    this.loading = true;
    this.error = '';
    this.needsConnection = false;
    this.request = this.trakt.calendar(this.type, localDateKey(this.start)).subscribe({
      next: ({ items }) => { this.days = this.groupDays(items); this.loading = false; },
      error: response => {
        this.loading = false;
        this.needsConnection = this.type === 'show' && response.status === 409;
        this.error = response.error?.message || 'No se pudo cargar el calendario de Trakt.';
      }
    });
  }

  episodeLabel(season: number, episode: number): string {
    return 'T' + String(season).padStart(2, '0') + 'E' + String(episode).padStart(2, '0');
  }

  private groupDays(items: TraktCalendarItem[]): CalendarDay[] {
    const days = new Map<string, CalendarDay>();
    for (let offset = 0; offset < 7; offset++) {
      const date = shiftDate(this.start, offset);
      const key = localDateKey(date);
      days.set(key, { key, label: this.dayFormat.format(date), entries: [] });
    }
    for (const item of items) {
      const episode = item.episode;
      const date = episode ? new Date(item.date) : undefined;
      if (date && !Number.isFinite(date.getTime())) continue;
      const group = days.get(date ? localDateKey(date) : item.date);
      const key = episode ? item.id + ':' + episode.season + ':' + episode.episode : String(item.id);
      group?.entries.push({ key, item, time: date ? this.timeFormat.format(date) : '' });
    }
    return [...days.values()].filter(day => day.entries.length);
  }
}
