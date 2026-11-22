import { ChangeDetectionStrategy, Component, EventEmitter, OnDestroy, OnInit, Output } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { EMPTY, catchError, exhaustMap, firstValueFrom, Subscription, timer } from 'rxjs';
import { environments } from 'src/environments/environments';

const maxBytes = 100 * 1024 * 1024;
const jobsEndpoint = environments.baseURL + '/api/music-import/youtube/jobs';
type YouTubeProgress = { phase: 'preparing' | 'downloading' | 'converting' | 'saving'; percent?: number };

interface YouTubeJob {
  id: string;
  url: string;
  destination: string;
  state: 'queued' | 'running' | 'finished' | 'cancelled';
  total?: number;
  imported: number;
  skipped: number;
  failures: { id: string; message: string }[];
  progress?: YouTubeProgress;
  message?: string;
  playlistName?: string;
  playlistMessage?: string;
}

@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
  selector: 'app-music-import',
  templateUrl: './music-import.component.html',
  styles: [`
    :host { display: block; margin: 1rem 0; padding: 1rem; border: 1px solid #405474; border-radius: .65rem; background: #172337; }
    h2 { margin-top: 0; } label { display: grid; grid-template-columns: minmax(0, 1fr); gap: .3rem; margin: .55rem 0; }
    input, select { box-sizing: border-box; min-width: 0; width: min(100%, 35rem); padding: .45rem; color: inherit; background: #111a2a; border: 1px solid #405474; border-radius: .35rem; }
    button { padding: .55rem .75rem; color: inherit; background: #2b4163; border: 1px solid #405474; border-radius: .45rem; cursor: pointer; }
    button:disabled { opacity: .5; cursor: default; }
    form + form { padding-top: 1rem; margin-top: 1rem; border-top: 1px solid #405474; }
    .playlist-option { display: flex; align-items: center; gap: .5rem; }
    .playlist-option input { width: auto; }
    .youtube-job { padding: .75rem 0; border-top: 1px solid #405474; overflow-wrap: anywhere; }
    .import-progress { display: grid; gap: .35rem; margin-top: .8rem; overflow-wrap: anywhere; }
    .import-progress progress { width: min(100%, 35rem); height: .65rem; accent-color: #91bdff; }
  `]
})
export class MusicImportComponent implements OnInit, OnDestroy {
  @Output() imported = new EventEmitter<void>();
  link = '';
  linkName = '';
  youtubeLink = '';
  importPlaylist = false;
  createPlaylist = false;
  playlistName = '';
  jobs: YouTubeJob[] = [];
  jobsError = '';
  private jobsRequest?: Subscription;
  destination = 'Importaciones';
  newFolder = '';
  folders: string[] = [];
  foldersError = '';
  busy = false;
  status = '';
  error = '';

  constructor(private http: HttpClient) {}

  ngOnInit(): void {
    void this.loadFolders();
    this.jobsRequest = timer(0, 2000).pipe(exhaustMap(() => this.http.get<YouTubeJob[]>(jobsEndpoint).pipe(
      catchError(() => { this.jobsError = 'No se pudo consultar la cola de YouTube.'; return EMPTY; })
    ))).subscribe(jobs => {
      const changed = this.jobs.some(previous => jobs.some(job => job.id === previous.id &&
        job.imported > previous.imported));
      this.jobs = jobs;
      this.jobsError = '';
      if (changed) {
        void this.loadFolders();
        this.imported.emit();
      }
    });
  }

  ngOnDestroy(): void { this.jobsRequest?.unsubscribe(); }


  async loadFolders(): Promise<void> {
    this.foldersError = '';
    try {
      const result = await firstValueFrom(this.http.get<{ folders: string[] }>(environments.baseURL + '/api/music-import/folders'));
      this.folders = result.folders.filter(folder => folder !== 'Importaciones');
      if (this.destination && this.destination !== 'Importaciones' && !this.folders.includes(this.destination)) {
        this.destination = 'Importaciones';
      }
    } catch {
      this.foldersError = 'No se pudieron cargar las carpetas existentes.';
    }
  }

  async uploadFiles(input: HTMLInputElement): Promise<void> {
    const files = Array.from(input.files || []);
    if (this.busy || !files.length) return;
    this.begin();
    let imported = 0;
    const failures: string[] = [];
    try {
      for (const file of files) {
        this.status = 'Importando ' + file.name + '…';
        try { await this.upload(file, file.name); imported++; }
        catch (error) { failures.push(file.name + ' · ' + this.describe(error)); }
      }
      this.status = this.summary(imported);
      if (imported) this.imported.emit();
      this.error = failures.join(' / ');
      input.value = '';
    } finally { this.busy = false; }
  }

