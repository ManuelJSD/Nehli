import { VideoPreparationService } from '../../services/video-preparation.service';

const reportIntervalMs = 5000;

export class PlaybackActivity {
  private readonly id = Array.from(crypto.getRandomValues(new Uint8Array(16)),
    byte => byte.toString(16).padStart(2, '0')).join('');
  private sequence = 0;
  private lastReport = 0;
  private heartbeat?: ReturnType<typeof setInterval>;

  constructor(private readonly preparation: Pick<VideoPreparationService, 'reportPlayback'>) {}

  start(): void {
    if (this.heartbeat !== undefined) return;
    this.report(true);
    this.heartbeat = setInterval(() => this.refresh(), reportIntervalMs);
  }

  refresh(): void {
    if (this.heartbeat !== undefined && Date.now() - this.lastReport >= reportIntervalMs) {
      this.report(true);
    }
  }

  stop(): void {
    if (this.heartbeat === undefined) return;
    clearInterval(this.heartbeat);
    this.heartbeat = undefined;
    this.report(false);
  }

  private report(active: boolean): void {
    this.lastReport = Date.now();
    this.preparation.reportPlayback(this.id, active, ++this.sequence);
  }
}
