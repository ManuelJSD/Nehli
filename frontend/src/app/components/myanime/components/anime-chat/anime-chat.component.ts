import { Component, ElementRef, OnDestroy, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { Subscription, filter, finalize, map, startWith } from 'rxjs';
import { Marked } from 'marked';
import { videoLink } from 'src/app/interfaces/catalog-navigation';
import { AnimeChatItem, MalService } from 'src/app/services/mal.service';
import { AnimeChatWindowService } from 'src/app/services/anime-chat-window.service';
import { MusicPlayerService } from 'src/app/services/music-player.service';
import { AnimeDetailComponent } from '../anime-detail/anime-detail.component';

const escapeMarkup = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const chatMarkdown = new Marked({
  breaks: true,
  renderer: {
    html: token => escapeMarkup(token.raw),
    image: token => escapeMarkup(token.text)
  }
});

@Component({
  selector: 'app-anime-chat',
  imports: [FormsModule, RouterLink, AnimeDetailComponent],
  templateUrl: './anime-chat.component.html',
  styleUrl: './anime-chat.component.css'
})
export class AnimeChatComponent implements OnDestroy {
  private readonly mal = inject(MalService);
  private readonly requests = new Subscription();
  readonly window = inject(AnimeChatWindowService);
  private readonly router = inject(Router);
  readonly inAnime = toSignal(this.router.events.pipe(
    filter(event => event instanceof NavigationEnd),
    map(event => event.urlAfterRedirects),
    startWith(this.router.url),
    map(url => /^\/(?:anime\/seguimiento|populares|temporada|generos)(?:[?#]|$)/.test(url))
  ));
  readonly music = toSignal(inject(MusicPlayerService).current$);
  private readonly heading = viewChild<ElementRef<HTMLElement>>('heading');
  private readonly launcher = viewChild<ElementRef<HTMLButtonElement>>('launcher');
  private frame?: number;
  private readonly shown = new Set<number>();
  private recent: Pick<AnimeChatItem, 'id' | 'title'>[] = [];
  readonly available = signal<boolean | null>(null);
  readonly checking = signal(false);
  readonly busy = signal(false);
  readonly expanded = signal(false);
  readonly error = signal('');
  readonly saveError = signal('');
  readonly turns = signal<{ prompt: string; reply: string; rendered: string }[]>([]);
  readonly items = signal<AnimeChatItem[]>([]);
  readonly saving = signal<number | null>(null);
  readonly videoLink = videoLink;
  prompt = '';
  recommendationStyle = 'affinity';

  constructor() {
    effect(() => {
      if (!this.window.isOpen()) return;
      untracked(() => this.check());
      this.frame = requestAnimationFrame(() => this.heading()?.nativeElement.focus());
    });
  }

  minimize(event?: Event): void {
    event?.stopPropagation();
    this.window.minimize();
    this.frame = requestAnimationFrame(() => this.launcher()?.nativeElement.focus());
  }

  check(): void {
    if (this.checking() || this.available()) return;
    this.error.set('');
    this.checking.set(true);
    this.requests.add(this.mal.chatStatus().pipe(finalize(() => this.checking.set(false))).subscribe({
      next: ({ available }) => this.available.set(available),
      error: () => this.error.set('No se pudo consultar la disponibilidad del chat.')
    }));
  }

  send(): void {
    const prompt = this.prompt.trim();
    if (!prompt || prompt.length > 600 || this.busy() || !this.available()) return;
    const history = this.turns().map(turn => turn.prompt).slice(-4);
    this.busy.set(true);
    this.error.set('');
    this.saveError.set('');
    this.requests.add(this.mal.askAnime([...history, prompt], this.window.filters(), [...this.shown], this.recent,
      this.turns().at(-1)?.reply, this.recommendationStyle === 'variety')
      .pipe(finalize(() => this.busy.set(false))).subscribe({
      next: ({ reply, items }) => {
        const rendered = chatMarkdown.parse(reply, { async: false });
        this.turns.update(turns => [...turns.slice(-4), { prompt, reply, rendered }]);
        this.items.set(items);
        if (items.length) this.recent = items.map(({ id, title }) => ({ id, title: title.slice(0, 250) }));
        for (const item of items) {
          this.shown.add(item.id);
          if (this.shown.size > 300) this.shown.delete(this.shown.values().next().value!);
        }
        this.prompt = '';
      },
      error: response => this.error.set(response.error?.message || 'No se pudo completar la consulta.')
    }));
  }

  resetConversation(): void {
    if (this.busy() || this.saving() !== null) return;
    this.turns.set([]);
    this.items.set([]);
    this.shown.clear();
    this.recent = [];
    this.error.set('');
    this.saveError.set('');
    this.prompt = '';
  }

  sendOnEnter(event: Event): void {
    const key = event as KeyboardEvent;
    if (key.shiftKey || key.isComposing || key.keyCode === 229) return;
    key.preventDefault();
    this.send();
  }

  add(item: AnimeChatItem): void {
    if (this.saving() !== null || item.tracking) return;
    this.saving.set(item.id);
    this.saveError.set('');
    this.requests.add(this.mal.save(item.id, { status: 'plan_to_watch', episodes: 0, score: 0 })
      .pipe(finalize(() => this.saving.set(null))).subscribe({
        next: tracking => {
          this.items.update(items => items.map(result => result.id === item.id ? { ...result, tracking } : result));
          this.window.notifyAdded(item.id);
        },
        error: response => this.saveError.set(response.error?.message || 'No se pudo guardar el título en MyAnimeList.')
      }));
  }

  ngOnDestroy(): void {
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.window.reset();
    this.requests.unsubscribe();
  }
}
