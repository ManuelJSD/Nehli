import { DecimalPipe } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Observable, Subscription, finalize, timer } from 'rxjs';
import { environments } from 'src/environments/environments';

interface DelugeSettings { url: string; configured: boolean; }
interface DelugeDownload {
  id: string;
  name: string;
  state: string;
  progress: number;
  downloadRate: number;
  uploadRate: number;
  size: number;
}

@Component({
  selector: 'app-deluge-settings',
  imports: [DecimalPipe, FormsModule],
  templateUrl: './deluge-settings.component.html',
  styleUrls: ['./mal-settings.component.css', './deluge-settings.component.css']
})
export class DelugeSettingsComponent implements OnInit, OnDestroy {
  private readonly http = inject(HttpClient);
  private readonly api = environments.baseURL + '/api/deluge';
  private readonly requests = new Subscription();
  private downloadsRequest?: Subscription;
  readonly settings = signal<DelugeSettings | null>(null);
  readonly downloads = signal<DelugeDownload[]>([]);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly adding = signal(false);
  readonly feedback = signal('');
  readonly error = signal('');
  readonly downloadsError = signal('');
  readonly magnetError = signal('');
  readonly magnetFeedback = signal('');
  url = 'http://127.0.0.1:8112/json';
  password = '';
  magnet = '';

  ngOnInit(): void {
    this.requests.add(this.http.get<DelugeSettings>(this.api + '/settings').subscribe({
      next: settings => {
        this.settings.set(settings);
        this.url = settings.url;
        this.refresh();
      },
      error: error => this.error.set(this.errorMessage(error, 'No se pudo leer la configuración.'))
    }));
    this.requests.add(timer(10_000, 10_000).subscribe(() => this.refresh()));
  }

  configure(testOnly: boolean): void {
    if (this.saving()) return;
    this.saving.set(true);
    this.feedback.set('');
    this.error.set('');
    const body = { url: this.url.trim(), password: this.password };
    const request: Observable<void | DelugeSettings> = testOnly ? this.http.post<void>(this.api + '/test', body)
      : this.http.put<DelugeSettings>(this.api + '/settings', body);
    this.requests.add(request.pipe(finalize(() => this.saving.set(false))).subscribe({
      next: settings => {
        if (settings) {
          this.downloadsRequest?.unsubscribe();
          this.settings.set(settings);
          this.url = settings.url;
          this.password = '';
          this.downloads.set([]);
        }
        this.feedback.set(testOnly ? 'Conexión con Deluge verificada.' : 'Conexión verificada y guardada.');
        if (settings) this.refresh();
      },
      error: error => this.error.set(this.errorMessage(error, 'No se pudo conectar con Deluge.'))
    }));
  }

  refresh(): void {
    if (!this.settings()?.configured || this.loading()) return;
    this.loading.set(true);
    this.downloadsRequest = this.http.get<DelugeDownload[]>(this.api + '/downloads')
      .pipe(finalize(() => this.loading.set(false))).subscribe({
        next: downloads => { this.downloads.set(downloads); this.downloadsError.set(''); },
        error: error => this.downloadsError.set(this.errorMessage(error, 'No se pudieron consultar las descargas.'))
      });
    this.requests.add(this.downloadsRequest);
  }

  addMagnet(): void {
    const magnet = this.magnet.trim();
    if (!magnet || this.adding()) return;
    this.adding.set(true);
    this.magnetFeedback.set('');
    this.magnetError.set('');
    this.requests.add(this.http.post(this.api + '/downloads', { magnet })
      .pipe(finalize(() => this.adding.set(false))).subscribe({
        next: () => { this.magnet = ''; this.magnetFeedback.set('Magnet añadido a Deluge.'); this.refresh(); },
        error: error => this.magnetError.set(this.errorMessage(error, 'No se pudo añadir el magnet.'))
      }));
  }

  size(bytes: number): string {
    if (bytes < 1024) return bytes + ' B';
    const units = ['KiB', 'MiB', 'GiB', 'TiB'];
    const power = Math.min(units.length, Math.floor(Math.log(bytes) / Math.log(1024)));
    return new Intl.NumberFormat('es', { maximumFractionDigits: 1 }).format(bytes / 1024 ** power) + ' ' + units[power - 1];
  }

  state(value: string): string {
    const labels: Record<string, string> = { Downloading: 'Descargando', Seeding: 'Compartiendo', Paused: 'En pausa',
      Queued: 'En cola', Checking: 'Verificando', Error: 'Error', Allocating: 'Reservando espacio' };
    return labels[value] ?? (value || 'Sin estado');
  }

  private errorMessage(error: HttpErrorResponse, fallback: string): string { return error.error?.message || fallback; }
  ngOnDestroy(): void { this.requests.unsubscribe(); }
}
