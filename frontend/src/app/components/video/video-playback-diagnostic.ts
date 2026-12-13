import { Observable, Subscription } from 'rxjs';
import type { PlaybackDiagnostic } from '../../services/video.service';

export class VideoPlaybackDiagnostic {
  open = false;
  data?: PlaybackDiagnostic | null;
  startupMs?: number;
  error = false;
  private id?: string;
  private started = 0;
  private request?: Subscription;

  constructor(private readonly fetchDiagnostic: (id: string) => Observable<PlaybackDiagnostic | null>) {}

  begin(enabled: boolean): string | undefined {
    this.dispose();
    this.data = undefined;
    this.startupMs = undefined;
    this.error = false;
    if (enabled) {
      this.id = Array.from(crypto.getRandomValues(new Uint8Array(16)),
        byte => byte.toString(16).padStart(2, '0')).join('');
      this.started = performance.now();
    }
    return this.id;
  }

  recordStart(): void {
    if (!this.id || this.startupMs !== undefined) return;
    this.startupMs = Math.round(performance.now() - this.started);
    if (this.open) this.refresh();
  }

  toggle(): void {
    this.open = !this.open;
    if (this.open) this.refresh();
  }

  refresh(): void {
    if (!this.id) return;
    this.request?.unsubscribe();
    this.error = false;
    this.request = this.fetchDiagnostic(this.id).subscribe({
      next: data => { this.data = data; },
      error: () => { this.error = true; }
    });
  }

  dispose(): void {
    this.request?.unsubscribe();
    this.request = undefined;
    this.id = undefined;
  }

  get modeLabel(): string {
    if (!this.data) return 'Esperando datos del servidor…';
    if (this.data.mode === 'direct') return 'Reproducción directa';
    if (this.data.mode === 'remux') return 'Cambio de contenedor sin recodificar el vídeo';
    if (this.data.mode === 'transcode') return 'Conversión con FFmpeg';
    return this.data.counters.hit ? 'Segmentos en caché' : 'Segmento compartido';
  }
}
