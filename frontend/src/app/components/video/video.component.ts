import { displayName, seasonNumber } from 'src/app/interfaces/display-name';
import { shiftWebVtt } from 'src/app/interfaces/subtitle-timing';
import { LoginService } from 'src/app/services/login.service';
import { ChangeDetectionStrategy, Component, HostListener, OnDestroy, OnInit } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { catchError, finalize, forkJoin, of, Subscription, timeout } from 'rxjs';
import videojs from 'video.js';
import { VideoMetadata, VideoTrack } from 'src/app/interfaces/video.interface';
import { findPreferredTrack, trackPreference, TrackPreferences } from 'src/app/interfaces/track-preferences';
import { TrackPreferencesService } from 'src/app/services/track-preferences.service';
import { PlaybackDiagnostic, VideoService } from 'src/app/services/video.service';
import { WatchProgressService } from 'src/app/services/watch-progress.service';
import { ViewingService } from 'src/app/services/viewing.service';
import { AnimePlaybackEpisode, MalService } from 'src/app/services/mal.service';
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
  subsCapsButton: false
};

@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
  selector: 'app-video',
  templateUrl: './video.component.html',
  styleUrls: ['./video.component.css']
})
export class VideoComponent implements OnInit, OnDestroy {
  category = '';
  subcategory = '';
  video = '';
  videoRelPath = '';
  filesTree: TreeNode[] = [];
  episodeCount = 0;
  nextEpisode?: TreeNode;
  episodeQuery = '';
  get matchingEpisodes(): TreeNode[] {
    const query = this.episodeQuery.trim().toLocaleLowerCase('es');
    return this.episodes.filter(node => (node.data?.name || node.label || '').toLocaleLowerCase('es').includes(query));
  }

  autoplay = false;
  autoplayReady = false;
  autoplayError = '';
  countdown = 0;
  malEpisode?: AnimePlaybackEpisode;
  malFeedback = '';
  malError = '';
  malSaving = false;
  private malPath = '';
  private malLookup?: Subscription;
  private readonly malWrites = new Subscription();
  private countdownTimer?: ReturnType<typeof setInterval>;
  private viewingRequest?: Subscription;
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

  get chapters() { return this.metadata?.chapters || []; }
  get canAdjustSubtitle(): boolean {
    const track = this.selectedSubtitle();
    return !!track && !track.image;
  }

  seekChapter(value: string): void {
    const chapter = value ? this.chapters[Number(value)] : undefined;
    if (chapter && !this.loadingVideo && !this.pendingPlayback) this.player?.currentTime(chapter.start);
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

  constructor(private route: ActivatedRoute, private videoService: VideoService, private progress: WatchProgressService, private trackPreferences: TrackPreferencesService, private login: LoginService, private viewing: ViewingService, private mal: MalService) {
    this.category = this.route.snapshot.params['category'];
    this.subcategory = this.route.snapshot.params['subcategory'];
    this.video = this.route.snapshot.params['video'];
  }

  ngOnInit(): void {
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
    this.cancelCountdown();
    this.malLookup?.unsubscribe();
    this.malWrites.unsubscribe();
    this.viewingRequest?.unsubscribe();
    this.diagnosticRequest?.unsubscribe();
    this.saveProgress();
    this.catalogRequest?.unsubscribe();
    this.metadataRequest?.unsubscribe();
    this.clearSubtitle();
    this.player?.dispose();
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

  private buildTreeNodes(data: any, parentKey = ''): TreeNode[] {
    const compare = (a: string, b: string) => a.localeCompare(b, 'es', { numeric: true });
    const folders: TreeNode[] = Object.entries(data?.folders || {}).sort(([a], [b]) => compare(a, b)).map(([label, contents]) => {
      const key = parentKey + encodeURIComponent(label) + '/';
      return {
        key: 'folder:' + key,
        label,
        children: this.buildTreeNodes(contents, key)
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
      if (number === undefined) {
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

  private episodeEnded(): void {
    this.saveProgress();
    if (this.category.normalize('NFC').toLowerCase() === 'anime') this.checkMalProgress();
    if (!this.autoplay || !this.nextEpisode || this.countdownTimer) return;
    this.countdown = 8;
    this.countdownTimer = setInterval(() => {
      if (!this.player?.ended()) return this.cancelCountdown();
      if (--this.countdown === 0) this.playNextEpisode();
    }, 1000);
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
  saveProgress(): void {
    const player = this.player;
    const duration = player?.duration();
    const current = player?.currentTime();
    if (!player || !duration || !Number.isFinite(duration) || current === undefined ||
        !Number.isFinite(current) || !this.metadata || this.pendingPlayback || this.loadingVideo) return;

    const position = Math.max(0, Math.min(current, duration));
    const completed = player.ended();
    if ((!position && !this.lastProgress) ||
        (position === this.lastProgress?.position && completed === this.lastProgress.completed)) return;

    const path = this.videoRelPath;
    const update = { position, completed };
    this.lastProgress = update;
    this.lastProgressAt = Date.now();
    void this.progress.save({ path, duration, ...update }, this.lastProgressAt).then(saved => {
      if (!saved && this.lastProgress === update) this.lastProgress = undefined;
    });
  }

  @HostListener('document:visibilitychange')
  saveProgressWhenHidden(): void {
    if (document.visibilityState === 'hidden') this.saveProgress();
  }

  seleccionarCapitulo({ node }: { node: TreeNode }): void {
    if (!node.data || node.data.relPath === this.videoRelPath) return;
    this.cancelCountdown();
    this.saveProgress();
    this.lastProgress = undefined;
    this.lastProgressAt = Date.now();
    const episodeIndex = this.episodes.findIndex(item => item.data?.relPath === node.data?.relPath);
    this.nextEpisode = episodeIndex >= 0 ? this.episodes[episodeIndex + 1] : undefined;
    this.loadingVideo = true;
    this.video = node.data.name;
    this.videoRelPath = node.data.relPath;
    this.selectedNode = node;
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
        if (position > 0) this.lastProgress = { position, completed: false };
        this.loadSource({ time: position, paused: false });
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
    const subtitle = this.selectedSubtitle();
    const useHls = this.metadata?.duration && (!this.metadata.directPlay || subtitle?.image);
    const query = new URLSearchParams({ path: this.videoRelPath });
    if (this.currentAudioIndex !== undefined) query.set('audio', String(this.currentAudioIndex));
    if (subtitle?.image) query.set('subtitle', String(subtitle.index));

    if (!this.player) {
      this.player = videojs('my-video', {
        controls: true,
        preload: 'auto',
        poster: 'assets/images/logo.webp',
        aspectRatio: '16:9',
        language: 'es',
        languages: { es: playerSpanish },
        playbackRates: [0.75, 1, 1.25, 1.5, 2],
        controlBar: playerControls
      });
      this.player.on('error', () => { this.loadingVideo = false; });
      this.player.on('playing', () => {
        if (this.diagnosticId && this.startupMs === undefined) {
          this.startupMs = Math.round(performance.now() - this.diagnosticStarted);
          if (this.diagnosticOpen) this.refreshDiagnostic();
        }
      });
      this.player.on('pause', () => this.saveProgress());
      this.player.on('ended', () => this.episodeEnded());
      this.player.on('play', () => this.cancelCountdown());
      this.player.on('seeked', () => this.saveProgress());
      this.player.on('timeupdate', () => {
        if (!this.player?.paused() && Date.now() - this.lastProgressAt >= 10000) this.saveProgress();
      });
      this.player.on('ratechange', () => {
        const rate = this.player?.playbackRate();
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
