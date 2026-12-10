import { ChangeDetectionStrategy, Component, OnDestroy, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { catchError, EMPTY, exhaustMap, finalize, Subscription, timer } from 'rxjs';
import { videoFiles } from '../../interfaces/catalog-navigation';
import { Video } from '../../interfaces/video.interface';
import { VideoService } from '../../services/video.service';
import { PreparationJob, PreparationState, VideoPreparationService } from '../../services/video-preparation.service';

@Component({
  selector: 'app-video-preparation',
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [FormsModule],
  templateUrl: './video-preparation.component.html',
  styleUrl: './video-preparation.component.css'
})
export class VideoPreparationComponent implements OnDestroy {
  private readonly preparation = inject(VideoPreparationService);
  private readonly videos = inject(VideoService);
  private readonly requests = new Subscription();
  private polling?: Subscription;
  catalog: Video = {};
  category = '';
  title = '';
  path = '';
  jobs: PreparationJob[] = [];
  pausedForPlayback = false;
  loading = false;
  saving = false;
  cancelling = false;
  confirmCancelAll = false;
  error = '';
  queueError = '';
  cancelError = '';
  message = '';
  readonly states: Record<PreparationState, string> = {
    queued: 'En cola', running: 'Preparando', paused: 'En pausa', ready: 'Listo', failed: 'Falló', cancelled: 'Cancelado'
  };

  get categories(): string[] { return Object.keys(this.catalog); }
  get titles(): string[] { return Object.keys(this.catalog[this.category] ?? {}).sort((a, b) => a.localeCompare(b, 'es')); }
  get episodes() {
    const entry = this.catalog[this.category]?.[this.title];
    return entry ? videoFiles(entry).sort((a, b) => a.name.localeCompare(b.name, 'es', { numeric: true })) : [];
  }

  get hasPendingJobs(): boolean { return this.jobs.some(job => this.canCancel(job)); }

  canCancel(job: PreparationJob): boolean {
    return job.state === 'queued' || job.state === 'running' || job.state === 'paused';
  }

  toggle(open: boolean): void {
    this.polling?.unsubscribe();
    if (!open) {
      this.confirmCancelAll = false;
      return;
    }
    if (!this.categories.length && !this.loading) this.loadCatalog();
    this.polling = timer(0, 2500).pipe(exhaustMap(() => this.preparation.status().pipe(catchError(() => {
      this.queueError = 'No se pudo consultar la cola.';
      return EMPTY;
    })))).subscribe(result => {
      this.jobs = result.jobs;
      if (!this.hasPendingJobs) this.confirmCancelAll = false;
      this.pausedForPlayback = result.pausedForPlayback;
      this.queueError = '';
    });
  }

  loadCatalog(): void {
    this.loading = true;
    this.error = '';
    this.requests.add(this.videos.getVideos().pipe(finalize(() => this.loading = false)).subscribe({
      next: catalog => this.catalog = catalog,
      error: () => this.error = 'No se pudo cargar la biblioteca.'
    }));
  }

  enqueue(): void {
    if (!this.title || this.saving || this.cancelling) return;
    this.saving = true;
    this.message = '';
    this.error = '';
    this.requests.add(this.preparation.enqueue(this.category, this.title, this.path || undefined)
      .pipe(finalize(() => this.saving = false)).subscribe({
        next: ({ added }) => this.message = added ? (added === 1 ? '1 vídeo añadido a la cola.' : added + ' vídeos añadidos a la cola.') : 'La selección ya está en la cola.',
        error: () => this.error = 'No se pudo añadir la selección a la cola.'
      }));
  }

  cancel(id?: string): void {
    if (this.saving || this.cancelling || (id === undefined && !this.confirmCancelAll)) return;
    this.cancelling = true;
    this.message = '';
    this.cancelError = '';
    this.requests.add(this.preparation.cancel(id).pipe(finalize(() => this.cancelling = false)).subscribe({
      next: ({ cancelled }) => {
        this.confirmCancelAll = false;
        this.message = cancelled === 1 ? '1 vídeo cancelado.' :
          cancelled ? cancelled + ' vídeos cancelados.' : 'La selección ya no estaba pendiente.';
        if (this.polling && !this.polling.closed) this.toggle(true);
      },
      error: () => this.cancelError = 'No se pudo completar la cancelación.'
    }));
  }

  ngOnDestroy(): void {
    this.polling?.unsubscribe();
    this.requests.unsubscribe();
  }
}
