import { catchError, of, tap, timeout } from 'rxjs';
import type { TrackPreferences } from '../../interfaces/track-preferences';
import type { TrackPreferencesService } from '../../services/track-preferences.service';

export class PlaybackTrackPreferences {
  status = '';
  private preferences?: TrackPreferences;
  private readonly updates: Partial<Record<keyof TrackPreferences, number>> = {};

  constructor(
    private readonly service: Pick<TrackPreferencesService, 'get' | 'save'>,
    private readonly category: string,
    private readonly series: string
  ) {}

  load() {
    if (this.preferences) return of(this.preferences);
    return this.service.get(this.category, this.series).pipe(
      timeout(2500),
      tap(preferences => { this.preferences ??= preferences; }),
      catchError(() => of(undefined))
    );
  }

  remember<K extends keyof TrackPreferences>(kind: K, preference: NonNullable<TrackPreferences[K]>): void {
    this.preferences = { ...this.preferences, [kind]: preference };
    const update = (this.updates[kind] ?? 0) + 1;
    this.updates[kind] = update;
    this.status = '';
    void this.service.save(this.category, this.series, kind, preference).then(saved => {
      if (!saved && this.updates[kind] === update) {
        this.status = 'No se pudo guardar la preferencia para esta serie.';
      }
    });
  }
}
