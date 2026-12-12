import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Observable, Subscription, finalize } from 'rxjs';
import { environments } from 'src/environments/environments';

interface LocalModelSettings {
  url: string;
  model: string;
  keyConfigured: boolean;
}

@Component({
  selector: 'app-local-model-settings',
  imports: [FormsModule],
  templateUrl: './local-model-settings.component.html',
  styleUrl: './mal-settings.component.css'
})
export class LocalModelSettingsComponent implements OnInit, OnDestroy {
  private readonly http = inject(HttpClient);
  private readonly endpoint = environments.baseURL + '/api/local-model';
  private readonly requests = new Subscription();
  readonly settings = signal<LocalModelSettings | null>(null);
  readonly loading = signal(false);
  readonly busy = signal<'save' | 'test' | null>(null);
  readonly error = signal('');
  readonly feedback = signal('');
  url = '';
  model = '';
  apiKey = '';
  removeKey = false;

  ngOnInit(): void { this.load(); }
  ngOnDestroy(): void { this.requests.unsubscribe(); }

  get valid(): boolean { return Boolean(this.url.trim() && this.model.trim()); }

  load(): void {
    this.error.set('');
    this.loading.set(true);
    this.requests.add(this.http.get<LocalModelSettings>(this.endpoint).pipe(finalize(() => this.loading.set(false))).subscribe({
      next: settings => this.apply(settings),
      error: error => this.fail(error)
    }));
  }

  submit(action: 'save' | 'test'): void {
    if (!this.valid || this.busy()) return;
    this.error.set('');
    this.feedback.set('');
    this.busy.set(action);
    const body = { url: this.url, model: this.model, apiKey: this.removeKey ? '' : this.apiKey, removeKey: this.removeKey };
    const request: Observable<LocalModelSettings | void> = action === 'save' ? this.http.put<LocalModelSettings>(this.endpoint, body) :
      this.http.post<void>(this.endpoint + '/test', body);
    this.requests.add(request.pipe(finalize(() => this.busy.set(null))).subscribe({
      next: settings => {
        if (settings) this.apply(settings);
        this.feedback.set(action === 'save' ? 'Configuración guardada.' : 'El modelo respondió correctamente.');
      },
      error: error => this.fail(error)
    }));
  }

  private apply(settings: LocalModelSettings): void {
    this.url = settings.url;
    this.model = settings.model;
    this.apiKey = '';
    this.removeKey = false;
    this.settings.set(settings);
  }

  private fail(error: HttpErrorResponse): void {
    this.error.set(error.error?.message || 'No se pudo completar la operación con el modelo local.');
  }
}
