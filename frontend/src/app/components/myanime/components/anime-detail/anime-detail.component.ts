import { SynopsisComponent } from '../../../synopsis.component';
import { DecimalPipe } from '@angular/common';
import { Component, ElementRef, Pipe, PipeTransform, inject, signal, viewChild } from '@angular/core';
import { Subscription } from 'rxjs';
import { RouterLink } from '@angular/router';
import { videoLink } from 'src/app/interfaces/catalog-navigation';
import { AnimeDetail, AnimeFranchise, AnimeFranchiseItem, MalService, animeStatuses } from 'src/app/services/mal.service';

export interface AnimePreview {
  id: number;
  title: string;
  cover: string | null;
  year?: string;
  episodes?: number;
  score?: number | null;
  mean?: number | null;
}

@Pipe({ name: 'franchiseGroup' })
class FranchiseGroupPipe implements PipeTransform {
  transform(items: AnimeFranchiseItem[], group: AnimeFranchiseItem['group']): AnimeFranchiseItem[] {
    return items.filter(item => item.group === group);
  }
}

@Component({
  selector: 'app-anime-detail',
  imports: [SynopsisComponent, DecimalPipe, RouterLink, FranchiseGroupPipe],
  templateUrl: './anime-detail.component.html',
  styleUrl: './anime-detail.component.css'
})
export class AnimeDetailComponent {
  private readonly mal = inject(MalService);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private requests = new Subscription();
  readonly videoLink = videoLink;
  readonly trackingLabels = new Map(animeStatuses.map(status => [status.id, status.label]));
  readonly franchise = signal<AnimeFranchise | null>(null);
  readonly franchiseLoading = signal(false);
  readonly franchiseError = signal('');
  readonly groups = [
    { id: 'main', label: 'Historia principal' }, { id: 'extra', label: 'Historias paralelas y especiales' },
    { id: 'alternative', label: 'Versiones alternativas' }
  ] as const;
  readonly anime = signal<AnimePreview | null>(null);
  readonly detail = signal<AnimeDetail | null>(null);
  readonly enlarged = signal(false);
  readonly failedCover = signal<string | null>(null);
  readonly loading = signal(false);
  readonly error = signal('');

  open(anime: AnimePreview, enlarged = false) {
    this.requests.unsubscribe();
    this.requests = new Subscription();
    this.anime.set(anime);
    this.detail.set(null);
    this.franchise.set(null);
    this.franchiseLoading.set(false);
    this.franchiseError.set('');
    this.enlarged.set(enlarged);
    this.failedCover.set(null);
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

  loadFranchise(id: number) {
    if (this.franchiseLoading() || this.franchise()) return;
    this.franchiseLoading.set(true);
    this.franchiseError.set('');
    this.requests.add(this.mal.franchise(id).subscribe({
      next: data => { this.franchise.set(data); this.franchiseLoading.set(false); },
      error: () => { this.franchiseError.set('No se pudo cargar la franquicia.'); this.franchiseLoading.set(false); }
    }));
  }

  close() { this.requests.unsubscribe(); }
  ngOnDestroy() { this.close(); }
}
