import { WatchProgress } from '../../interfaces/video.interface';
import { WatchProgressService } from '../../services/watch-progress.service';

type ProgressPoint = Pick<WatchProgress, 'position' | 'completed'>;

export class PlaybackProgress {
  readonly episodes = new Map<string, WatchProgress>();
  private lastProgress?: ProgressPoint;
  private lastProgressAt = 0;

  constructor(private readonly service: Pick<WatchProgressService, 'save'>) {}

  mergeSeries(rows: WatchProgress[]): void {
    for (const row of rows) {
      if (!this.episodes.has(row.path)) this.episodes.set(row.path, row);
    }
  }

  startEpisode(): void {
    this.lastProgress = undefined;
    this.lastProgressAt = Date.now();
  }

  restore(saved: WatchProgress | null, duration: number): number {
    if (saved) this.episodes.set(saved.path, saved);
    const position = saved && !saved.completed && saved.position < duration ? saved.position : 0;
    if (position > 0) this.lastProgress = { position, completed: false };
    return position;
  }

  shouldSavePeriodically(): boolean {
    return Date.now() - this.lastProgressAt >= 10000;
  }

  save(path: string, current: number | undefined, duration: number | undefined, completed: boolean): void {
    if (this.episodes.get(path)?.completed) return;
    if (!duration || !Number.isFinite(duration) || current === undefined || !Number.isFinite(current)) return;

    const position = Math.max(0, Math.min(current, duration));
    if ((!position && !this.lastProgress) ||
        (position === this.lastProgress?.position && completed === this.lastProgress.completed)) return;

    const update = { position, completed };
    this.lastProgress = update;
    this.lastProgressAt = Date.now();
    const snapshot = { path, duration, ...update };
    const previous = this.episodes.get(path);
    this.episodes.set(path, snapshot);
    void this.service.save(snapshot, this.lastProgressAt).then(saved => {
      if (saved) return;
      if (this.lastProgress === update) this.lastProgress = undefined;
      if (this.episodes.get(path) !== snapshot) return;
      if (previous) this.episodes.set(path, previous);
      else this.episodes.delete(path);
    });
  }
}
