import { ChangeDetectionStrategy, Component, EventEmitter, OnInit, Output } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environments } from 'src/environments/environments';

interface MusicEntry {
  name: string;
  folder: boolean;
}

type Action = 'move' | 'rename' | 'trash';

@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
  selector: 'app-music-files',
  templateUrl: './music-files.component.html',
  styles: [`
    :host { display: block; margin: 1rem 0; padding: 1rem; border: 1px solid #405474; border-radius: .65rem; background: #172337; }
    h2 { margin-top: 0; }
    ul { list-style: none; margin: .75rem 0; padding: 0; max-height: 28rem; overflow: auto; }
    li, .toolbar, .actions { display: flex; align-items: center; gap: .5rem; flex-wrap: wrap; }
    li { justify-content: space-between; border-bottom: 1px solid #405474; padding: .5rem 0; }
    .entry { overflow-wrap: anywhere; min-width: 0; }
    button, input, select { padding: .45rem .65rem; border: 1px solid #526987; border-radius: .4rem; color: inherit; background: #111a2a; max-width: 100%; }
    button { cursor: pointer; }
    button:disabled { opacity: .55; cursor: default; }
    form { border: 1px solid #526987; border-radius: .45rem; padding: .75rem; }
    label { display: grid; gap: .35rem; margin-bottom: .75rem; }
    .danger { background: #66363f; }
  `]
})
export class MusicFilesComponent implements OnInit {
  @Output() changed = new EventEmitter<void>();
  private readonly endpoint = environments.baseURL + '/api/music-import';
  folder = '';
  files: MusicEntry[] = [];
  destinations: string[] = [];
  selected?: MusicEntry;
  action?: Action;
  name = '';
  destination = '';
  busy = false;
  error = '';
  status = '';

  constructor(private http: HttpClient) {}

  ngOnInit(): void { void this.load(); }

  async load(folder = this.folder): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.error = '';
    try {
      const result = await firstValueFrom(this.http.get<{ files: MusicEntry[] }>(this.endpoint + '/files', { params: { folder } }));
      this.folder = folder;
      this.files = result.files;
      this.cancel();
    } catch (err) {
      this.error = this.describe(err);
    } finally {
      this.busy = false;
    }
  }

  open(entry: MusicEntry): void { void this.load(this.pathOf(entry)); }

  up(): void { void this.load(this.folder.split('/').slice(0, -1).join('/')); }

  async choose(entry: MusicEntry, action: Action): Promise<void> {
    this.selected = entry;
    this.action = action;
    this.error = this.status = '';
    this.name = entry.folder ? entry.name : entry.name.slice(0, entry.name.lastIndexOf('.'));
    if (action !== 'move') return;
    this.destination = '';
    this.destinations = [];
    this.busy = true;
    try {
      const source = this.pathOf(entry);
      const result = await firstValueFrom(this.http.get<{ folders: string[] }>(this.endpoint + '/folders'));
      this.destinations = ['', ...result.folders].filter(folder =>
        folder !== this.folder && (!entry.folder || (folder !== source && !folder.startsWith(source + '/'))));
      this.destination = this.destinations[0] ?? '';
    } catch (err) {
      this.error = this.describe(err);
    } finally {
      this.busy = false;
    }
  }

  cancel(): void {
    this.selected = undefined;
    this.action = undefined;
  }

  async save(): Promise<void> {
    if (this.busy || !this.selected || !this.action) return;
    const source = this.pathOf(this.selected);
    this.busy = true;
    this.error = '';
    try {
      await firstValueFrom(this.http.post(this.endpoint + '/files', {
        source, action: this.action, name: this.name.trim(), folder: this.destination
      }));
      this.status = this.action === 'trash' ? 'Elemento enviado a la papelera.' : 'Cambios guardados.';
      this.cancel();
      this.changed.emit();
    } catch (err) {
      this.error = this.describe(err);
      return;
    } finally {
      this.busy = false;
    }
    await this.load();
  }

  private pathOf(entry: MusicEntry): string {
    return this.folder ? this.folder + '/' + entry.name : entry.name;
  }

  private describe(err: unknown): string {
    const response = err as { error?: { error?: string } };
    return response.error?.error || 'No se pudo completar la operación de archivos.';
  }
}
