import { DecimalPipe } from '@angular/common';
import { Component, ElementRef, inject, signal, viewChild } from '@angular/core';
import { Subscription } from 'rxjs';
import { AnimeDetail, MalService } from 'src/app/services/mal.service';

export interface AnimePreview {
  id: number;
  title: string;
  cover: string | null;
  year?: string;
  episodes?: number;
  score?: number | null;
  mean?: number | null;
}

@Component({
  selector: 'app-anime-detail',
  imports: [DecimalPipe],
  templateUrl: './anime-detail.component.html',
  styleUrl: './anime-detail.component.css'
})
export class AnimeDetailComponent {
  private readonly mal = inject(MalService);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private requests = new Subscription();
  readonly anime = signal<AnimePreview | null>(null);
  readonly detail = signal<AnimeDetail | null>(null);
  readonly enlarged = signal(false);
  readonly failedCover = signal<string | null>(null);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly translated = signal('');
  readonly showTranslation = signal(false);
  readonly translating = signal(false);
  readonly translationError = signal('');

  open(anime: AnimePreview, enlarged = false) {
    this.requests.unsubscribe();
    this.requests = new Subscription();
    this.anime.set(anime);
    this.detail.set(null);
    this.enlarged.set(enlarged);
    this.failedCover.set(null);
    this.translated.set('');
    this.showTranslation.set(false);
    this.translating.set(false);
    this.translationError.set('');
    const dialog = this.dialog().nativeElement;
    if (!dialog.open) dialog.showModal();
    this.load(anime.id);
  }

  load(id: number) {
    this.loading.set(true);
    this.error.set('');
    this.requests.add(this.mal.detail(id).subscribe({
      next: detail => { this.detail.set(detail); this.loading.set(false); },
      error: () => { this.error.set('No se pudo cargar la ficha de MyAnimeList.'); this.loading.set(false); }
    }));
  }

  toggleTranslation(id: number) {
    if (this.translated()) {
      this.showTranslation.update(value => !value);
      return;
    }
    this.translating.set(true);
    this.translationError.set('');
    this.requests.add(this.mal.translateSynopsis(id).subscribe({
      next: ({ synopsis }) => {
        this.translated.set(synopsis);
        this.showTranslation.set(true);
        this.translating.set(false);
      },
      error: () => {
        this.translationError.set('La traducción no está disponible en este momento.');
        this.translating.set(false);
      }
    }));
  }

  close() { this.requests.unsubscribe(); }
  ngOnDestroy() { this.close(); }
}
