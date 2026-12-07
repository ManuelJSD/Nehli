import { CommonModule } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Subscription, finalize } from 'rxjs';
import { environments } from 'src/environments/environments';

interface MalSettings {
  clientConfigured: boolean;
  secretConfigured: boolean;
  redirectUri: string;
  reconnect?: boolean;
}

@Component({
  selector: 'app-mal-settings',
  imports: [CommonModule, FormsModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './mal-settings.component.html',
  styleUrl: './mal-settings.component.css'
})
export class MalSettingsComponent implements OnInit, OnDestroy {
  private readonly http = inject(HttpClient);
  private readonly url = environments.baseURL + '/api/mal/settings';
  private readonly requests = new Subscription();
  settings?: MalSettings;
  clientId = '';
  secret = '';
  redirectUri = new URL('anime/seguimiento', document.baseURI).href;
  removeSecret = false;
  busy = false;
  loading = true;
  feedback = '';
  error = '';

  ngOnInit(): void { this.load(); }
  ngOnDestroy(): void { this.requests.unsubscribe(); }

  load(): void {
    this.loading = true;
    this.error = '';
    this.requests.add(this.http.get<MalSettings>(this.url).pipe(finalize(() => this.loading = false)).subscribe({
      next: settings => {
        this.settings = settings;
        if (settings.redirectUri) this.redirectUri = settings.redirectUri;
      },
      error: error => this.fail(error)
    }));
  }

  get valid(): boolean {
    return Boolean(this.redirectUri.trim() && (this.clientId.trim() || this.settings?.clientConfigured));
  }

  test(): void {
    if (!this.valid || this.busy) return;
    this.busy = true;
    this.feedback = this.error = '';
    this.requests.add(this.http.post<void>(this.url + '/test', {
      clientId: this.clientId, redirectUri: this.redirectUri
    }).pipe(finalize(() => this.busy = false)).subscribe({
      next: () => this.feedback = 'MyAnimeList aceptó el Client ID.',
      error: error => this.fail(error)
    }));
  }

  save(): void {
    if (!this.valid || this.busy) return;
    this.busy = true;
    this.feedback = this.error = '';
    this.requests.add(this.http.put<MalSettings>(this.url, {
      clientId: this.clientId,
      clientSecret: this.removeSecret ? '' : this.secret,
      redirectUri: this.redirectUri,
      removeSecret: this.removeSecret
    }).pipe(finalize(() => this.busy = false)).subscribe({
      next: settings => {
        this.settings = settings;
        this.redirectUri = settings.redirectUri;
        this.clientId = this.secret = '';
        this.removeSecret = false;
        this.feedback = settings.reconnect
          ? 'Configuración guardada. Las cuentas deben vincularse con el nuevo Client ID.'
          : 'Configuración de MyAnimeList guardada.';
      },
      error: error => this.fail(error)
    }));
  }

  private fail(error: HttpErrorResponse): void {
    this.error = error.error?.message || 'No se pudo completar la operación con MyAnimeList.';
  }
}
