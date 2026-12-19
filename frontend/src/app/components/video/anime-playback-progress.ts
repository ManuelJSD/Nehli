import { finalize, map, of, Subscription, switchMap } from 'rxjs';
import type { AnimePlaybackEpisode, AnimeTracking, MalService } from '../../services/mal.service';

export function watchedTracking(tracking: AnimeTracking, episode: number, totalEpisodes: number): AnimeTracking | undefined {
  if (!Number.isSafeInteger(episode) || episode < 1 || episode <= tracking.episodes) return undefined;
  const limit = Math.min(totalEpisodes > 0 ? totalEpisodes : 10000, 10000);
  if (episode > limit) return undefined;
  const status = totalEpisodes > 0 && episode === totalEpisodes ? 'completed' :
    tracking.status === 'plan_to_watch' ? 'watching' : tracking.status;
  return { ...tracking, episodes: episode, status };
}

type MalPlaybackProgress = Pick<MalService,
  'autoProgress' | 'playbackEpisode' | 'markPlaybackEpisode' | 'playbackEpisodeDetails' | 'save'>;

export class AnimePlaybackProgress {
  episode?: AnimePlaybackEpisode;
  feedback = '';
  error = '';
  syncFeedback = '';
  syncError = '';
  private path = '';
  private lookup?: Subscription;
  private readonly writes = new Subscription();
  private readonly pending = new Set<string>();
  private readonly syncing = new Set<string>();
  private syncGeneration = 0;

  constructor(
    private readonly mal: MalPlaybackProgress,
    private readonly category: string,
    private readonly title: string
  ) {}

  get saving(): boolean { return this.pending.has(this.path); }
  get syncingWatched(): boolean { return this.syncing.has(this.path); }

  select(path: string): void {
    this.lookup?.unsubscribe();
    this.path = path;
    this.episode = undefined;
    this.feedback = '';
    this.error = '';
    this.syncGeneration++;
    this.syncFeedback = '';
    this.syncError = '';
  }

  clearSyncFeedback(): void {
    this.syncGeneration++;
    this.syncFeedback = '';
    this.syncError = '';
  }

  check(): void {
    if (!this.path || this.saving) return;
    this.select(this.path);
    if (this.mal.autoProgress) {
      this.mark(true);
      return;
    }
    this.lookup = this.mal.playbackEpisode({ category: this.category, title: this.title, path: this.path })
      .subscribe({
        next: episode => { this.episode = episode ?? undefined; },
        error: () => {}
      });
  }

  mark(automatic = false): void {
    const path = this.path;
    if (!path || this.saving || (!automatic && !this.episode)) return;
    this.pending.add(path);
    this.error = '';
    this.writes.add(this.mal.markPlaybackEpisode({ category: this.category, title: this.title, path })
      .pipe(finalize(() => this.pending.delete(path))).subscribe({
        next: episode => {
          if (path !== this.path) return;
          this.episode = undefined;
          if (episode) this.feedback = 'Episodio ' + episode.number + ' de ' + episode.title + ' marcado como visto en MyAnimeList.';
          else if (!automatic) this.feedback = 'El episodio ya no está pendiente de actualizar en MyAnimeList.';
        },
        error: error => {
          if (path === this.path && (!automatic || (error.status !== 409 && error.status !== 503))) {
            this.error = error.error?.message || 'No se pudo actualizar MyAnimeList.';
          }
        }
      }));
  }

  syncWatched(path: string): void {
    if (!path || this.syncing.has(path)) return;
    this.syncing.add(path);
    const generation = this.syncGeneration;
    if (path === this.path) {
      this.syncFeedback = '';
      this.syncError = '';
    }
    this.writes.add(this.mal.playbackEpisodeDetails({ category: this.category, title: this.title, path }).pipe(
      switchMap(details => {
        const tracking = details?.tracking;
        if (!details || !tracking) return of(undefined);
        const entry = watchedTracking(tracking, details.number, details.totalEpisodes || 0);
        if (!entry) return of(undefined);
        return this.mal.save(details.id, entry).pipe(map(() => details.number));
      }),
      finalize(() => this.syncing.delete(path))
    ).subscribe({
      next: number => {
        if (number === undefined || path !== this.path || generation !== this.syncGeneration) return;
        this.syncFeedback = 'Episodio ' + number + ' marcado como visto en MyAnimeList.';
        if (this.episode?.number === number) this.episode = undefined;
      },
      error: error => {
        if (path === this.path && generation === this.syncGeneration && ![409, 503].includes(error.status)) {
          this.syncError = error.error?.message || 'No se pudo actualizar MyAnimeList.';
        }
      }
    }));
  }

  dispose(): void {
    this.lookup?.unsubscribe();
    this.writes.unsubscribe();
  }
}
