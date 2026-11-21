import { Component, EventEmitter, OnInit, Output } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environments } from 'src/environments/environments';

const maxBytes = 100 * 1024 * 1024;

@Component({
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
  `]
})
export class MusicImportComponent implements OnInit {
  @Output() imported = new EventEmitter<void>();
  link = '';
  linkName = '';
  youtubeLink = '';
  importPlaylist = false;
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
  }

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
      const chunks: Uint8Array[] = [];
      let bytes = 0;
      try {
        for (;;) {
          const part = await reader.read();
          if (part.done) break;
          bytes += part.value.byteLength;
          if (bytes > maxBytes) throw new Error('Cada archivo admite hasta 100 MiB.');
          chunks.push(part.value);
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
    if (this.importPlaylist) {
      await this.importYouTubePlaylist(url);
      return;
    }
    this.begin();
    this.status = 'Descargando y convirtiendo el audio de YouTube…';
    try {
      const result = await firstValueFrom(this.http.post<{ name: string; folder: string }>(
        environments.baseURL + '/api/music-import/youtube',
        { url, folder: this.destination, newFolder: this.newFolder.trim() }
      ));
      const location = ['Música', 'Carpetas', ...result.folder.split('/').filter(Boolean)].join(' → ');
      this.status = result.name + ' guardado en ' + location + '.';
      if (result.folder && result.folder !== 'Importaciones' && !this.folders.includes(result.folder)) {
        this.folders = [...this.folders, result.folder].sort((a, b) => a.localeCompare(b, 'es'));
      }
      this.destination = result.folder;
      this.youtubeLink = this.newFolder = '';
      this.imported.emit();
    } catch (error) {
      this.status = '';
      this.error = this.describe(error);
    } finally {
      this.busy = false;
    }
  }

  private upload(file: Blob, name: string) {
    if (file.size > maxBytes) throw new Error('Cada archivo admite hasta 100 MiB.');
    return firstValueFrom(this.http.post<{ name: string }>(environments.baseURL + '/api/music-import', file, {
      params: { name }, headers: { 'Content-Type': 'application/octet-stream' }
    }));
  }

  private async importYouTubePlaylist(url: string): Promise<void> {
    this.begin();
    const endpoint = environments.baseURL + '/api/music-import/youtube';
    const folder = this.destination;
    const newFolder = this.newFolder.trim();
    let imported = 0;
    let skipped = 0;
    let savedFolder: string | undefined;
    const failures: string[] = [];
    try {
      this.status = 'Leyendo la lista de YouTube…';
      const { ids } = await firstValueFrom(this.http.post<{ ids: string[] }>(endpoint + '/playlist', { url }));
      for (const [index, id] of ids.entries()) {
        this.status = 'Importando vídeo ' + (index + 1) + ' de ' + ids.length + '…';
        try {
          const result = await firstValueFrom(this.http.post<{ folder: string }>(endpoint, {
            url: 'https://www.youtube.com/watch?v=' + id, folder, newFolder
          }));
          savedFolder = result.folder;
          imported++;
        } catch (failure) {
          const message = this.describe(failure);
          if ((failure as { status?: number }).status === 409 && message === 'Este vídeo ya está en la carpeta de destino.') {
            skipped++;
          } else {
            failures.push(id + ' · ' + message);
          }
        }
      }
      this.status = 'Lista procesada. Importadas: ' + imported + ' · Ya guardadas: ' + skipped + ' · Fallidas: ' + failures.length;
      this.error = failures.join(' / ');
      if (!failures.length) this.youtubeLink = '';
      if (savedFolder !== undefined) {
        this.destination = savedFolder;
        this.newFolder = '';
        await this.loadFolders();
        this.imported.emit();
      }
    } catch (failure) {
      this.status = '';
      this.error = this.describe(failure);
    } finally {
      this.busy = false;
    }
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
