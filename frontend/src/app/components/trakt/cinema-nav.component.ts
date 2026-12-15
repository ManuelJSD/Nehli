import { Component } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';

@Component({
  selector: 'app-cinema-nav',
  imports: [RouterLink, RouterLinkActive],
  template: `
    <nav aria-label="Explorar cine y series">
      @for (page of pages; track page.slug) {
        <a [routerLink]="['/cine-y-series', page.slug]" routerLinkActive="current"
           [routerLinkActiveOptions]="{ exact: true }" ariaCurrentWhenActive="page">
          <i [class]="'pi pi-' + page.icon" aria-hidden="true"></i>{{ page.label }}
        </a>
      }
    </nav>
  `,
  styles: `
    :host { display: block; margin-block-end: 1.15rem; }
    nav {
      display: flex; flex-wrap: wrap; gap: .3rem; padding: .3rem; width: fit-content; max-width: 100%;
      background: var(--cinema-panel); border: 1px solid var(--cinema-border); border-radius: .85rem;
    }
    a {
      display: flex; align-items: center; justify-content: center; gap: .5rem; min-height: 2.6rem;
      padding: .45rem .8rem; color: var(--cinema-muted); border-radius: .6rem;
      font-size: .88rem; font-weight: 600; text-decoration: none;
    }
    a:hover, a:focus-visible { color: #fff; background: var(--cinema-raised); }
    a.current { background: var(--cinema-accent); color: var(--cinema-ink); }
    a:focus-visible { outline: 2px solid var(--cinema-accent); outline-offset: 2px; }
    @media (max-width: 560px) {
      nav { display: grid; width: auto; grid-template-columns: repeat(2, minmax(0, 1fr)); }
      a { padding-inline: .35rem; }
    }
  `
})
export class CinemaNavComponent {
  protected readonly pages = [
    { slug: 'descubrir', label: 'Descubrir', icon: 'compass' },
    { slug: 'seguimiento', label: 'Seguimiento', icon: 'list' },
    { slug: 'calendario', label: 'Calendario', icon: 'calendar' },
    { slug: 'estadisticas', label: 'Estadísticas', icon: 'chart-bar' }
  ];
}
