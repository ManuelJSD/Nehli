import { displayName, seasonNumber } from 'src/app/interfaces/display-name';
import { shiftWebVtt } from 'src/app/interfaces/subtitle-timing';
import { LoginService } from 'src/app/services/login.service';
import { ChangeDetectionStrategy, Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild, inject } from '@angular/core';
import { PlaybackFocusService } from 'src/app/services/playback-focus.service';
import { ActivatedRoute } from '@angular/router';
import { catchError, finalize, forkJoin, map, of, Subscription, switchMap, timeout } from 'rxjs';
import videojs from 'video.js';
import { VideoMetadata, VideoQuality, VideoTrack, WatchProgress } from 'src/app/interfaces/video.interface';
import { SkipKind, VideoMarkers, skipSegments } from 'src/app/interfaces/video-markers';
import { findPreferredTrack, trackPreference, TrackPreferences } from 'src/app/interfaces/track-preferences';
import { TrackPreferencesService } from 'src/app/services/track-preferences.service';
import { PlaybackDiagnostic, VideoService } from 'src/app/services/video.service';
import { WatchProgressService } from 'src/app/services/watch-progress.service';
import { ViewingService } from 'src/app/services/viewing.service';
import { VideoPreparationService } from 'src/app/services/video-preparation.service';
import { AnimePlaybackEpisode, MalService } from 'src/app/services/mal.service';
import { exactTraktMatch, traktEpisode, traktKind, traktQuery, watchedOnTrakt, TraktEpisode, TraktService, TraktTitle } from 'src/app/services/trakt.service';
import { environments } from 'src/environments/environments';

interface TreeNode {
  key: string;
  label: string;
  children?: TreeNode[];
  data?: { name: string; relPath: string };
}

type SubtitleStyle = {
  size: 'small' | 'normal' | 'large';
  color: string;
  background: 'transparent' | 'rgba(0, 0, 0, 0.6)' | '#000000';
  outline: boolean;
};

const subtitleStyleKey = 'nehli.subtitleStyle';
const defaultSubtitleStyle: SubtitleStyle = {
  size: 'normal',
  color: '#ffffff',
  background: 'transparent',
  outline: true
};

function readSubtitleStyle(): SubtitleStyle {
  try {
    const saved = JSON.parse(localStorage.getItem(subtitleStyleKey) || '{}') as Partial<SubtitleStyle> | null;
    return {
      size: saved?.size === 'small' || saved?.size === 'large' ? saved.size : 'normal',
      color: typeof saved?.color === 'string' && /^#[0-9a-f]{6}$/i.test(saved.color) ? saved.color : '#ffffff',
      background: saved?.background === '#000000' || saved?.background === 'rgba(0, 0, 0, 0.6)'
        ? saved.background
        : 'transparent',
      outline: saved?.outline !== false
    };
  } catch {
    return { ...defaultSubtitleStyle };
  }
}

const playerSpanish = {
  'Play': 'Reproducir',
  'Pause': 'Pausar',
  'Play Video': 'Reproducir vídeo',
  'Mute': 'Silenciar',
  'Unmute': 'Activar sonido',
  'Volume Level': 'Volumen',
  'Progress Bar': 'Progreso',
  'Playback Rate': 'Velocidad de reproducción',
  'Fullscreen': 'Pantalla completa',
  'Exit Fullscreen': 'Salir de pantalla completa',
  'Picture-in-Picture': 'Imagen en imagen',
  'Exit Picture-in-Picture': 'Salir de imagen en imagen',
  'Skip backward {1} seconds': 'Retroceder {1} segundos',
  'Skip forward {1} seconds': 'Adelantar {1} segundos',
  'Current Time': 'Tiempo transcurrido',
  'Duration': 'Duración'
};

const playerControls = {
  skipButtons: { backward: 10, forward: 10 },
  volumePanel: { inline: false },
  remainingTimeDisplay: false,
  subsCapsButton: false,
  playbackRateMenuButton: false
};

@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
  selector: 'app-video',
  templateUrl: './video.component.html',
  styleUrls: ['./video.component.css', './video-overlay.css']
})
export class VideoComponent implements OnInit, OnDestroy {
  @ViewChild('playerOverlay', { static: true }) private overlay!: ElementRef<HTMLElement>;
  @ViewChild('settingsButton') private settingsButton?: ElementRef<HTMLButtonElement>;
  category = '';
  subcategory = '';
  video = '';
  videoRelPath = '';
  preparedCopyId?: string;
  confirmPreparedCopyRemoval = false;
  preparedCopyBusy = false;
  preparedCopyMessage = '';
  filesTree: TreeNode[] = [];
  episodeCount = 0;
  nextEpisode?: TreeNode;
  episodeQuery = '';
  episodesExpanded = !window.matchMedia('(max-width: 920px)').matches;
  openEpisodeGroups = new Set<string>();
  seriesProgress = new Map<string, WatchProgress>();
  private seriesRequest?: Subscription;
  private readonly playbackId = Array.from(crypto.getRandomValues(new Uint8Array(16)),
    byte => byte.toString(16).padStart(2, '0')).join('');
  private playbackSequence = 0;
  private lastPlaybackReport = 0;
  private playbackHeartbeat?: ReturnType<typeof setInterval>;
  get matchingEpisodes(): TreeNode[] {
    const query = this.episodeQuery.trim().toLocaleLowerCase('es');
    return this.episodes.filter(node => (node.data?.name || node.label || '').toLocaleLowerCase('es').includes(query));
  }

