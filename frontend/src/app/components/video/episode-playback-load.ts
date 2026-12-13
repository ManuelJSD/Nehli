import { catchError, forkJoin, of, Subscription, timeout } from 'rxjs';
import type { TrackPreferences } from '../../interfaces/track-preferences';
import type { VideoMetadata, WatchProgress } from '../../interfaces/video.interface';
import type { VideoService } from '../../services/video.service';
import type { WatchProgressService } from '../../services/watch-progress.service';
import type { PlaybackTrackPreferences } from './playback-track-preferences';

interface EpisodePlaybackData {
  metadata: VideoMetadata;
  progress: WatchProgress | null;
  preferences?: TrackPreferences;
}

export class EpisodePlaybackLoad {
  private request?: Subscription;

  constructor(
    private readonly video: Pick<VideoService, 'getVideoMetadata'>,
    private readonly progress: Pick<WatchProgressService, 'get'>,
    private readonly preferences: Pick<PlaybackTrackPreferences, 'load'>
  ) {}

  start(path: string, result: { next(data: EpisodePlaybackData): void; error(): void }): void {
    this.cancel();
    this.request = forkJoin({
      metadata: this.video.getVideoMetadata(path),
      progress: this.progress.get(path).pipe(timeout(2500), catchError(() => of(null))),
      preferences: this.preferences.load()
    }).subscribe(result);
  }

  cancel(): void {
    this.request?.unsubscribe();
    this.request = undefined;
  }
}
