import { CommonModule } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnChanges, OnDestroy, OnInit, Output, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { EMPTY, Subscription, catchError, exhaustMap, finalize, timer } from 'rxjs';
import { environments } from 'src/environments/environments';
import { MusicService } from '../../services/music.service';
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
  state: 'queued' | 'running' | 'finished' | 'cancelled';
  imported: number;
  skipped: number;
  failures: { message: string }[];
  progress?: { percent?: number };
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
  query = '';
  searchTerm = '';
  section: 'songs' | 'videos' = 'videos';
  private excludedTrack?: string;
  tracks: SuggestedTrack[] = [];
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
    }
  }

  ngOnChanges(): void {
    if (!this.relatedQuery) return;
    this.query = this.searchTerm = this.relatedQuery;
    this.section = 'videos';
    this.excludedTrack = this.excludeVideo;
    this.fetchTracks();
  }

  ngOnDestroy(): void {
    this.searchRequest?.unsubscribe();
    this.requests.unsubscribe();
    this.jobPoll?.unsubscribe();
  }

  load(theme: string): void {
    this.theme = theme;
    this.query = this.searchTerm = '';
    this.section = 'videos';
    this.excludedTrack = undefined;
    this.fetchTracks();
  }

  search(section: 'songs' | 'videos' = 'videos'): void {
    const term = this.query.trim();
    if (term.length < 2) return;
    this.searchTerm = term;
    this.section = section;
    this.excludedTrack = undefined;
    this.fetchTracks();
  }

  private readonly music = inject(MusicService);

  fetchTracks(): void {
    this.searchRequest?.unsubscribe();
    this.tracks = [];
    this.error = '';
    this.loading = true;
    const params: Record<string, string> = this.searchTerm
      ? { q: this.searchTerm, section: this.section }
      : { theme: this.theme };
    this.searchRequest = this.music.youtubeMusic(params)
      .pipe(finalize(() => this.loading = false)).subscribe({
        next: tracks => this.tracks = tracks.filter(track => track.id !== this.excludedTrack),
        error: error => this.error = this.describe(error, 'No se pudieron cargar las sugerencias.')
      });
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
        if (!job) continue;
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
          this.imports.set(track, job.state === 'cancelled' ? 'Importación cancelada' :
            job.failures[0]?.message || job.message || (job.skipped ? 'Ya existe en esa carpeta' : 'La importación no se completó'));
        }
      }
      if (!this.pendingJobs.size) this.jobPoll?.unsubscribe();
    });
  }

  private describe(error: HttpErrorResponse, fallback: string): string {
    return typeof error.error?.error === 'string' ? error.error.error : fallback;
  }
}