  async importLink(): Promise<void> {
    if (this.busy) return;
    this.begin();
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), 120_000);
    try {
      let url: URL;
      try { url = new URL(this.link.trim()); }
      catch { throw new Error('Introduce una dirección HTTPS válida.'); }
      if (url.protocol !== 'https:' || url.username || url.password) {
        throw new Error('Introduce un enlace HTTPS directo a un archivo de audio.');
      }
      const name = this.linkName.trim() || decodeURIComponent(url.pathname.split('/').pop() || '');
      if (!/\.(mp3|wav|m4a|flac|ogg|opus|aac|aiff?|wma)$/i.test(name)) {
        throw new Error('El enlace debe apuntar a un archivo de audio o debes indicar su nombre con extensión.');
      }
      this.status = 'Descargando archivo de audio…';
      const response = await fetch(url.href, { credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: controller.signal });
      const type = response.headers.get('Content-Type') || '';
      if (!response.ok || (!type.startsWith('audio/') && !type.startsWith('application/octet-stream')) || !response.body) {
        throw new Error('El enlace no devuelve un archivo de audio descargable.');
      }
      if (Number(response.headers.get('Content-Length')) > maxBytes) throw new Error('Cada archivo admite hasta 100 MiB.');
      const reader = response.body.getReader();
      const chunks: Uint8Array<ArrayBuffer>[] = [];
      let bytes = 0;
      try {
        for (;;) {
          const part = await reader.read();
          if (part.done) break;
          bytes += part.value.byteLength;
          if (bytes > maxBytes) throw new Error('Cada archivo admite hasta 100 MiB.');
          chunks.push(new Uint8Array(part.value));
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
      clearTimeout(deadline);
      this.status = 'Subiendo ' + name + ' a Nehli…';
      await this.upload(new Blob(chunks), name);
      this.status = this.summary(1);
      this.imported.emit();
      this.link = this.linkName = '';
    } catch (error) {
      this.status = '';
      this.error = error instanceof TypeError
        ? 'El navegador no pudo leer el enlace. Si el sitio impide la descarga desde Nehli, sube el archivo directamente.'
        : this.describe(error);
    } finally { clearTimeout(deadline); this.busy = false; }
  }

  async importYouTube(): Promise<void> {
    const url = this.youtubeLink.trim();
    if (this.busy || !url) return;
    this.begin();
    try {
      await firstValueFrom(this.http.post(jobsEndpoint, {
        url, playlist: this.importPlaylist, folder: this.destination, newFolder: this.newFolder.trim(),
        ...(this.importPlaylist && this.createPlaylist ? { playlistName: this.playlistName.trim() } : {})
      }));
      this.status = 'Importación añadida a la cola.';
      this.youtubeLink = '';
    } catch (error) {
      this.error = this.describe(error);
    } finally {
      this.busy = false;
    }
  }

  async changeJob(job: YouTubeJob, action: 'cancel' | 'retry'): Promise<void> {
    try {
      await firstValueFrom(this.http.post(jobsEndpoint + '/' + job.id + '/' + action, {}));
    } catch (error) { this.error = this.describe(error); }
  }

  trackJob(_: number, job: YouTubeJob): string { return job.id; }

  phaseLabel(progress: YouTubeProgress): string {
    switch (progress.phase) {
      case 'downloading': return 'Descargando audio';
      case 'converting': return 'Convirtiendo a MP3 y preparando la portada';
      case 'saving': return 'Guardando en la biblioteca';
      default: return 'Preparando la descarga';
    }
  }

  private upload(file: Blob, name: string) {
    if (file.size > maxBytes) throw new Error('Cada archivo admite hasta 100 MiB.');
    return firstValueFrom(this.http.post<{ name: string }>(environments.baseURL + '/api/music-import', file, {
      params: { name }, headers: { 'Content-Type': 'application/octet-stream' }
    }));
  }

  private describe(error: unknown): string {
    const response = error as { error?: { error?: string }; message?: string };
    return response.error?.error || response.message || 'No se pudo importar el archivo.';
  }

  private summary(count: number): string {
    return count ? count + (count === 1 ? ' archivo guardado' : ' archivos guardados') + ' en Música → Carpetas → Importaciones.' : '';
  }

  private begin(): void { this.busy = true; this.status = ''; this.error = ''; }
}
