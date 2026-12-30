import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { CinemaNavComponent } from './cinema-nav.component';
import { Subscription, timeout } from 'rxjs';
import { TraktCalendarItem, TraktDiscoveryTitle, TraktKind, TraktService } from '../../services/trakt.service';

function localDateKey(date: Date): string { return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0'); }
function shiftDate(date: Date, days: number): Date { return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days); }
interface CalendarDay { key: string; label: string; entries: { key: string; item: TraktCalendarItem; time: string }[]; }
type CalendarView = 'agenda' | 'month';
@Component({ selector: 'app-trakt-calendar', imports: [CommonModule, CinemaNavComponent], changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './trakt-calendar.component.html', styleUrls: ['./trakt-tracking.component.css', './trakt-calendar.component.css'] })
export class TraktCalendarComponent implements OnInit, OnDestroy {
  private readonly trakt = inject(TraktService);
  private readonly dayFormat = new Intl.DateTimeFormat('es', { weekday: 'long', day: 'numeric', month: 'long' });
  private readonly timeFormat = new Intl.DateTimeFormat('es', { hour: '2-digit', minute: '2-digit' });
  private readonly rangeFormat = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short', year: 'numeric' });
  private request = new Subscription(); private personalRequest = new Subscription(); private actionRequest?: Subscription;
  type: TraktKind | 'all' = 'all'; view: CalendarView = localStorage.getItem('nehli.cinemaCalendarView') === 'month' ? 'month' : 'agenda';
  start = shiftDate(new Date(), 0); monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  selectedDay = localDateKey(new Date()); days: CalendarDay[] = []; loading = false; error = ''; needsConnection = false;
  busyKey = ''; message = ''; private watched = new Set<string>(); private watchlist = new Set<string>();
  get rangeLabel(): string { return this.view === 'agenda' ? this.rangeFormat.formatRange(this.start, shiftDate(this.start, 6)) : new Intl.DateTimeFormat('es', { month: 'long', year: 'numeric' }).format(this.monthStart); }
  get selectedEntries(): CalendarDay | undefined { return this.days.find(day => day.key === this.selectedDay); }
  get monthCells(): (CalendarDay | null)[] {
    const leading = (new Date(this.monthStart.getFullYear(), this.monthStart.getMonth(), 1).getDay() + 6) % 7;
    return [...Array(leading).fill(null), ...this.days, ...Array((7 - ((leading + this.days.length) % 7)) % 7).fill(null)];
  }
  ngOnInit(): void { this.load(); }
  ngOnDestroy(): void { this.request.unsubscribe(); this.personalRequest.unsubscribe(); this.actionRequest?.unsubscribe(); }
  select(type: TraktKind | 'all'): void { if (type !== this.type) { this.type = type; this.load(); } }
  setView(view: CalendarView): void { this.view = view; localStorage.setItem('nehli.cinemaCalendarView', view); this.load(); }
  moveWeek(direction: -1 | 1): void { this.start = shiftDate(this.start, direction * 7); this.load(); }
  moveMonth(direction: -1 | 1): void { this.monthStart = new Date(this.monthStart.getFullYear(), this.monthStart.getMonth() + direction, 1); this.selectedDay = localDateKey(this.monthStart); this.load(); }
  goToToday(): void { this.start = shiftDate(new Date(), 0); this.monthStart = new Date(); this.selectedDay = localDateKey(new Date()); this.load(); }
  chooseDay(day: CalendarDay): void { this.selectedDay = day.key; }
  episodeLabel(season: number, episode: number): string { return 'T' + String(season).padStart(2, '0') + 'E' + String(episode).padStart(2, '0'); }
  titleKey(item: TraktCalendarItem): string { return item.type + ':' + item.id; }
  watchedKey(item: TraktCalendarItem): string { return item.episode ? this.titleKey(item) + ':' + item.episode.season + ':' + item.episode.episode : this.titleKey(item); }
  isWatched(item: TraktCalendarItem): boolean { return this.watched.has(this.watchedKey(item)); }
  isWatchlisted(item: TraktCalendarItem): boolean { return this.watchlist.has(this.titleKey(item)); }
  load(): void {
    this.request.unsubscribe(); this.request = new Subscription(); this.personalRequest.unsubscribe(); this.personalRequest = new Subscription();
    this.loading = true; this.error = ''; this.needsConnection = false; this.message = ''; this.days = [];
    const types: TraktKind[] = this.type === 'all' ? ['show', 'movie'] : [this.type];
    const start = this.view === 'agenda' ? this.start : this.monthStart;
    const count = this.view === 'agenda' ? 7 : new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
    const requestStart = localDateKey(start);
    const requestDays = this.view === 'agenda' ? 7 : count;
    const items: TraktCalendarItem[] = []; let remaining = types.length;
    for (const type of types) {
      const request = this.trakt.calendar(type, requestStart, requestDays).subscribe({
        next: result => {
          const from = localDateKey(start); const to = localDateKey(shiftDate(start, count));
          items.push(...result.items.filter(item => {
            const date = item.episode ? new Date(item.date) : undefined;
            const key = item.episode ? localDateKey(date!) : item.date.slice(0, 10);
            return (!date || Number.isFinite(date.getTime())) && key >= from && key < to;
          }).map(item => ({ ...item, type })));
          if (--remaining === 0) { this.days = this.groupDays(items, start, count); this.loading = false; this.loadPersonal(items); }
        },
        error: response => { this.needsConnection ||= type === 'show' && response.status === 409; this.error ||= response.error?.message || 'No se pudo cargar el calendario de Trakt.'; if (--remaining === 0) this.loading = false; }
      }); this.request.add(request);
    }
  }
  toggleWatchlist(item: TraktCalendarItem): void {
    if (this.busyKey) return; const key = this.titleKey(item); const removing = this.watchlist.has(key); this.busyKey = key; this.actionRequest?.unsubscribe();
    this.actionRequest = this.trakt.watchlist(removing ? 'remove' : 'add', this.asTitle(item)).pipe(timeout(15_000)).subscribe({
      next: () => { removing ? this.watchlist.delete(key) : this.watchlist.add(key); this.message = removing ? 'Quitado de tu watchlist.' : 'Añadido a tu watchlist.'; this.busyKey = ''; },
      error: error => { this.message = error?.error?.message || 'No se pudo actualizar tu watchlist.'; this.busyKey = ''; }
    });
  }
  markWatched(item: TraktCalendarItem): void {
    if (this.busyKey || this.isWatched(item)) return; const key = this.watchedKey(item); this.busyKey = key; this.actionRequest?.unsubscribe();
    this.actionRequest = this.trakt.sync('history', this.asTitle(item), item.episode ?? {}).pipe(timeout(15_000)).subscribe({
      next: () => { this.watched.add(key); this.message = item.episode ? 'Episodio marcado como visto.' : 'Marcado como visto en Trakt.'; this.busyKey = ''; },
      error: error => { this.message = error?.error?.message || 'No se pudo marcar como visto.'; this.busyKey = ''; }
    });
  }
  private asTitle(item: TraktCalendarItem): TraktDiscoveryTitle { return { id: item.id, type: item.type!, title: item.title, year: item.year, overview: '', rating: null, runtime: null, poster: null }; }
  private loadPersonal(items: TraktCalendarItem[]): void {
    const titles = new Map(items.map(item => [this.titleKey(item), item]));
    for (const [key, item] of titles) this.personalRequest.add(this.trakt.personal(this.asTitle(item), true).subscribe({
      next: personal => { for (const entry of personal.episodes) this.watched.add(key + ':' + entry.season + ':' + entry.episode); if (personal.watched) this.watched.add(key); }, error: () => undefined
    }));
  }
  private groupDays(items: TraktCalendarItem[], start: Date, count: number): CalendarDay[] {
    const days = new Map<string, CalendarDay>();
    for (let offset = 0; offset < count; offset++) { const date = shiftDate(start, offset); const key = localDateKey(date); days.set(key, { key, label: this.dayFormat.format(date), entries: [] }); }
    for (const item of items) {
      const date = item.episode ? new Date(item.date) : undefined;
      if (date && !Number.isFinite(date.getTime())) continue;
      const group = days.get(item.episode ? localDateKey(date!) : item.date.slice(0, 10));
      const key = item.episode ? item.id + ':' + item.episode.season + ':' + item.episode.episode : String(item.id);
      group?.entries.push({ key: item.type + ':' + key, item, time: date ? this.timeFormat.format(date) : '' });
    }
    return [...days.values()];
  }
}
