import { SkipKind, VideoMarkers } from '../../interfaces/video-markers';

export class PlaybackMarkers {
  markers: VideoMarkers = {};
  feedback = '';
  private key = '';

  load(accountId: string | number | undefined | null, path: string): void {
    this.key = 'nehli.videoMarkers:' + accountId + ':' + path;
    this.feedback = '';
    try {
      this.markers = JSON.parse(localStorage.getItem(this.key) || '{}') ?? {};
    } catch {
      this.markers = {};
    }
  }

  set(kind: SkipKind, point: 'start' | 'end', time: number): boolean {
    const segment = { ...this.markers[kind], [point]: time };
    if (segment.start !== undefined && segment.end !== undefined && segment.end <= segment.start + .25) {
      this.feedback = 'El final debe estar después del inicio.';
      return false;
    }

    this.markers = { ...this.markers, [kind]: segment };
    this.persist();
    return true;
  }

  clear(kind: SkipKind): void {
    const { [kind]: removed, ...markers } = this.markers;
    this.markers = markers;
    this.persist();
  }

  private persist(): void {
    try {
      localStorage.setItem(this.key, JSON.stringify(this.markers));
      this.feedback = 'Marcas guardadas en este dispositivo.';
    } catch {
      this.feedback = 'Las marcas se aplicarán durante esta reproducción.';
    }
  }
}
