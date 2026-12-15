import { Component, OnInit, inject } from '@angular/core';
import { SynopsisPreferencesService } from '../services/synopsis-preferences.service';

@Component({
  selector: 'app-synopsis-preference',
  template: `
    <label>
      <input type="checkbox" [checked]="preferences.enabled()" [disabled]="!preferences.ready() || preferences.busy()"
             (click)="$event.preventDefault(); preferences.save(!preferences.enabled())">
      Traducir automáticamente las sinopsis al español
    </label>
    <p>Las sinopsis en inglés se traducen con MyMemory. Puedes ver el texto original en cada ficha.</p>
    @if (preferences.busy()) { <small role="status">Actualizando preferencia…</small> }
    @if (preferences.error(); as error) {
      <small role="alert">{{ error }}</small>
      @if (!preferences.ready()) { <button type="button" (click)="preferences.load()">Reintentar</button> }
    }
  `,
  styles: `
    :host { display: grid; gap: .35rem; padding-top: .9rem; margin-top: 1rem; border-top: 1px solid #405474; }
    label { display: flex; align-items: flex-start; gap: .55rem; cursor: pointer; }
    input { flex: 0 0 auto; margin: .15rem 0 0; width: 1.1rem; height: 1.1rem; accent-color: #b7d5ff; }
    p, small { margin: 0; color: #b7c8e3; font-size: .83rem; }
    button { justify-self: start; color: inherit; background: #172337; border: 1px solid #405474; border-radius: .4rem; padding: .35rem .55rem; }
  `
})
export class SynopsisPreferenceComponent implements OnInit {
  protected readonly preferences = inject(SynopsisPreferencesService);
  ngOnInit(): void { this.preferences.load(); }
}
