import { SynopsisComponent } from '../../../synopsis.component';
import { DecimalPipe } from '@angular/common';
import { Component, ElementRef, Pipe, PipeTransform, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { Subscription } from 'rxjs';
import { RouterLink } from '@angular/router';
import { videoLink } from 'src/app/interfaces/catalog-navigation';
import {
  AnimeDetail, AnimeFranchise, AnimeFranchiseItem, AnimeStatus, LocalAnimeEpisode, MalService, animeStatuses
} from 'src/app/services/mal.service';
import { broadcastLabel } from '../../anime-broadcast';

export interface AnimePreview {
  id: number;
  title: string;
  cover: string | null;
  year?: string;
  episodes?: number;
  score?: number | null;
  mean?: number | null;
  genres?: string[];
  genreIds?: number[];
  studios?: string[];
  format?: string;
  airingStatus?: string;
  broadcast?: { day: string; time: string } | null;
  episodeDuration?: number;
  inLibrary?: boolean;
  localEpisodeCount?: number;
  localEpisode?: LocalAnimeEpisode;
  source?: string;
  rating?: string;
  season?: string;
  members?: number;
  trackingStatus?: string;
  url?: string;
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
  readonly seasonLabels: Record<string, string> = {
    winter: 'Invierno', spring: 'Primavera', summer: 'Verano', fall: 'Otoño'
  };
  readonly sourceLabels: Record<string, string> = {
    original: 'Original', manga: 'Manga', light_novel: 'Novela ligera', novel: 'Novela', game: 'Videojuego',
    visual_novel: 'Novela visual', music: 'Música', anime: 'Basado en anime', other: 'Otra'
  };
  readonly ratingLabels: Record<string, string> = { g: 'G', pg: 'PG', pg_13: 'PG-13', r: 'R', r_plus: 'R+', rx: 'RX' };
  readonly compareEnabled = input(false);
  readonly moreLikeEnabled = input(false);
  readonly compareFull = input(false);
  readonly quickActions = input(false);
  readonly actionBusyId = input<number | null>(null);
  readonly selectedIds = input<readonly number[]>([]);
  readonly compareToggle = output<AnimePreview>();
  readonly moreLikeRequest = output<AnimePreview>();
  readonly planRequest = output<AnimePreview>();
  readonly dismissRequest = output<AnimePreview>();
  readonly compareSelected = computed(() => {
    const id = this.anime()?.id;
    return id !== undefined && this.selectedIds().includes(id);
  });
  readonly busy = computed(() => this.anime()?.id !== undefined && this.actionBusyId() === this.anime()?.id);
  readonly broadcastLabel = broadcastLabel;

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

  requestCompare() {
    const item = this.anime();
    if (!item || (this.compareFull() && !this.compareSelected())) return;
    this.compareToggle.emit(item);
    this.closeDialog();
  }

  requestMoreLike() {
    const item = this.anime();
    if (!item) return;
    this.moreLikeRequest.emit(item);
    this.closeDialog();
  }

  trackingLabel(status: string): string {
    return this.trackingLabels.get(status as AnimeStatus) ?? status;
  }

  requestPlan() {
    const item = this.anime();
    if (!item || item.trackingStatus || this.busy()) return;
    this.planRequest.emit(item);
  }

  requestDismiss() {
    const item = this.anime();
    if (!item || this.busy()) return;
    this.dismissRequest.emit(item);
  }

  hasOpen(id: number): boolean {
    return this.anime()?.id === id;
  }

  markTracked(id: number, status: string) {
    const item = this.anime();
    if (item?.id === id) this.anime.set({ ...item, trackingStatus: status });
  }

  dismissOpen() {
    this.anime.set(null);
    this.closeDialog();
  }

  closeFromAction() {
    this.closeDialog();
  }

  backdropClose(event: MouseEvent, dialog: HTMLDialogElement): void {
    if (event.target === dialog) dialog.close();
  }

  private closeDialog() {
    const dialog = this.dialog().nativeElement;
    if (dialog.open) dialog.close();
  }

  close() { this.requests.unsubscribe(); }
  ngOnDestroy() { this.close(); }
}
