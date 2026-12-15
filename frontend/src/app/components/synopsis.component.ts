import { HttpClient } from '@angular/common/http';
import { Component, effect, inject, input, OnInit, signal } from '@angular/core';
import { Subscription } from 'rxjs';
import { environments } from 'src/environments/environments';
import { SynopsisPreferencesService } from '../services/synopsis-preferences.service';

@Component({
  selector: 'app-synopsis',
  template: `
    @if (text()) {
      <p [attr.lang]="showTranslation() ? 'es' : language() ?? null" [class.compact]="compact()">
        {{ showTranslation() ? translated() : text() }}
      </p>
      @if (language() !== 'es') {
        <button type="button" [disabled]="loading()" (click)="toggle()">
          <i class="pi pi-language" aria-hidden="true"></i>
          {{ loading() ? 'Traduciendo…' : showTranslation() ? 'Ver original' : 'Traducir al español' }}
        </button>
      }
      @if (error()) { <small role="status">{{ error() }}</small> }
    }
  `,
  styles: `
    :host { display: block; min-width: 0; }
    p { margin: 0 0 .45rem; color: inherit; line-height: 1.55; white-space: pre-line; }
    p.compact { display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
    button {
      padding: .3rem .55rem; min-height: 2rem; border: 1px solid currentColor; border-radius: .4rem;
      background: transparent; color: var(--cinema-accent, #c0d8ff); font: inherit; font-size: .82rem; cursor: pointer;
    }
    button:hover:not(:disabled) { background: #ffffff17; }
    button:disabled { opacity: .7; cursor: default; }
    button:focus-visible { outline: 2px solid currentColor; outline-offset: 3px; }
    small { display: block; margin-top: .35rem; }
  `
})
export class SynopsisComponent implements OnInit {
  readonly text = input<string | null | undefined>();
  readonly language = input<'en' | 'es'>();
  readonly compact = input(false);
  protected readonly translated = signal('');
  protected readonly showTranslation = signal(false);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  private readonly http = inject(HttpClient);
  private readonly preferences = inject(SynopsisPreferencesService);
  private request?: Subscription;

  constructor() {
    effect(onCleanup => {
      const text = this.text()?.trim();
      const language = this.language();
      const automatic = this.preferences.enabled() && language === 'en';
      this.translated.set('');
      this.showTranslation.set(false);
      this.loading.set(false);
      this.error.set('');
      if (automatic && text) this.translate(text, false);
      onCleanup(() => this.request?.unsubscribe());
    });
  }

  ngOnInit(): void { this.preferences.load(); }

  protected toggle(): void {
    const text = this.text()?.trim();
    if (this.translated()) this.showTranslation.update(value => !value);
    else if (text) this.translate(text, true);
  }

  private translate(text: string, manual: boolean): void {
    this.request?.unsubscribe();
    this.loading.set(true);
    this.error.set('');
    this.request = this.http.post<{ synopsis: string }>(environments.baseURL + '/api/translation/synopsis', { text }).subscribe({
      next: ({ synopsis }) => {
        this.translated.set(synopsis);
        this.showTranslation.set(true);
        this.loading.set(false);
      },
      error: () => {
        this.loading.set(false);
        if (manual) this.error.set('La traducción no está disponible en este momento.');
      }
    });
  }
}
