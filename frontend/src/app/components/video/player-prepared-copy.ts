import { Subscription } from 'rxjs';
import type { VideoPreparationService } from '../../services/video-preparation.service';

export type PreparedCopyStatus = 'idle' | 'checking' | 'available' | 'unavailable' | 'error';

export class PlayerPreparedCopy {
  id?: string;
  status: PreparedCopyStatus = 'idle';
  confirmRemoval = false;
  busy = false;
  message = '';
  private path?: string;
  private lookup?: Subscription;

  constructor(private readonly service: Pick<VideoPreparationService, 'currentCopy' | 'removeCopy'>) {}

  load(path?: string): void {
    this.dispose();
    this.path = path;
    this.id = undefined;
    this.status = 'idle';
    this.confirmRemoval = false;
    this.message = '';
    if (!path) return;

    this.status = 'checking';
    this.lookup = this.service.currentCopy(path).subscribe({
      next: copy => {
        const available = copy.available && Boolean(copy.id);
        this.id = available ? copy.id : undefined;
        this.status = available ? 'available' : 'unavailable';
      },
      error: () => {
        this.id = undefined;
        this.status = 'error';
      }
    });
  }

  remove(playing: boolean): void {
    const { id, path } = this;
    if (!id || !path || !this.confirmRemoval || this.busy) return;
    if (playing) {
      this.message = 'Espera a que termine la reproducción o pausa el vídeo.';
      return;
    }

    this.busy = true;
    this.message = '';
    this.service.removeCopy(id).subscribe({
      next: () => {
        this.busy = false;
        if (this.path !== path) return;
        this.lookup?.unsubscribe();
        this.id = undefined;
        this.status = 'unavailable';
        this.confirmRemoval = false;
        this.message = 'Copia preparada eliminada. El original se conserva.';
      },
      error: response => {
        this.busy = false;
        if (this.path !== path) return;
        this.message = response.error?.message || 'No se pudo eliminar la copia preparada.';
      }
    });
  }

  dispose(): void {
    this.lookup?.unsubscribe();
    this.lookup = undefined;
    this.path = undefined;
  }
}
