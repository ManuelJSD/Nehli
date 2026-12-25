import { ChangeDetectionStrategy, Component, OnDestroy, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { catchError, EMPTY, exhaustMap, finalize, Subscription, switchMap, timer } from 'rxjs';
import { videoFiles } from '../../interfaces/catalog-navigation';
import { Video } from '../../interfaces/video.interface';
import { VideoService } from '../../services/video.service';
import { MarkerKind, OpeningJob, OpeningSeason, PreparationJob, PreparationPriority, PreparationState, PreparationStorage, PreparedVideoCopy, ReplacementCheck, PreparationLocation, WatchedCopyPreview, VideoPreparationService } from '../../services/video-preparation.service';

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
  private openingRequest?: Subscription;
  catalog: Video = {};
  category = '';
  title = '';
  path = '';
  jobs: PreparationJob[] = [];
  openingJobs: OpeningJob[] = [];
  openingSeasons: OpeningSeason[] = [];
  openingSeason = '';
  openingBusy = false;
  openingMessage = '';
  openingError = '';
  copies: PreparedVideoCopy[] = [];
  copiesOpen = false;
  copiesLoading = false;
  copiesError = '';
  confirmClearHistory = false;
  pausedForPlayback = false;
  storage?: PreparationStorage;
  loading = false;
  saving = false;
  cancelling = false;
  orderBusy = false;
  expandedOrderId?: string;
  readonly priorityOptions: { value: PreparationPriority; label: string }[] = [
    { value: 'high', label: 'Alta' }, { value: 'normal', label: 'Normal' }, { value: 'low', label: 'Baja' }
  ];
  confirmCancelAll = false;
  confirmRemoveCopyId?: string;
  replacementId?: string;
  replacement?: ReplacementCheck;
  replacementLoading = false;
  watchedPreview?: WatchedCopyPreview;
  watchedLoading = false;
  watchedMessage = '';
  location?: PreparationLocation;
  directoryInput = '';
  locationBusy = false;
  locationError = '';
  expandedFailureId?: string;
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
  get hasFailedJobs(): boolean { return this.jobs.some(job => job.state === 'failed'); }
  get queueJobs(): PreparationJob[] {
    const rank = (job: PreparationJob) => job.state === 'running' || job.state === 'paused' ? 0 : job.state === 'queued' ? 1 : 2;
    return this.jobs.filter(job => !job.canRemoveCopy)
      .sort((a, b) => rank(a) - rank(b) || (a.queuePosition ?? 0) - (b.queuePosition ?? 0));
  }
  get queuedCount(): number { return this.jobs.filter(job => job.state === 'queued').length; }
  get hasHistory(): boolean { return this.queueJobs.some(job => !this.canCancel(job)); }
  get copyGroups() {
    const groups = new Map<string, PreparedVideoCopy[]>();
    for (const copy of this.copies) {
      const key = copy.category + ' · ' + copy.title;
      const entries = groups.get(key) ?? [];
      entries.push(copy);
      groups.set(key, entries);
    }
    return [...groups.entries()];
  }

  formatBytes(bytes: number): string {
    if (bytes === 0) return '0 MiB';
    const unit = bytes >= 1024 ** 3 ? 1024 ** 3 : 1024 ** 2;
    return new Intl.NumberFormat('es', { maximumFractionDigits: 2 }).format(bytes / unit) + (unit === 1024 ** 3 ? ' GiB' : ' MiB');
  }

  canCancel(job: PreparationJob): boolean {
    return job.state === 'queued' || job.state === 'running' || job.state === 'paused';
  }

  updateOrder(job: PreparationJob, change: { direction: 'up' | 'down' } | { priority: PreparationPriority }): void {
    if (job.state !== 'queued' || this.orderBusy) return;
    this.orderBusy = true;
    this.error = '';
    this.requests.add(this.preparation.updateOrder(job.id, change).pipe(
      switchMap(() => this.preparation.status()), finalize(() => this.orderBusy = false)
    ).subscribe({
      next: result => { this.jobs = result.jobs; },
      error: response => { this.error = response.error?.message || 'No se pudo actualizar la cola.'; }
    }));
  }

  toggle(open: boolean): void {
    this.polling?.unsubscribe();
    if (!open) {
      this.confirmCancelAll = false;
      this.confirmClearHistory = false;
      this.confirmRemoveCopyId = undefined;
      this.replacementId = undefined;
      this.replacement = undefined;
      this.expandedFailureId = undefined;
      this.expandedOrderId = undefined;
      return;
    }
    if (!this.categories.length && !this.loading) this.loadCatalog();
    if (!this.location) this.loadLocation();
    this.polling = timer(0, 2500).pipe(exhaustMap(() => this.preparation.status().pipe(catchError(() => {
      this.queueError = 'No se pudo consultar la cola.';
      return EMPTY;
    })))).subscribe(result => {
      this.jobs = result.jobs;
      this.openingJobs = result.openingJobs ?? [];
      if (!this.hasPendingJobs) this.confirmCancelAll = false;
      this.pausedForPlayback = result.pausedForPlayback;
      this.storage = result.storage;
      this.queueError = '';
      if (this.copiesOpen) this.loadCopies();
    });
  }

  loadOpeningSeasons(): void {
    this.openingRequest?.unsubscribe();
    this.openingSeasons = [];
    this.openingSeason = this.openingMessage = this.openingError = '';
    if (!this.category || !this.title) return;
    this.openingRequest = this.preparation.markerSeasons(this.category, this.title).subscribe({
      next: seasons => {
        this.openingSeasons = seasons;
        const eligible = seasons.filter(season => season.count >= 3 && season.count <= 200);
        if (eligible.length === 1) this.openingSeason = eligible[0].id;
      },
      error: () => { this.openingError = 'No se pudieron consultar las temporadas.'; }
    });
    this.requests.add(this.openingRequest);
  }

  openingLabel(season: string): string {
    return season === 'unclassified' ? 'Episodios sin temporada identificada' : 'Temporada ' + season;
  }

  analysisName(kind?: MarkerKind): string {
    if (kind === 'ending') return 'Ending';
    if (kind === 'both') return 'Opening y ending';
    return 'Opening';
  }

  analysisReady(job: OpeningJob): string {
    if (job.kind === 'both') {
      return `${job.openingsDetected ?? 0}/${job.total} con opening · ${job.endingsDetected ?? 0}/${job.total} con ending`;
    }
    const kind = job.kind === 'ending' ? 'ending' : 'opening';
    const detected = kind === 'ending' ? job.endingsDetected ?? job.detected : job.openingsDetected ?? job.detected;
    return `${detected}/${job.total} con ${kind} detectado`;
  }

  analyzeOpening(): void { this.analyzeMarkers('opening'); }
  analyzeEnding(): void { this.analyzeMarkers('ending'); }
  analyzeOpeningAndEnding(): void { this.analyzeMarkers('both'); }

  private analyzeMarkers(kind: MarkerKind): void {
    if (!this.openingSeason || !this.title || this.openingBusy) return;
    this.openingBusy = true;
    this.openingMessage = this.openingError = '';
    const request$ = kind === 'ending'
      ? this.preparation.analyzeEnding(this.category, this.title, this.openingSeason)
      : kind === 'both'
        ? this.preparation.analyzeOpeningAndEnding(this.category, this.title, this.openingSeason)
        : this.preparation.analyzeOpening(this.category, this.title, this.openingSeason);
    this.requests.add(request$.pipe(finalize(() => this.openingBusy = false)).subscribe({
      next: () => { this.openingMessage = 'Temporada añadida a la cola de análisis.'; },
      error: response => { this.openingError = response.error?.message || 'No se pudo iniciar el análisis.'; }
    }));
  }

  toggleCopies(open: boolean): void {
    this.copiesOpen = open;
    if (open) this.loadCopies();
  }

  loadCopies(): void {
    if (this.copiesLoading) return;
    this.copiesLoading = true;
    this.requests.add(this.preparation.copies().pipe(finalize(() => this.copiesLoading = false)).subscribe({
      next: copies => { this.copies = copies; this.copiesError = ''; },
      error: () => this.copiesError = 'No se pudieron consultar las copias preparadas.'
    }));
  }

  clearHistory(): void {
    if (!this.confirmClearHistory || this.saving || this.cancelling) return;
    this.saving = true;
    this.error = this.message = '';
    this.requests.add(this.preparation.clearHistory().pipe(finalize(() => this.saving = false)).subscribe({
      next: ({ removed }) => {
        this.confirmClearHistory = false;
        this.message = removed ? 'Entradas retiradas del historial: ' + removed : 'El historial ya estaba vacío.';
        if (this.polling && !this.polling.closed) this.toggle(true);
      },
      error: () => this.error = 'No se pudo limpiar el historial.'
    }));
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

  retry(job?: PreparationJob): void {
    if (this.saving || this.cancelling || (job ? job.state !== 'failed' : !this.hasFailedJobs)) return;
    this.saving = true;
    this.message = '';
    this.cancelError = '';
    this.error = '';
    this.requests.add(this.preparation.retry(job?.id).pipe(finalize(() => this.saving = false)).subscribe({
      next: ({ added }) => {
        this.message = added === 1 ? 'Vídeo añadido de nuevo a la cola.' :
          added ? added + ' vídeos añadidos de nuevo a la cola.' : 'Ya no hay vídeos fallidos que reintentar.';
        if (this.polling && !this.polling.closed) this.toggle(true);
      },
      error: response => {
        this.error = response.error?.message || 'No se pudo reintentar la preparación.';
        if (response.status === 409 && this.polling && !this.polling.closed) this.toggle(true);
      }
    }));
  }

  loadLocation(): void {
    this.locationBusy = true;
    this.locationError = '';
    this.requests.add(this.preparation.location().pipe(finalize(() => this.locationBusy = false)).subscribe({
      next: location => { this.location = location; this.directoryInput = location.directory; },
      error: () => { this.locationError = 'No se pudo consultar la carpeta de las copias.'; }
    }));
  }

  setAutoNext(enabled: boolean): void {
    if (!this.location || this.locationBusy) return;
    this.locationBusy = true;
    this.locationError = '';
    this.requests.add(this.preparation.setAutoNext(enabled).pipe(finalize(() => this.locationBusy = false)).subscribe({
      next: location => { this.location = location; },
      error: () => { this.locationError = 'No se pudo guardar la preparación automática.'; }
    }));
  }

  saveLocation(): void {
    if (!this.directoryInput.trim() || this.locationBusy || this.saving) return;
    this.locationBusy = true;
    this.locationError = this.message = '';
    this.requests.add(this.preparation.saveLocation(this.directoryInput).pipe(finalize(() => this.locationBusy = false)).subscribe({
      next: location => {
        this.location = location;
        this.directoryInput = location.directory;
        this.watchedPreview = undefined;
        this.message = 'Carpeta actualizada para las nuevas preparaciones.';
      },
      error: response => this.locationError = response.error?.message || 'No se pudo guardar la carpeta.'
    }));
  }

  reviewWatched(): void {
    if (this.watchedLoading || this.saving) return;
    this.watchedPreview = undefined;
    this.watchedMessage = '';
    this.watchedLoading = true;
    this.requests.add(this.preparation.watchedCopies().pipe(finalize(() => this.watchedLoading = false)).subscribe({
      next: result => {
        this.watchedPreview = result.ids.length ? result : undefined;
        if (!result.ids.length) this.watchedMessage = 'No hay copias eliminables de episodios marcados como vistos en tu cuenta de Nehli.';
      },
      error: () => this.watchedMessage = 'No se pudo consultar qué episodios vistos tienen una copia.'
    }));
  }

  confirmWatchedRemoval(): void {
    if (!this.watchedPreview?.ids.length || this.watchedLoading || this.saving || this.pausedForPlayback) return;
    const ids = this.watchedPreview.ids;
    this.watchedLoading = true;
    this.watchedMessage = '';
    this.requests.add(this.preparation.removeWatchedCopies(ids).pipe(finalize(() => this.watchedLoading = false)).subscribe({
      next: result => {
        this.watchedPreview = undefined;
        this.watchedMessage = 'Copias eliminadas: ' + result.removed + ' · Espacio recuperado: ' + this.formatBytes(result.bytes) +
          (result.remaining ? '. Quedaron ' + result.remaining + ' sin eliminar.' : '.');
        const reasons = result.reasons || {};
        if (reasons['playing']) this.watchedMessage += ' Hay una reproducción activa. Espera unos segundos tras detenerla.';
        if (reasons['permissions']) this.watchedMessage += ' El servidor no tiene permiso para borrar algunas copias.';
        if (reasons['unavailable'] || reasons['replaced']) this.watchedMessage += ' Algunas copias ya no están disponibles para borrar de forma segura.';
        if (reasons['error']) this.watchedMessage += ' Se produjo un error al acceder al almacenamiento.';
        this.loadCopies();
      },
      error: response => this.watchedMessage = response.error?.message || 'No se pudo completar la limpieza.'
    }));
  }

  checkReplacement(copy: PreparedVideoCopy): void {
    this.replacementId = copy.id;
    this.replacement = undefined;
    this.replacementLoading = true;
    this.requests.add(this.preparation.checkReplacement(copy.id).pipe(finalize(() => this.replacementLoading = false)).subscribe({
      next: result => { if (this.replacementId === copy.id) this.replacement = result; },
      error: () => { if (this.replacementId === copy.id) this.replacement = { state: 'blocked', reason: 'No se pudo verificar la copia.' }; }
    }));
  }

  confirmReplacement(copy: PreparedVideoCopy, restore: boolean): void {
    if (this.saving || this.pausedForPlayback || this.replacementId !== copy.id ||
        this.replacement?.state !== (restore ? 'replaced' : 'eligible')) return;
    this.saving = true;
    this.message = this.error = '';
    this.requests.add(this.preparation.replaceOriginal(copy.id, restore).pipe(finalize(() => this.saving = false)).subscribe({
      next: result => {
        this.replacement = result;
        this.message = restore ? 'Se ha restaurado el original.' : 'Vídeo reemplazado. El original sigue disponible para restaurarlo.';
      },
      error: response => this.error = response.error?.message || 'No se pudo completar la operación.'
    }));
  }

  removeCopy(job: PreparedVideoCopy): void {
    if (this.saving || this.cancelling || this.pausedForPlayback || this.confirmRemoveCopyId !== job.id) return;
    this.saving = true;
    this.message = '';
    this.error = '';
    this.cancelError = '';
    this.requests.add(this.preparation.removeCopy(job.id).pipe(finalize(() => this.saving = false)).subscribe({
      next: () => {
        this.confirmRemoveCopyId = undefined;
        this.jobs = this.jobs.filter(item => item.id !== job.id);
        this.copies = this.copies.filter(item => item.id !== job.id);
        this.message = 'Copia preparada eliminada. El vídeo original se conserva.';
        if (this.polling && !this.polling.closed) this.toggle(true);
      },
      error: response => {
        this.error = response.error?.message || 'No se pudo eliminar la copia preparada.';
        if (response.status === 404) this.confirmRemoveCopyId = undefined;
      }
    }));
  }

  ngOnDestroy(): void {
    this.polling?.unsubscribe();
    this.requests.unsubscribe();
  }
}
