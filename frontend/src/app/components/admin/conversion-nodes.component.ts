import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { EMPTY, Subscription, catchError, exhaustMap, finalize, timer } from 'rxjs';
import { ConversionNode, ConversionNodePolicy, PreparationJob, VideoPreparationService } from '../../services/video-preparation.service';

@Component({
  selector: 'app-conversion-nodes',
  imports: [CommonModule, FormsModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './conversion-nodes.component.html',
  styleUrl: './conversion-nodes.component.css'
})
export class ConversionNodesComponent implements OnInit, OnDestroy {
  private readonly api = inject(VideoPreparationService);
  private readonly requests = new Subscription();
  readonly priorities = Array.from({ length: 10 }, (_, index) => index + 1);
  nodes: ConversionNode[] = [];
  jobs: PreparationJob[] = [];
  drafts = new Map<string, ConversionNodePolicy>();
  dirty = new Set<string>();
  saving = new Set<string>();
  error = '';
  message = '';
  pausedForPlayback = false;
  nodesPaused = false;
  confirmPause = false;
  changingAll = false;
  get onlineCount(): number { return this.nodes.filter(node => !node.local && node.online).length; }
  get workingCount(): number { return this.nodes.filter(node => !node.local && !!node.jobId).length; }
  setAll(paused: boolean): void {
    if (this.changingAll) return;
    this.changingAll = true;
    this.requests.add(this.api.pauseNodes(paused).pipe(finalize(() => this.changingAll = false)).subscribe({
      next: result => { this.nodesPaused = result.paused; this.confirmPause = false; this.error = ''; },
      error: () => this.error = 'No se pudo cambiar el estado global.'
    }));
  }

  ngOnInit(): void {
    this.requests.add(timer(0, 5000).pipe(exhaustMap(() => this.api.status().pipe(
      catchError(() => { this.error = 'No se pudo consultar el estado de los nodos.'; return EMPTY; })
    ))).subscribe(result => {
      this.nodes = result.nodes || [];
      this.jobs = result.jobs;
      this.pausedForPlayback = result.pausedForPlayback;
      this.nodesPaused = result.nodesPaused;
      this.error = '';
      for (const node of this.nodes) {
        if (!this.dirty.has(node.id) && !this.saving.has(node.id)) this.drafts.set(node.id, { ...node.policy });
      }
    }));
  }
  ngOnDestroy(): void { this.requests.unsubscribe(); }
  downloadWorker(): void {
    this.requests.add(this.api.downloadWorker().subscribe({
      next: blob => {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url; link.download = 'video-worker.js'; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      },
      error: () => this.error = 'No se pudo descargar el programa auxiliar.'
    }));
  }
  mark(id: string): void { this.dirty.add(id); }
  job(node: ConversionNode): PreparationJob | undefined { return this.jobs.find(job => job.id === node.jobId); }
  recent(node: ConversionNode): PreparationJob[] {
    return this.jobs.filter(job => (job.completedBy === node.id || job.lastNodeId === node.id) &&
      (job.state === 'ready' || job.state === 'failed')).slice(-5).reverse();
  }
  size(bytes?: number | null): string { return bytes == null ? 'Sin datos' : (bytes / 1024 ** 3).toFixed(1) + ' GiB'; }
  save(node: ConversionNode, toggle = false): void {
    if (this.saving.has(node.id)) return;
    const draft = this.drafts.get(node.id);
    if (!draft) return;
    const change = toggle ? { enabled: !node.policy.enabled } : { ...draft };
    this.saving.add(node.id);
    this.error = this.message = '';
    this.requests.add(this.api.updateNode(node.id, change).pipe(finalize(() => this.saving.delete(node.id))).subscribe({
      next: policy => {
        node.policy = policy;
        if (toggle && this.dirty.has(node.id)) draft.enabled = policy.enabled;
        else { this.drafts.set(node.id, { ...policy }); this.dirty.delete(node.id); }
        this.message = 'Configuración guardada para ' + node.name + '.';
      },
      error: response => this.error = response.error?.message || 'No se pudo guardar la configuración.'
    }));
  }
}