  autoplay = false;
  autoplayReady = false;
  autoplayError = '';
  countdown = 0;
  showNextEpisode = false;
  malEpisode?: AnimePlaybackEpisode;
  malFeedback = '';
  malError = '';
  malSaving = false;
  private malPath = '';
  private malLookup?: Subscription;
  private traktRequest?: Subscription;
  traktPrompt?: { title: TraktTitle; episode: TraktEpisode };
  traktSaving = false;
  traktError = '';
  traktMessage = '';
  private readonly malWrites = new Subscription();
  private countdownTimer?: ReturnType<typeof setInterval>;
  private viewingRequest?: Subscription;
  private readonly playbackFocus = inject(PlaybackFocusService);
  private focusRequest?: Subscription;
  loadingVideo = true;
  selectedNode: TreeNode | null = null;
  audios: VideoTrack[] = [];
  subtitles: VideoTrack[] = [];
  subtitleOptions: { title: string; index: number }[] = [];
  currentAudioIndex?: number;
  currentSubtitleIndex = -1;
  playbackError = '';
  subtitleStatus = '';
  preferenceStatus = '';
  private preferences?: TrackPreferences;
  private preferenceUpdates: Partial<Record<keyof TrackPreferences, number>> = {};
  hasTextSubtitles = false;
  subtitleStyle = readSubtitleStyle();

  private episodes: TreeNode[] = [];
  private lastProgress?: { position: number; completed: boolean };
  private lastProgressAt = 0;
  private player?: ReturnType<typeof videojs>;
  private metadata?: VideoMetadata;
  private catalogRequest?: Subscription;
  private metadataRequest?: Subscription;
  private removeSubtitle?: () => void;
  diagnostic?: PlaybackDiagnostic | null;
  diagnosticOpen = false;
  startupMs?: number;
  diagnosticError = false;
  private diagnosticId?: string;
  private diagnosticStarted = 0;
  private diagnosticRequest?: Subscription;
  private loadedSubtitleIndex?: number;
  private originalSubtitle?: string;
  subtitleOffset = 0;
  settingsOpen = false;
  readonly speeds = [0.75, 1, 1.25, 1.5, 2];
  quality: 'automatic' | VideoQuality = 'automatic';
  speed = 1;
  playerTime = 0;
  resumePosition?: number;
  preview?: { x: number; time: number; chapter?: string };
  previewUrl?: string;
  private previewBucket?: number;
  private previewTimer?: ReturnType<typeof setTimeout>;
  private previewRequest?: Subscription;
  gestureFeedback = '';
  private gestureTimer?: ReturnType<typeof setTimeout>;
  private lastTap?: { side: number; time: number };
  private previousSubtitle?: number;
  readonly markerKinds = [
    { id: 'intro', label: 'Intro' }, { id: 'credits', label: 'Créditos' }
  ] as const;
  markers: VideoMarkers = {};
  markerFeedback = '';
  private skips: ReturnType<typeof skipSegments> = {};

  get chapters() { return this.metadata?.chapters || []; }
  get canUseSettings() { return Boolean(this.player); }
  get qualities() { return this.metadata?.qualities || []; }
  get defaultQualityLabel(): string {
    return this.metadata?.directPlay && !this.selectedSubtitle()?.image ? 'Original' : 'Automática';
  }
  get currentSkip(): SkipKind | undefined {
    if (this.loadingVideo || this.settingsOpen || this.showNextEpisode || !this.metadata) return;
    return this.markerKinds.find(({ id }) => {
      const segment = this.skips[id];
      return segment && this.playerTime >= segment.start && this.playerTime < segment.end - .25;
    })?.id;
  }
  get canAdjustSubtitle(): boolean {
    const track = this.selectedSubtitle();
    return !!track && !track.image;
  }

  seekChapter(value: string): void {
    const chapter = value ? this.chapters[Number(value)] : undefined;
    if (chapter) this.seekTo(chapter.start);
  }

  setQuality(quality: 'automatic' | VideoQuality): void {
    if (quality === this.quality || (quality !== 'automatic' && !this.qualities.includes(quality))) return;
    this.quality = quality;
    this.reloadSource();
  }

  setSpeed(rate: number): void {
    if (this.speeds.includes(rate)) this.player?.playbackRate(rate);
  }

  toggleSettings(): void {
    this.hideSeekPreview();
    this.settingsOpen = !this.settingsOpen;
  }

  closeSettings(): void {
    this.settingsOpen = false;
    this.settingsButton?.nativeElement.focus();
  }

  chooseResume(restart: boolean): void {
    if (!this.player || this.loadingVideo || this.resumePosition === undefined) return;
    const time = restart ? 0 : this.resumePosition;
    if (!this.seekTo(time)) return;
    this.resumePosition = undefined;
    this.player.play()?.catch(() => {});
  }

  restartVideo(): void {
    if (this.resumePosition !== undefined) this.chooseResume(true);
    else if (this.seekTo(0)) this.closeSettings();
  }

  private updateSeekPreview(event: PointerEvent): void {
    const duration = this.metadata?.duration || this.player?.duration();
    const track = this.player?.el().querySelector('.vjs-progress-holder')?.getBoundingClientRect();
    if (this.loadingVideo || this.settingsOpen || this.resumePosition !== undefined ||
        !duration || !Number.isFinite(duration) || !track?.width) return;
    const fraction = Math.max(0, Math.min(1, (event.clientX - track.left) / track.width));
    const time = fraction * duration;
    const x = track.left + fraction * track.width - this.overlay.nativeElement.getBoundingClientRect().left;
    const chapter = this.chapters.filter(item => item.start <= time && (item.end === undefined || item.end > time)).at(-1);
    this.preview = { time, x, chapter: chapter?.title };
    const bucket = Math.floor(Math.min(time, Math.max(0, duration - .01)) / 10) * 10;
    if (bucket === this.previewBucket) return;
    this.clearPreviewImage();
    this.previewBucket = bucket;
    const load = (retry: boolean) => {
      this.previewRequest = this.videoService.getSeekPreview(this.videoRelPath, bucket).subscribe({
        next: image => {
          if (image?.size) this.previewUrl = URL.createObjectURL(image);
          else if (retry) this.previewTimer = setTimeout(() => load(false), 350);
        },
        error: () => {}
      });
    };
    this.previewTimer = setTimeout(() => load(true), 140);
  }

  private clearPreviewImage(): void {
    clearTimeout(this.previewTimer);
    this.previewRequest?.unsubscribe();
    if (this.previewUrl) URL.revokeObjectURL(this.previewUrl);
    this.previewUrl = undefined;
    this.previewBucket = undefined;
  }

