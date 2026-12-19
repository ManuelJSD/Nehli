import { CommonModule } from '@angular/common';
import { HttpClient, HttpParams } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';
import { environments } from 'src/environments/environments';

type Category = 'nehli' | 'disk' | 'admin' | 'pm2' | 'system';
type Level = 'info' | 'warning' | 'error';

interface Entry {
  id: string;
  at: string;
  category: Category;
  level: Level;
  message: string;
  actor?: string;
  actorId?: number;
  target?: number;
  method?: string;
  endpoint?: string;
  status?: number;
  free?: number;
  count?: number;
}

interface Volume {
  name: string;
  state: 'ok' | 'low' | 'unavailable';
  total?: number;
  free?: number;
}

interface ActivityPage {
  entries: Entry[];
  next: string | null;
  volumes: Volume[];
}

@Component({
  selector: 'app-activity-log',
  imports: [CommonModule, FormsModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './activity-log.component.html',
  styleUrl: './activity-log.component.css'
})
export class ActivityLogComponent implements OnInit, OnDestroy {
  private readonly http = inject(HttpClient);
  private request?: Subscription;
  private clearRequest?: Subscription;
  private cursor: string | null = null;
  readonly categories = { nehli: 'Nehli', disk: 'Disco', admin: 'Administración', pm2: 'PM2', system: 'Sistema' };
  readonly levels = { info: 'Información', warning: 'Aviso', error: 'Error' };
  readonly states = { ok: 'Disponible', low: 'Poco espacio', unavailable: 'No disponible' };
  category: Category | '' = '';
  level: Level | '' = '';
  loading = false;
  error = '';
  message = '';
  clearing = false;
  confirmClear = false;
  entries: Entry[] = [];
  volumes: Volume[] = [];
  next: string | null = null;

  ngOnInit(): void { this.load(); }
  ngOnDestroy(): void { this.request?.unsubscribe(); this.clearRequest?.unsubscribe(); }

  load(before: string | null = null): void {
    this.request?.unsubscribe();
    this.cursor = before;
    this.loading = true;
    this.error = '';
    if (!before) {
      this.entries = [];
      this.next = null;
    }
    let params = new HttpParams();
    if (this.category) params = params.set('category', this.category);
    if (this.level) params = params.set('level', this.level);
    if (before) params = params.set('before', before);
    this.request = this.http.get<ActivityPage>(environments.baseURL + '/api/activity', { params }).subscribe({
      next: page => {
        this.entries = before ? [...this.entries, ...page.entries] : page.entries;
        this.volumes = page.volumes;
        this.next = page.next;
        this.loading = false;
      },
      error: () => {
        this.error = 'No se pudo consultar el registro.';
        this.loading = false;
      }
    });
  }

  retry(): void { this.load(this.cursor); }

  clear(): void {
    if (!this.confirmClear || this.clearing) return;
    this.clearing = true;
    this.error = '';
    this.message = '';
    this.clearRequest = this.http.delete<{ removed: number }>(environments.baseURL + '/api/activity').subscribe({
      next: ({ removed }) => {
        this.clearing = false;
        this.confirmClear = false;
        this.message = removed ? 'Se eliminaron ' + removed + ' eventos del registro.' : 'Se limpió el registro.';
        this.load();
      },
      error: () => {
        this.clearing = false;
        this.error = 'No se pudo limpiar el registro.';
      }
    });
  }

  size(bytes: number): string {
    return (bytes / 1024 ** 3).toLocaleString('es', { maximumFractionDigits: 1 }) + ' GiB';
  }
}
