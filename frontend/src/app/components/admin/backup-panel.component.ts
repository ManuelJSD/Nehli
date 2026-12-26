import { ChangeDetectionStrategy, Component } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { environments } from 'src/environments/environments';

interface Preview {
  counts: Record<string, number>;
  replacements: Record<string, number>;
  checksum: string;
  conflict: boolean;
}

@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
  selector: 'app-backup-panel',
  templateUrl: './backup-panel.component.html',
  styles: [`
    :host { display: block; margin: 1rem 0; padding: 1rem; background: #172337; border: 1px solid #405474; border-radius: .65rem; }
    h2 { margin-top: 0; }
    label, input { display: block; margin: .35rem 0; }
    input { max-width: 100%; color: inherit; background: #111a2a; border: 1px solid #405474; padding: .45rem; border-radius: .35rem; }
    button { color: inherit; background: #2b4163; border: 1px solid #405474; border-radius: .45rem; padding: .5rem .7rem; cursor: pointer; margin: .25rem .35rem .25rem 0; }
    button:disabled { opacity: .5; cursor: default; }
    .counts { display: flex; flex-wrap: wrap; gap: .6rem 1.2rem; }
    .counts div { display: flex; gap: .35rem; }
    dd { margin: 0; font-weight: 700; }
  `]
})
export class BackupPanelComponent {
  password = '';
  busy = false;
  error = '';
  status = '';
  preview?: Preview;
  confirmed = false;
  private backup?: unknown;
  private readonly url = environments.baseURL + '/api/backups';
  private readonly upload = { headers: { 'Content-Type': 'application/vnd.nehli.backup+json' } };
  readonly labels: Record<string, string> = {
    accounts: 'Cuentas', policies: 'Permisos', musicAccess: 'Accesos a Música', progress: 'Progreso',
    preferences: 'Preferencias de pistas', music: 'Listas y favoritos', overrides: 'Fichas corregidas'
  };

  constructor(private http: HttpClient) {}

  exportBackup(): void {
    if (this.busy || !this.password) return;
    this.resetMessage();
    this.http.post(this.url + '/export', { password: this.password }, { responseType: 'blob' }).subscribe({
      next: blob => {
        this.download(blob, 'nehli-backup-' + new Date().toISOString().slice(0, 10) + '.json');
        this.password = '';
        this.busy = false;
        this.status = 'Copia descargada.';
      },
      error: response => this.fail(response.status === 403 ? 'Contraseña incorrecta.' : response.status === 413 ? 'La copia supera el límite de 23 MiB.' : 'No se pudo exportar la copia.')
    });
  }

  exportDatabase(): void {
    if (this.busy || !this.password) return;
    this.resetMessage();
    this.http.post(this.url + '/database', { password: this.password }, { responseType: 'blob' }).subscribe({
      next: blob => {
        this.download(blob, 'nehli-base-de-datos-' + new Date().toISOString().slice(0, 10) + '.sql');
        this.password = '';
        this.busy = false;
        this.status = 'Backup de la base de datos descargado.';
      },
      error: response => this.fail(response.status === 403 ? 'Contraseña incorrecta.' : 'No se pudo exportar la base de datos.')
    });
  }

  async inspect(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    this.preview = undefined;
    this.backup = undefined;
    this.confirmed = false;
    if (!file) return;
    this.resetMessage();
    try {
      if (file.size > 23 * 1024 * 1024) throw new Error();
      this.backup = JSON.parse(await file.text());
      this.http.post<Preview>(this.url + '/preview', { backup: this.backup }, this.upload).subscribe({
        next: preview => { this.preview = preview; this.busy = false; },
        error: response => this.fail(response.error?.error || 'No se pudo revisar la copia.')
      });
    } catch { this.fail('Elige un archivo JSON de hasta 23 MiB.'); }
  }

  restore(): void {
    if (!this.preview || this.preview.conflict || !this.confirmed || !this.password || this.busy) return;
    this.resetMessage();
    this.http.post<void>(this.url + '/restore', {
      backup: this.backup, checksum: this.preview.checksum, password: this.password
    }, this.upload).subscribe({
      next: () => {
        this.preview = undefined;
        this.backup = undefined;
        this.confirmed = false;
        this.password = '';
        this.busy = false;
        this.status = 'Copia restaurada. Recarga la página para ver los cambios.';
      },
      error: response => this.fail(response.error?.error || (response.status === 403 ? 'Contraseña incorrecta.' : 'No se pudo restaurar la copia.'))
    });
  }

  private download(blob: Blob, filename: string): void {
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  private resetMessage(): void { this.error = this.status = ''; this.busy = true; }
  private fail(message: string): void { this.error = message; this.busy = false; }
}