  private hideSeekPreview(): void {
    this.preview = undefined;
    this.clearPreviewImage();
  }

  @HostListener('document:keydown', ['$event'])
  handleShortcut(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || !this.player) return;
    if (event.key === 'Escape' && this.settingsOpen) {
      this.closeSettings();
      return;
    }
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (this.settingsOpen || target?.closest('input, select, textarea, button, a, summary, [contenteditable], [role="slider"]')) return;
    if (target !== document.body && !this.player.el().contains(target)) return;
    const key = event.key.toLowerCase();
    if (['arrowleft', 'arrowright', 'j', 'l'].includes(key)) {
      event.preventDefault();
      this.seekBy(key === 'arrowleft' || key === 'j' ? -10 : 10);
    } else if (key === 'c' && this.subtitles.length && !this.loadingVideo) {
      event.preventDefault();
      this.toggleSubtitle();
    }
  }

  private toggleSubtitle(): void {
    if (this.currentSubtitleIndex >= 0) {
      this.previousSubtitle = this.currentSubtitleIndex;
      this.cambiarSubtitulo({ value: -1 });
    } else {
      const track = this.subtitles.find(item => item.index === this.previousSubtitle) ??
        this.subtitles.find(item => item.default) ?? this.subtitles[0];
      if (track) this.cambiarSubtitulo({ value: track.index });
    }
  }

  private seekTo(seconds: number): boolean {
    if (!this.player || this.loadingVideo || this.pendingPlayback) return false;
    const duration = this.player.duration();
    if (!duration || !Number.isFinite(duration)) return false;
    this.player.currentTime(Math.min(duration, Math.max(0, seconds)));
    return true;
  }

  private seekBy(seconds: number): void {
    if (!this.seekTo((this.player?.currentTime() ?? 0) + seconds)) return;
    this.gestureFeedback = (seconds > 0 ? '+' : '−') + Math.abs(seconds) + ' s';
    clearTimeout(this.gestureTimer);
    this.gestureTimer = setTimeout(() => this.gestureFeedback = '', 800);
  }

  private readonly detectDoubleTap = (event: PointerEvent): void => {
    const target = event.target as HTMLElement;
    if (event.pointerType !== 'touch' || !event.isPrimary || this.settingsOpen || !target.classList.contains('vjs-tech')) return;
    const rect = target.getBoundingClientRect();
    const side = event.clientX < rect.left + rect.width / 2 ? -1 : 1;
    const time = performance.now();
    if (this.lastTap?.side === side && time - this.lastTap.time < 360) {
      event.preventDefault();
      this.lastTap = undefined;
      this.seekBy(side * 10);
    } else {
      this.lastTap = { side, time };
    }
  };

  skip(kind: SkipKind): void {
    const segment = this.skips[kind];
    if (segment) this.seekTo(segment.end);
  }

  private markerKey(): string {
    return 'nehli.videoMarkers:' + this.login.accountId + ':' + this.videoRelPath;
  }

  private readMarkers(): VideoMarkers {
    try { return JSON.parse(localStorage.getItem(this.markerKey()) || '{}') ?? {}; }
    catch { return {}; }
  }

  setMarker(kind: SkipKind, point: 'start' | 'end', final = false): void {
    if (this.loadingVideo || !this.metadata) return;
    const duration = this.metadata.duration || this.player?.duration() || 0;
    const time = final ? duration : this.player?.currentTime() ?? 0;
    if (!Number.isFinite(time) || time < 0 || time > duration) return;
    const segment = { ...this.markers[kind], [point]: time };
    if (segment.start !== undefined && segment.end !== undefined && segment.end <= segment.start + .25) {
      this.markerFeedback = 'El final debe estar después del inicio.';
      return;
    }
    this.markers = { ...this.markers, [kind]: segment };
    this.persistMarkers();
  }

  clearMarker(kind: SkipKind): void {
    const { [kind]: removed, ...markers } = this.markers;
    this.markers = markers;
    this.persistMarkers();
  }

  private persistMarkers(): void {
    this.refreshSkipSegments();
    try {
      localStorage.setItem(this.markerKey(), JSON.stringify(this.markers));
      this.markerFeedback = 'Marcas guardadas en este dispositivo.';
    } catch {
      this.markerFeedback = 'Las marcas se aplicarán durante esta reproducción.';
    }
  }

  private refreshSkipSegments(): void {
    this.skips = skipSegments(this.chapters, this.markers, this.metadata?.duration || this.player?.duration() || 0);
  }

  timestamp(seconds?: number): string {
    if (seconds === undefined) return '—';
    const whole = Math.floor(seconds);
    const hours = Math.floor(whole / 3600);
    const minutes = Math.floor(whole / 60) % 60;
    return (hours ? hours + ':' + String(minutes).padStart(2, '0') : String(minutes)) +
      ':' + String(whole % 60).padStart(2, '0');
  }

  private subtitleTimingKey(index: number): string {
    return 'nehli:subtitle-offset:' + this.videoRelPath + ':' + index;
  }

  adjustSubtitle(offset: number): void {
    const track = this.selectedSubtitle();
    if (!track || track.image || this.loadedSubtitleIndex !== track.index) return;
    this.subtitleOffset = Math.max(-30000, Math.min(30000, offset));
    try {
      const key = this.subtitleTimingKey(track.index);
      if (this.subtitleOffset) localStorage.setItem(key, String(this.subtitleOffset));
      else localStorage.removeItem(key);
    } catch {}
    if (this.originalSubtitle) this.setSubtitleText(this.originalSubtitle);
  }
  private subtitleRequest?: AbortController;
  private subtitleUrl?: string;
  private pendingPlayback?: { time: number; paused: boolean };
  private onSourceReady?: () => void;

  constructor(private route: ActivatedRoute, private videoService: VideoService, private progress: WatchProgressService, private trackPreferences: TrackPreferencesService, private login: LoginService, private viewing: ViewingService, private mal: MalService, private preparation: VideoPreparationService, private trakt: TraktService) {
    this.category = this.route.snapshot.params['category'];
    this.subcategory = this.route.snapshot.params['subcategory'];
    this.video = this.route.snapshot.params['video'];
  }

  ngOnInit(): void {
    this.focusRequest = this.playbackFocus.started$.subscribe(source => {
      if (source === 'music' && this.player && !this.player.paused()) this.player.pause();
    });
    this.seriesRequest = this.progress.series(this.category, this.subcategory).subscribe({
      next: rows => this.seriesProgress = new Map([...rows.map(row => [row.path, row] as const), ...this.seriesProgress]),
      error: () => {}
    });
    this.viewingRequest = this.viewing.get().subscribe({
      next: result => { this.autoplay = result.autoplay; this.autoplayReady = true; },
      error: () => { this.autoplayError = 'No se pudo cargar la reproducción automática.'; }
    });
    this.catalogRequest = this.videoService.getVideosAndThumbnails(this.category, this.subcategory).subscribe({
      next: data => {
        this.filesTree = this.buildTreeNodes(data);
        this.episodes = this.flattenEpisodes(this.filesTree);
        this.episodeCount = this.episodes.length;
        const episode = this.route.snapshot.queryParamMap.get('episode');
        const node = this.episodes.find(item => episode && item.data?.relPath === episode)
          || this.episodes.find(item => item.data?.name === this.video)
          || this.episodes[0];
        if (node) {
          this.seleccionarCapitulo({ node });
        } else {
          this.loadingVideo = false;
          this.playbackError = 'No hay vídeos disponibles.';
        }
      },
      error: () => {
        this.loadingVideo = false;
        this.playbackError = 'No se pudo cargar el catálogo de vídeos.';
      }
    });
  }

  ngOnDestroy(): void {
    this.focusRequest?.unsubscribe();
    this.stopPlaybackReport();
    this.cancelCountdown();
    this.hideSeekPreview();
    clearTimeout(this.gestureTimer);
    this.seriesRequest?.unsubscribe();
    this.malLookup?.unsubscribe();
    this.traktRequest?.unsubscribe();
    this.malWrites.unsubscribe();
    this.viewingRequest?.unsubscribe();
    this.diagnosticRequest?.unsubscribe();
    this.saveProgress();
    this.catalogRequest?.unsubscribe();
    this.metadataRequest?.unsubscribe();
    this.clearSubtitle();
    this.player?.el().removeEventListener('pointerup', this.detectDoubleTap as EventListener);
    this.player?.dispose();
  }

  get titleLabel(): string {
    return displayName(this.subcategory || this.category || '');
  }

  get episodeLabel(): string {
    return this.episodeName(this.video);
  }

  private episodeName(filename: string): string {
    return displayName(filename);
  }

  private flattenEpisodes(nodes: TreeNode[]): TreeNode[] {
    return nodes.flatMap(node => node.children ? this.flattenEpisodes(node.children) : [node]);
  }

  private revealEpisode(nodes: TreeNode[], selected: TreeNode): boolean {
    for (const node of nodes) {
      if (node === selected) return true;
      if (node.children && this.revealEpisode(node.children, selected)) {
        this.openEpisodeGroups.add(node.key);
        return true;
      }
    }
    return false;
  }

  private buildTreeNodes(data: any, parentKey = '', parentSeason?: number): TreeNode[] {
    const compare = (a: string, b: string) => a.localeCompare(b, 'es', { numeric: true });
    const folders: TreeNode[] = Object.entries(data?.folders || {}).sort(([a], [b]) => compare(a, b)).map(([label, contents]) => {
      const key = parentKey + encodeURIComponent(label) + '/';
      const season = label.trim().match(/^(?:temporada|season|s)[ ._-]*(\d{1,2})$/i);
      return {
        key: 'folder:' + key,
        label,
        children: this.buildTreeNodes(contents, key, season ? Number(season[1]) : parentSeason)
      };
    });
    const videos: TreeNode[] = (data?.videos || []).map((video: { name: string; relPath: string }) => ({
      key: 'video:' + video.relPath,
      label: this.episodeName(video.name),
      data: video
    }));
    const seasons = new Map<number, TreeNode>();
    for (const item of videos.sort((a, b) => compare(a.data!.name, b.data!.name))) {
      const number = seasonNumber(item.data!.name);
      if (number === undefined || number === parentSeason) {
        folders.push(item);
        continue;
      }
      if (!seasons.has(number)) seasons.set(number, {
        key: 'season:' + parentKey + number, label: 'Temporada ' + number, children: []
      });
      seasons.get(number)!.children!.push(item);
    }
    return [...folders, ...[...seasons].sort(([a], [b]) => a - b).map(([, season]) => season)];
  }

  playNextEpisode(): void {
    this.cancelCountdown();
    if (this.nextEpisode) this.seleccionarCapitulo({ node: this.nextEpisode });
  }

  setAutoplay(enabled: boolean): void {
    if (!this.autoplayReady) return;
    this.autoplayReady = false;
    this.autoplayError = '';
    this.viewingRequest = this.viewing.autoplay(enabled).subscribe({
      next: () => {
        this.autoplay = enabled;
        this.autoplayReady = true;
        if (!enabled) this.cancelCountdown();
      },
      error: () => {
        this.autoplayReady = true;
        this.autoplayError = 'No se pudo guardar la preferencia.';
      }
    });
  }

  cancelCountdown(): void {
    clearInterval(this.countdownTimer);
    this.countdownTimer = undefined;
    this.countdown = 0;
  }

  dismissNextEpisode(): void {
    this.showNextEpisode = false;
    this.cancelCountdown();
  }

  private episodeEnded(): void {
    this.saveProgress();
    if (this.category.normalize('NFC').toLowerCase() === 'anime') this.checkMalProgress();
    const episode = traktKind(this.category) === 'show' && traktEpisode(this.video, this.videoRelPath);
    if (episode && !this.traktPrompt && !this.traktSaving) {
      this.checkTraktEpisode(episode);
      return;
    }
    if (!this.traktPrompt) this.offerNextEpisode();
  }

  private offerNextEpisode(): void {
    this.showNextEpisode = Boolean(this.nextEpisode);
    if (!this.autoplay || !this.nextEpisode || this.countdownTimer) return;
    this.countdown = 8;
    this.countdownTimer = setInterval(() => {
      if (!this.player?.ended()) return this.cancelCountdown();
      if (--this.countdown === 0) this.playNextEpisode();
    }, 1000);
  }

  private checkTraktEpisode(episode: TraktEpisode): void {
    this.traktRequest?.unsubscribe();
    this.dismissNextEpisode();
    const name = displayName(this.subcategory).replace(/\s+S\d{1,2}$/i, '');
    const selected = this.trakt.matches.get(this.subcategory);
    this.traktRequest = this.trakt.status().pipe(
      switchMap(({ connected }) => !connected ? of(undefined) : selected?.type === 'show' ? of(selected) :
        this.trakt.search('show', traktQuery(name)).pipe(map(results => exactTraktMatch(results, name)))),
      switchMap(title => title ? this.trakt.personal(title, true).pipe(
        map(personal => watchedOnTrakt(personal, episode) ? undefined : { title, episode })) : of(undefined)),
      timeout({ first: 8000 }),
      catchError(() => of(undefined))
    ).subscribe(prompt => {
      if (!this.player?.ended()) return;
      this.traktPrompt = prompt;
      if (!prompt) this.offerNextEpisode();
    });
  }

  dismissTraktPrompt(): void {
    this.traktPrompt = undefined;
    this.traktError = '';
    this.offerNextEpisode();
  }

  markTraktEpisode(): void {
    const prompt = this.traktPrompt;
    if (!prompt || this.traktSaving) return;
    this.traktSaving = true;
    this.traktError = '';
    this.traktRequest = this.trakt.sync('history', prompt.title, prompt.episode)
      .pipe(finalize(() => this.traktSaving = false)).subscribe({
        next: () => {
          this.traktMessage = 'Episodio marcado como visto en Trakt.';
          this.dismissTraktPrompt();
        },
        error: error => this.traktError = error.error?.message || 'No se pudo marcar el episodio en Trakt.'
      });
  }

  private checkMalProgress(): void {
    if (this.malSaving || !this.videoRelPath || this.loadingVideo || this.pendingPlayback) return;
    this.malLookup?.unsubscribe();
    this.malPath = this.videoRelPath;
    this.malEpisode = undefined;
    this.malFeedback = '';
    this.malError = '';
    if (this.mal.autoProgress) {
      this.markMalEpisode(true);
      return;
    }
    this.malLookup = this.mal.playbackEpisode({ category: this.category, title: this.subcategory, path: this.malPath })
      .pipe(catchError(() => of(null))).subscribe(episode => this.malEpisode = episode ?? undefined);
  }

  markMalEpisode(automatic = false): void {
    if (!this.malPath || this.malSaving || (!automatic && !this.malEpisode)) return;
    this.malSaving = true;
    this.malError = '';
    this.malWrites.add(this.mal.markPlaybackEpisode({ category: this.category, title: this.subcategory, path: this.malPath })
      .pipe(finalize(() => this.malSaving = false)).subscribe({
        next: episode => {
          this.malEpisode = undefined;
          if (episode) this.malFeedback = 'Episodio ' + episode.number + ' de ' + episode.title + ' marcado como visto en MyAnimeList.';
          else if (!automatic) this.malFeedback = 'El episodio ya no está pendiente de actualizar en MyAnimeList.';
        },
        error: error => {
          if (!automatic || (error.status !== 409 && error.status !== 503)) {
            this.malError = error.error?.message || 'No se pudo actualizar MyAnimeList.';
          }
        }
      }));
  }

  @HostListener('window:pagehide')
  releasePlayback(): void {
    this.saveProgress();
    this.stopPlaybackReport();
  }

  @HostListener('window:pageshow')
  restorePlaybackReport(): void {
    if (this.player && !this.player.paused() && !this.player.ended()) this.startPlaybackReport();
  }

  private reportPlayback(): void {
    this.lastPlaybackReport = Date.now();
    this.preparation.reportPlayback(this.playbackId, true, ++this.playbackSequence);
  }

  private startPlaybackReport(): void {
    if (this.playbackHeartbeat) return;
    this.reportPlayback();
    this.playbackHeartbeat = setInterval(() => {
      if (Date.now() - this.lastPlaybackReport >= 5000) this.reportPlayback();
    }, 5000);
  }

  private stopPlaybackReport(): void {
    if (!this.playbackHeartbeat) return;
    clearInterval(this.playbackHeartbeat);
    this.playbackHeartbeat = undefined;
    this.preparation.reportPlayback(this.playbackId, false, ++this.playbackSequence);
  }

  saveProgress(): void {
    const player = this.player;
    const duration = player?.duration();
    const current = player?.currentTime();
    if (!player || !duration || !Number.isFinite(duration) || current === undefined ||
        !Number.isFinite(current) || !this.metadata || this.pendingPlayback || this.loadingVideo ||
        this.resumePosition !== undefined) return;

    const position = Math.max(0, Math.min(current, duration));
    const completed = player.ended();
    if ((!position && !this.lastProgress) ||
        (position === this.lastProgress?.position && completed === this.lastProgress.completed)) return;

    const path = this.videoRelPath;
    const update = { position, completed };
    this.lastProgress = update;
    this.lastProgressAt = Date.now();
    const snapshot = { path, duration, ...update };
    const previous = this.seriesProgress.get(path);
    this.seriesProgress.set(path, snapshot);
    void this.progress.save(snapshot, this.lastProgressAt).then(saved => {
      if (saved) return;
      if (this.lastProgress === update) this.lastProgress = undefined;
      if (this.seriesProgress.get(path) !== snapshot) return;
      if (previous) this.seriesProgress.set(path, previous);
      else this.seriesProgress.delete(path);
    });
  }

  @HostListener('document:visibilitychange')
  saveProgressWhenHidden(): void {
    if (document.visibilityState === 'hidden') this.saveProgress();
  }

  seleccionarCapitulo({ node }: { node: TreeNode }): void {
    if (!node.data || node.data.relPath === this.videoRelPath) return;
    this.traktRequest?.unsubscribe();
    this.traktPrompt = undefined;
    this.traktError = this.traktMessage = '';
    this.dismissNextEpisode();
    this.saveProgress();
    this.resumePosition = undefined;
    this.hideSeekPreview();
    this.lastProgress = undefined;
    this.lastProgressAt = Date.now();
    const episodeIndex = this.episodes.findIndex(item => item.data?.relPath === node.data?.relPath);
    this.nextEpisode = episodeIndex >= 0 ? this.episodes[episodeIndex + 1] : undefined;
    this.loadingVideo = true;
    this.video = node.data.name;
    this.videoRelPath = node.data.relPath;
    this.loadPreparedCopy();
    this.selectedNode = node;
    this.revealEpisode(this.filesTree, node);
    this.settingsOpen = false;
    this.playerTime = 0;
    this.markers = this.readMarkers();
    this.markerFeedback = '';
    this.skips = {};
    this.previousSubtitle = undefined;
    this.lastTap = undefined;
    this.gestureFeedback = '';
    this.metadataRequest?.unsubscribe();
    this.player?.pause();
    this.clearSourceListener();
    this.clearSubtitle();
    this.metadata = undefined;
    this.audios = [];
    this.subtitles = [];
    this.hasTextSubtitles = false;
    this.subtitleOptions = [];
    this.currentAudioIndex = undefined;
    this.currentSubtitleIndex = -1;
    this.playbackError = '';

    this.metadataRequest = forkJoin({
      metadata: this.videoService.getVideoMetadata(this.videoRelPath),
      progress: this.progress.get(this.videoRelPath).pipe(timeout(2500), catchError(() => of(null))),
      preferences: this.preferences ? of(this.preferences) : this.trackPreferences.get(this.category, this.subcategory)
        .pipe(timeout(2500), catchError(() => of(undefined)))
    }).subscribe({
      next: ({ metadata, progress, preferences }) => {
        this.preferences = preferences;
        this.metadata = metadata;
        if (this.quality !== 'automatic' && !this.qualities.includes(this.quality)) this.quality = 'automatic';
        this.refreshSkipSegments();
        this.audios = metadata.audios;
        this.subtitles = metadata.subtitles;
        this.hasTextSubtitles = this.subtitles.some(track => !track.image);
        this.subtitleOptions = [
          { index: -1, title: 'Desactivados' },
          ...this.subtitles.map(({ index, title, language }) => ({
            index,
            title: language === 'und' ? title : title + ' (' + language.toUpperCase() + ')'
          }))
        ];
        this.currentAudioIndex = (findPreferredTrack(this.audios, preferences?.audio)
          || this.audios.find(track => track.default) || this.audios[0])?.index;
        const subtitlePreference = preferences?.subtitle;
        const defaultSubtitle = this.subtitles.find(track => track.default) || this.subtitles[0];
        this.currentSubtitleIndex = !subtitlePreference ? defaultSubtitle?.index ?? -1
          : 'off' in subtitlePreference ? -1 : findPreferredTrack(this.subtitles, subtitlePreference)?.index ?? -1;
        const position = progress && !progress.completed && progress.position < metadata.duration
          ? progress.position : 0;
        if (progress && !this.seriesProgress.has(progress.path)) this.seriesProgress.set(progress.path, progress);
        if (position > 0) {
          this.lastProgress = { position, completed: false };
          this.resumePosition = position;
        }
        this.loadSource({ time: position, paused: position > 0 });
      },
      error: () => {
        this.loadingVideo = false;
        this.playbackError = 'No se pudo leer este vídeo. Comprueba que FFmpeg y ffprobe estén disponibles en el servidor.';
      }
    });
  }

  cambiarAudio({ value }: { value: number }): void {
    const track = this.audios.find(item => item.index === value);
    if (!track) return;
    this.rememberTracks('audio', trackPreference(track));
    if (value === this.currentAudioIndex) return;
    this.currentAudioIndex = value;
    this.reloadSource();
  }

  cambiarSubtitulo({ value }: { value: number }): void {
    const track = this.subtitles.find(item => item.index === value);
    if (value !== -1 && !track) return;
    this.rememberTracks('subtitle', track ? trackPreference(track) : { off: true });
    if (value === this.currentSubtitleIndex) return;
    const previous = this.selectedSubtitle();
    if (previous && value === -1) this.previousSubtitle = previous.index;
    this.currentSubtitleIndex = value;
    if (previous?.image || this.selectedSubtitle()?.image) {
      this.reloadSource();
    } else {
      void this.loadSubtitle();
    }
  }

  private rememberTracks<K extends keyof TrackPreferences>(kind: K, preference: NonNullable<TrackPreferences[K]>): void {
    this.preferences = { ...this.preferences, [kind]: preference };
    const update = (this.preferenceUpdates[kind] ?? 0) + 1;
    this.preferenceUpdates[kind] = update;
    this.preferenceStatus = '';
    void this.trackPreferences.save(this.category, this.subcategory, kind, preference).then(saved => {
      if (!saved && this.preferenceUpdates[kind] === update) {
        this.preferenceStatus = 'No se pudo guardar la preferencia para esta serie.';
      }
    });
  }

  updateSubtitleStyle(changes: Partial<SubtitleStyle>): void {
    this.subtitleStyle = { ...this.subtitleStyle, ...changes };
    try {
      localStorage.setItem(subtitleStyleKey, JSON.stringify(this.subtitleStyle));
    } catch {
      // Keep the preferences for this playback when browser storage is unavailable.
    }
  }

  resetSubtitleStyle(): void {
    this.updateSubtitleStyle(defaultSubtitleStyle);
  }

  private selectedSubtitle(): VideoTrack | undefined {
    return this.subtitles.find(track => track.index === this.currentSubtitleIndex);
  }

  private loadPreparedCopy(): void {
    this.preparedCopyId = undefined;
    this.confirmPreparedCopyRemoval = false;
    this.preparedCopyMessage = '';
    const path = this.videoRelPath;
    if (!this.isAdmin || !path) return;
    this.preparation.currentCopy(path).subscribe({
      next: copy => { if (this.videoRelPath === path && copy.available) this.preparedCopyId = copy.id; },
      error: () => {}
    });
  }

  removePreparedCopy(): void {
    const id = this.preparedCopyId;
    const path = this.videoRelPath;
    if (!this.isAdmin || !id || !this.confirmPreparedCopyRemoval || this.preparedCopyBusy ||
        (this.player && !this.player.paused() && !this.player.ended())) {
      if (this.preparedCopyId) this.preparedCopyMessage = 'Espera a que termine la reproducción o pausa el vídeo.';
      return;
    }
    this.preparedCopyBusy = true;
    this.preparedCopyMessage = '';
    this.preparation.removeCopy(id).subscribe({
      next: () => {
        this.preparedCopyBusy = false;
        if (this.videoRelPath !== path) return;
        this.preparedCopyId = undefined;
        this.confirmPreparedCopyRemoval = false;
        this.preparedCopyMessage = 'Copia preparada eliminada. El original se conserva.';
      },
      error: response => {
        this.preparedCopyBusy = false;
        if (this.videoRelPath !== path) return;
        this.preparedCopyMessage = response.error?.message || 'No se pudo eliminar la copia preparada.';
      }
    });
  }

  get isAdmin(): boolean { return this.login.isAdmin(); }

  get diagnosticMode(): string {
    if (!this.diagnostic) return 'Esperando datos del servidor…';
    if (this.diagnostic.mode === 'direct') return 'Reproducción directa';
    if (this.diagnostic.mode === 'remux') return 'Cambio de contenedor sin recodificar el vídeo';
    if (this.diagnostic.mode === 'transcode') return 'Conversión con FFmpeg';
    return this.diagnostic.counters.hit ? 'Segmentos en caché' : 'Segmento compartido';
  }

  toggleDiagnostic(): void {
    this.diagnosticOpen = !this.diagnosticOpen;
    if (this.diagnosticOpen) this.refreshDiagnostic();
  }

  refreshDiagnostic(): void {
    if (!this.diagnosticId || !this.isAdmin) return;
    this.diagnosticRequest?.unsubscribe();
    this.diagnosticError = false;
    this.diagnosticRequest = this.videoService.getPlaybackDiagnostic(this.diagnosticId).subscribe({
      next: data => { this.diagnostic = data; },
      error: () => { this.diagnosticError = true; }
    });
  }

  private reloadSource(): void {
    if (!this.player || !this.metadata) return;
    this.loadSource(this.pendingPlayback || { time: this.player.currentTime() ?? 0, paused: this.player.paused() });
  }

  private loadSource(playback: { time: number; paused: boolean }): void {
    this.hideSeekPreview();
    const subtitle = this.selectedSubtitle();
    const useHls = this.metadata?.duration && (!this.metadata.directPlay || subtitle?.image || this.quality !== 'automatic');
    const query = new URLSearchParams({ path: this.videoRelPath });
    if (this.currentAudioIndex !== undefined) query.set('audio', String(this.currentAudioIndex));
    if (subtitle?.image) query.set('subtitle', String(subtitle.index));
    if (this.quality !== 'automatic') query.set('quality', this.quality);

    if (!this.player) {
      // VHS otherwise starts at a 30-second goal and ramps up to its default 60-second cap.
      const { Vhs } = videojs as typeof videojs & { Vhs?: { GOAL_BUFFER_LENGTH: number } };
      if (Vhs) Vhs.GOAL_BUFFER_LENGTH = 60;
      this.player = videojs('my-video', {
        controls: true,
        preload: 'auto',
        preferFullWindow: true,
        poster: 'assets/images/logo.webp',
        aspectRatio: '16:9',
        language: 'es',
        languages: { es: playerSpanish },
        playbackRates: this.speeds,
        controlBar: playerControls
      });
      this.player.el().append(this.overlay.nativeElement);
      const player = this.player;
      // Video.js restores its inactivity timeout when the pointer leaves the controls.
      player.getChild('controlBar')?.on('mouseleave', (event: Event) => player.reportUserActivity(event));
      this.player.el().addEventListener('pointerup', this.detectDoubleTap as EventListener);
      const progress = this.player.el().querySelector<HTMLElement>('.vjs-progress-control');
      progress?.addEventListener('pointerdown', event => this.updateSeekPreview(event), true);
      progress?.addEventListener('pointermove', event => this.updateSeekPreview(event), true);
      progress?.addEventListener('pointerleave', () => this.hideSeekPreview());
      progress?.addEventListener('pointercancel', () => this.hideSeekPreview());
      this.player.el().addEventListener('pointerup', event => {
        if ((event as PointerEvent).pointerType === 'touch') this.hideSeekPreview();
      }, true);
      this.player.on('error', () => {
        this.stopPlaybackReport();
        this.loadingVideo = false;
        this.playbackError = this.quality === 'automatic' ? 'No se pudo reproducir el vídeo.'
          : 'No se pudo cargar esta calidad. Prueba la opción automática.';
      });
      this.player.on('playing', () => {
        if (this.player && !this.player.paused() && !this.player.ended()) this.playbackFocus.notifyStarted('video');
        if (this.diagnosticId && this.startupMs === undefined) {
          this.startupMs = Math.round(performance.now() - this.diagnosticStarted);
          if (this.diagnosticOpen) this.refreshDiagnostic();
        }
      });
      this.player.on('pause', () => { this.stopPlaybackReport(); this.saveProgress(); });
      this.player.on('ended', () => { this.stopPlaybackReport(); this.episodeEnded(); });
      this.player.on('play', () => {
        this.startPlaybackReport();
        this.resumePosition = undefined;
        this.dismissNextEpisode();
      });
      this.player.on('seeked', () => this.saveProgress());
      this.player.on('timeupdate', () => {
        this.playerTime = this.player?.currentTime() ?? 0;
        if (this.playbackHeartbeat && Date.now() - this.lastPlaybackReport >= 5000) this.reportPlayback();
        if (!this.player?.paused() && Date.now() - this.lastProgressAt >= 10000) this.saveProgress();
      });
      this.player.on('ratechange', () => {
        const rate = this.player?.playbackRate();
        if (rate) this.speed = rate;
        if (rate && this.player?.defaultPlaybackRate() !== rate) this.player?.defaultPlaybackRate(rate);
      });
    }
    const player = this.player;
    this.clearSourceListener();
    this.detachSubtitle();
    this.playbackError = '';
    this.loadingVideo = true;
    this.pendingPlayback = playback;
    this.onSourceReady = () => {
      this.loadingVideo = false;
      this.onSourceReady = undefined;
      this.pendingPlayback = undefined;
      if (playback.time > 0) player.currentTime(playback.time);
      this.playerTime = player.currentTime() ?? 0;
      this.refreshSkipSegments();
      this.attachSubtitle();
      if (!playback.paused) player.play()?.catch(() => {});
    };
    player.one('loadedmetadata', this.onSourceReady);
    this.diagnosticRequest?.unsubscribe();
    this.diagnostic = undefined;
    this.diagnosticError = false;
    this.startupMs = undefined;
    if (this.isAdmin) {
      this.diagnosticId = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte =>
        byte.toString(16).padStart(2, '0')).join('');
      query.set('diagnostic', this.diagnosticId);
      this.diagnosticStarted = performance.now();
    }
    const source = {
      src: this.streamUrl(useHls ? 'playlist' : 'play', query),
      type: useHls ? 'application/x-mpegURL' : 'video/mp4',
      withCredentials: true
    };
    player.src(source);
    void this.loadSubtitle();
  }

  private clearSourceListener(): void {
    if (this.onSourceReady) this.player?.off('loadedmetadata', this.onSourceReady);
    this.onSourceReady = undefined;
    this.pendingPlayback = undefined;
  }

  private detachSubtitle(): void {
    this.removeSubtitle?.();
    this.removeSubtitle = undefined;
  }

  private clearSubtitle(): void {
    this.detachSubtitle();
    this.subtitleRequest?.abort();
    this.subtitleRequest = undefined;
    if (this.subtitleUrl) URL.revokeObjectURL(this.subtitleUrl);
    this.subtitleUrl = undefined;
    this.loadedSubtitleIndex = undefined;
    this.originalSubtitle = undefined;
    this.subtitleOffset = 0;
    this.subtitleStatus = '';
  }

  private async loadSubtitle(): Promise<void> {
    const subtitle = this.selectedSubtitle();
    if (subtitle?.index === this.loadedSubtitleIndex) return;
    this.clearSubtitle();
    if (!subtitle || subtitle.image) return;

    this.loadedSubtitleIndex = subtitle.index;
    try {
      const stored = Number(localStorage.getItem(this.subtitleTimingKey(subtitle.index)));
      if (Number.isInteger(stored) && Math.abs(stored) <= 30000) this.subtitleOffset = stored;
    } catch {}
    this.subtitleStatus = 'Cargando subtítulos…';
    const request = new AbortController();
    this.subtitleRequest = request;
    const query = new URLSearchParams({ path: this.videoRelPath, trackIndex: String(subtitle.index) });

    try {
      const url = this.streamUrl('subtitle', query);
      // Show the start of the track without waiting for the entire video to be read.
      const preview = await fetch(url + '&preview=1', { signal: request.signal, credentials: 'include' })
        .then(response => response.ok ? response.text() : '')
        .catch(() => '');
      if (request.signal.aborted) return;
      if (preview.includes(' --> ')) this.setSubtitleText(preview);

      const response = await fetch(url, { signal: request.signal, credentials: 'include' });
      if (!response.ok) {
        const failure = await response.json().catch(() => undefined);
        throw new Error(failure?.error === 'La pista no contiene subtítulos de texto'
          ? failure.error
          : 'No se pudo cargar la pista de subtítulos.');
      }
      const text = await response.text();
      if (request.signal.aborted) return;
      if (text !== preview) this.setSubtitleText(text);
    } catch (error) {
      if (request.signal.aborted) return;
      this.subtitleStatus = error instanceof Error && error.message !== 'Failed to fetch'
        ? error.message
        : 'No se pudo cargar la pista de subtítulos.';
      this.loadedSubtitleIndex = undefined;
    } finally {
      if (this.subtitleRequest === request) this.subtitleRequest = undefined;
    }
  }

  private setSubtitleText(text: string): void {
    this.originalSubtitle = text;
    this.detachSubtitle();
    if (this.subtitleUrl) URL.revokeObjectURL(this.subtitleUrl);
    this.subtitleUrl = URL.createObjectURL(new Blob([shiftWebVtt(text, this.subtitleOffset)], { type: 'text/vtt' }));
    this.attachSubtitle();
  }

  private attachSubtitle(): void {
    const subtitle = this.selectedSubtitle();
    const player = this.player;
    if (!player || !subtitle || !this.subtitleUrl || this.pendingPlayback || this.removeSubtitle) return;

    const track = player.addRemoteTextTrack({
      kind: 'subtitles',
      label: subtitle.title,
      language: subtitle.language,
      srclang: subtitle.language,
      src: this.subtitleUrl
    }, true) as unknown as HTMLTrackElement;
    const remove = () => player.removeRemoteTextTrack(track as unknown as ReturnType<typeof player.addRemoteTextTrack>);
    this.removeSubtitle = remove;
    track.addEventListener('load', () => {
      if (this.removeSubtitle === remove) this.subtitleStatus = '';
    }, { once: true });
    track.addEventListener('error', () => {
      if (this.removeSubtitle === remove) this.subtitleStatus = 'El navegador no pudo leer la pista de subtítulos.';
    }, { once: true });
    track.track.mode = 'showing';
  }


  private streamUrl(endpoint: string, query: URLSearchParams): string {
    return environments.baseURL + '/api/stream/' + endpoint + '?' + query;
  }
}
