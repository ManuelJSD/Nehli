import { finalize, Subscription } from 'rxjs';
import type { AnimePlaybackEpisode, MalService } from '../../services/mal.service';

export class AnimePlaybackProgress {
  episode?: AnimePlaybackEpisode;
  feedback = '';
  error = '';
  private path = '';
  private lookup?: Subscription;
  private readonly writes = new Subscription();
  private readonly pending = new Set<string>();

  constructor(
    private readonly mal: Pick<MalService, 'autoProgress' | 'playbackEpisode' | 'markPlaybackEpisode'>,
    private readonly category: string,
    private readonly title: string
  ) {}

  get saving(): boolean { return this.pending.has(this.path); }

  select(path: string): void {
    this.lookup?.unsubscribe();
    this.path = path;
    this.episode = undefined;
    this.feedback = '';
    this.error = '';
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

  dispose(): void {
    this.lookup?.unsubscribe();
    this.writes.unsubscribe();
  }
}
