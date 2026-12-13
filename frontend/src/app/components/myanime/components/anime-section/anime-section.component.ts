import { Component } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';

@Component({
  selector: 'app-anime-section',
  imports: [RouterLink, RouterLinkActive],
  template: `
    <div class="anime-shell">
      <header class="anime-rail">
        <a class="anime-brand" routerLink="/populares">
          <span><i class="pi pi-compass" aria-hidden="true"></i></span> Anime
        </a>
        <nav class="anime-tabs" aria-label="Secciones de anime">
          @for (page of pages; track page.url) {
            <a [routerLink]="page.url" routerLinkActive="current" ariaCurrentWhenActive="page">
              <i [class]="'pi pi-' + page.icon" aria-hidden="true"></i>{{ page.label }}
            </a>
          }
        </nav>
      </header>
      <ng-content></ng-content>
    </div>
  `,
  styleUrl: './anime-section.component.css'
})
export class AnimeSectionComponent {
  readonly pages = [
    { label: 'Populares', url: '/populares', icon: 'star' },
    { label: 'Explorador', url: '/anime/explorar', icon: 'filter' },
    { label: 'Temporadas', url: '/temporada', icon: 'calendar' },
    { label: 'Géneros', url: '/generos', icon: 'tag' },
    { label: 'Seguimiento', url: '/anime/seguimiento', icon: 'list' }
  ];
}
