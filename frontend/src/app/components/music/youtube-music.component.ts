import { CommonModule } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnChanges, OnDestroy, OnInit, Output, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { EMPTY, Subscription, catchError, exhaustMap, finalize, timer } from 'rxjs';
import { environments } from 'src/environments/environments';
import { MusicService } from '../../services/music.service';
import { youtubeGenres } from './youtube-genres';
import { uniqueDiscoveryTracks } from './music-discovery';
import { youtubeImportHint, youtubeVideoIdFromUrl } from './youtube-jobs';
import { LoginService } from '../../services/login.service';
import { isYoutubeTrack, MusicPlayerService, YoutubeQueueTrack } from '../../services/music-player.service';

interface SuggestedTrack {
  id: string;
  title: string;
  artist: string;
  duration?: number | null;
}

interface ImportJob {
  id: string;
  url?: string;
  state: 'queued' | 'running' | 'finished' | 'cancelled';
  imported: number;
  skipped: number;
  failures: { id?: string; message: string }[];
  progress?: { percent?: number; phase?: string };
  message?: string;
}

@Component({
  selector: 'app-youtube-music',
  imports: [CommonModule, FormsModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './youtube-music.component.html',
  styleUrl: './youtube-music.component.css'
})
export class YouTubeMusicComponent implements OnInit, OnChanges, OnDestroy {
  @Output() imported = new EventEmitter<void>();
  @Input() relatedQuery = '';
  @Input() excludeVideo = '';
  private readonly http = inject(HttpClient);
  private readonly player = inject(MusicPlayerService);
  queueStatus = '';
  private readonly api = environments.baseURL + '/api';
  private readonly jobsUrl = this.api + '/music-import/youtube/jobs';
  private readonly requests = new Subscription();
  private searchRequest?: Subscription;
  private metadataRequest?: Subscription;
  private retryAppend = false;
  private jobPoll?: Subscription;
  private readonly pendingJobs = new Map<string, string>();
  readonly canImport = inject(LoginService).isAdmin();
  readonly themes = [
    { id: 'pop', name: 'Pop' },
    { id: 'rock', name: 'Rock' },
    { id: 'electronic', name: 'Electrónica' },
    { id: 'latin', name: 'Latina' },
    { id: 'indie', name: 'Indie' },
    { id: 'hiphop', name: 'Hip hop' },
    { id: 'jazz', name: 'Jazz' },
    { id: 'metal', name: 'Metal' },
    { id: 'soul', name: 'Soul y funk' },
    { id: 'reggae', name: 'Reggae' },
    { id: 'acoustic', name: 'Acústica' },
    { id: 'classical', name: 'Clásica' },
    { id: 'soundtracks', name: 'Bandas sonoras' },
    { id: 'anime', name: 'Anime' }
  ];
  readonly imports = new Map<string, string>();
  theme = 'pop';
  facet = 0;
  genrePage = 0;
  searchOffset = 0;
  searchHasMore = false;
  searchFinished = false;
  readonly extraSearches = ['new releases', 'classics', 'deep cuts', 'live sessions'];
  get themeName(): string { return this.themes.find(item => item.id === this.theme)?.name || ''; }
  get facets(): { name: string; query: string }[] { return youtubeGenres[this.theme] || []; }
  query = '';
  searchTerm = '';
  section: 'songs' | 'videos' = 'videos';
  private excludedTrack?: string;
  tracks: SuggestedTrack[] = [];
  metadataPending = new Set<string>();
  loading = false;
  error = '';
  folders: string[] = [];
  destination = 'Importaciones';
  newFolder = '';
  importTrack?: SuggestedTrack;
  submitting = false;
  importError = '';

  ngOnInit(): void {
    this.requests.add(this.player.current$.subscribe(queue => {
      const track = queue?.tracks[queue.index];
      this.youtubeTrack = isYoutubeTrack(track) ? track : undefined;
    }));
    if (!this.relatedQuery) this.load(this.theme);
    if (this.canImport) {
      this.requests.add(this.http.get<{ folders: string[] }>(this.api + '/music-import/folders').subscribe({
        next: result => this.folders = result.folders.filter(folder => folder !== 'Importaciones'),
        error: () => { this.folders = []; }
      }));
      this.recoverJobs();
    }
  }

  /** Restores queued or running imports after navigating back to YouTube Music. */
  private recoverJobs(): void {
    this.requests.add(this.http.get<ImportJob[]>(this.jobsUrl).subscribe({
      next: jobs => {
        let pending = false;
        for (const job of jobs) {
          if (job.state !== 'queued' && job.state !== 'running') continue;
          const track = job.url ? youtubeVideoIdFromUrl(job.url) : undefined;
          if (!track) continue;
          this.pendingJobs.set(track, job.id);
          const current = this.imports.get(track);
          if (!current || job.state === 'running' && !current.includes('%')) {
            const percent = job.progress?.percent;
            this.imports.set(track, job.state === 'queued' ? 'En cola'
              : percent == null ? 'Importando…' : 'Importando · ' + Math.round(percent) + '%');
          }
          pending = true;
        }
        if (pending) this.watchJobs();
      },
      error: () => { /* Jobs remain visible from the next import action. */ }
    }));
  }

  ngOnChanges(): void {
    if (!this.relatedQuery) return;
    this.searchOffset = 0;
    this.searchHasMore = false;
    this.searchFinished = false;
    this.query = this.searchTerm = this.relatedQuery;
    this.section = 'videos';
    this.excludedTrack = this.excludeVideo;
    this.fetchTracks();
  }

  ngOnDestroy(): void {
    this.searchRequest?.unsubscribe();
    this.metadataRequest?.unsubscribe();
    this.requests.unsubscribe();
    this.jobPoll?.unsubscribe();
  }

  load(theme: string): void {
    this.theme = theme;
    this.selectFacet(0);
  }

  selectFacet(index: number): void {
    if (!this.facets[index]) return;
    this.facet = index;
    this.genrePage = 0;
    this.query = this.searchTerm = '';
    this.section = 'songs';
    this.excludedTrack = undefined;
    this.fetchTracks();
  }

  moreFromGenre(): void {
    if (this.loading || this.genrePage >= this.extraSearches.length) return;
    this.genrePage++;
    this.fetchTracks(true);
  }

  search(section: 'songs' | 'videos' = 'songs'): void {
    const term = this.query.trim();
    if (term.length < 2) return;
    this.searchTerm = term;
    this.searchOffset = 0;
    this.searchHasMore = false;
    this.searchFinished = false;
    this.section = section;
    this.excludedTrack = undefined;
    this.fetchTracks();
  }

  private readonly music = inject(MusicService);

  moreSearchResults(): void {
    if (this.loading || !this.searchTerm || !this.searchHasMore || this.searchOffset >= 180) return;
    this.searchOffset += 20;
    this.fetchTracks(true);
  }

  retrySearch(): void { this.fetchTracks(this.retryAppend); }

  fetchTracks(append = false): void {
    this.retryAppend = append;
    this.searchRequest?.unsubscribe();
    this.metadataRequest?.unsubscribe();
    this.metadataPending.clear();
    if (!append) this.tracks = [];
    this.error = '';
    this.loading = true;
    const params: Record<string, string> = this.searchTerm
      ? { q: this.searchTerm, section: this.section, offset: String(this.searchOffset) }
      : { q: this.genreQuery(), section: 'songs' };
    this.searchRequest = this.music.youtubeMusic(params)
      .pipe(finalize(() => this.loading = false)).subscribe({
        next: tracks => {
          const excluded = new Set(this.excludedTrack ? [this.excludedTrack] : []);
          const previousCount = append ? this.tracks.length : 0;
          this.tracks = uniqueDiscoveryTracks(append ? [...this.tracks, ...tracks] : tracks, excluded);
          this.metadataPending = new Set(this.tracks.filter(track => !track.artist || !track.duration).map(track => track.id));
          this.metadataRequest = this.music.hydrateYoutubeTracks(this.tracks).subscribe(metadataList => {
            for (const metadata of metadataList) {
              this.metadataPending.delete(metadata.id);
              this.tracks = this.tracks.map(track => track.id === metadata.id
                ? {
                  ...track,
                  title: track.title || metadata.title || track.title,
                  artist: track.artist || metadata.artist,
                  duration: track.duration ?? metadata.duration
                } : track);
            }
          });
          if (this.searchTerm) {
            this.searchHasMore = tracks.length > 0 && this.tracks.length > previousCount && this.searchOffset < 180;
            this.searchFinished = append && !this.searchHasMore;
          }
        },
        error: error => this.error = this.describe(error, 'No se pudieron cargar las sugerencias.')
      });
  }

  private genreQuery(): string {
    const query = this.facets[this.facet]?.query || 'pop songs';
    if (!this.genrePage) return query;
    const topic = query.replace(/\s+(songs|tracks|music|pieces)$/i, '');
    return (topic + ' ' + this.extraSearches[this.genrePage - 1]).slice(0, 100);
  }

  play(track: SuggestedTrack): void {
    this.player.playYoutube(this.queueTrack(track));
  }

  addToQueue(track: SuggestedTrack): void {
    if (!/^[\w-]{11}$/.test(track.id)) return;
    this.player.add(this.queueTrack(track));
    this.queueStatus = 'En la cola: ' + track.title;
  }

  nowPlaying(track: SuggestedTrack): boolean {
    return this.youtubeTrack?.id === track.id;
  }

  youtubeTrack?: YoutubeQueueTrack;

  private queueTrack(track: SuggestedTrack): YoutubeQueueTrack {
    return { ...track, duration: track.duration ?? null, source: 'youtube' };
  }

  formatDuration(seconds: number): string {
    return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  }

  selectImport(track: SuggestedTrack): void {
    this.importTrack = track;
    this.importError = '';
  }

  importing(id: string): boolean { return this.pendingJobs.has(id); }

  enqueue(track: SuggestedTrack): void {
    if (!this.canImport || this.submitting || this.pendingJobs.has(track.id)) return;
    this.importError = '';
    this.submitting = true;
    this.requests.add(this.http.post<{ id: string }>(this.jobsUrl, {
      url: 'https://music.youtube.com/watch?v=' + track.id,
      folder: this.destination,
      newFolder: this.newFolder.trim()
    }).pipe(finalize(() => this.submitting = false)).subscribe({
      next: job => {
        this.importTrack = undefined;
        this.newFolder = '';
        this.imports.set(track.id, 'En cola');
        this.pendingJobs.set(track.id, job.id);
        this.watchJobs();
      },
      error: error => this.importError = this.describe(error, 'No se pudo añadir la pista a la cola.')
    }));
  }

  private watchJobs(): void {
    if (this.jobPoll && !this.jobPoll.closed) return;
    this.jobPoll = timer(0, 3000).pipe(exhaustMap(() => this.http.get<ImportJob[]>(this.jobsUrl).pipe(
      catchError(() => EMPTY)
    ))).subscribe(jobs => {
      for (const [track, id] of this.pendingJobs) {
        const job = jobs.find(item => item.id === id);
        if (!job) {
          this.pendingJobs.delete(track);
          this.imports.set(track, 'La importación ya no está en la cola.');
          continue;
        }
        if (job.state === 'queued') continue;
        if (job.state === 'running') {
          const percent = job.progress?.percent;
          this.imports.set(track, percent == null ? 'Importando…' : 'Importando · ' + Math.round(percent) + '%');
          continue;
        }
        this.pendingJobs.delete(track);
        if (job.imported) {
          this.imports.set(track, 'Añadida a Música');
          this.imported.emit();
        } else {
          const message = job.state === 'cancelled' ? 'Importación cancelada' :
            job.failures[0]?.message || job.message || (job.skipped ? 'Ya existe en esa carpeta' : 'La importación no se completó');
          this.imports.set(track, this.withHint(message));
        }
      }
      if (!this.pendingJobs.size) this.jobPoll?.unsubscribe();
    });
  }

  private describe(error: HttpErrorResponse, fallback: string): string {
    return this.withHint(typeof error.error?.error === 'string' ? error.error.error : fallback);
  }

  private withHint(message: string): string {
    const hint = youtubeImportHint(message);
    return hint && !message.includes(hint) ? message + ' ' + hint : message;
  }
}
