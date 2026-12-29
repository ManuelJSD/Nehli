import { PlaybackTitleService } from '../../services/playback-title.service';
import { displayName } from 'src/app/interfaces/display-name';
import { SubtitlePlayback, SubtitleStyle, initialSubtitleIndex, subtitleToRestore } from './subtitle-playback';
import { LoginService } from 'src/app/services/login.service';
import { ChangeDetectionStrategy, Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild, inject } from '@angular/core';
import { PlaybackFocusService } from 'src/app/services/playback-focus.service';
import { ActivatedRoute } from '@angular/router';
import { catchError, EMPTY, exhaustMap, finalize, firstValueFrom, map, Observable, of, Subscription, switchMap, timeout, timer } from 'rxjs';
import { WatchPartyService, type RoomPlayback } from 'src/app/services/watch-party.service';
import { VideoMetadata, VideoQuality, VideoTrack } from 'src/app/interfaces/video.interface';
import { SkipKind, VideoMarkers, skipSegments } from 'src/app/interfaces/video-markers';
import { findPreferredTrack, trackPreference } from 'src/app/interfaces/track-preferences';
import { TrackPreferencesService } from 'src/app/services/track-preferences.service';
import { VideoService } from 'src/app/services/video.service';
import { PlaybackProgress } from './playback-progress';
import { PlaybackActivity } from './playback-activity';
import { PlaybackMarkers } from './playback-markers';
import { WatchProgressService } from 'src/app/services/watch-progress.service';
import { ViewingService } from 'src/app/services/viewing.service';
import { VideoPreparationService } from 'src/app/services/video-preparation.service';
import { MalService } from 'src/app/services/mal.service';
import { traktEpisode, traktKind, TraktEpisode, TraktService } from 'src/app/services/trakt.service';
import { streamUrl, videoSource } from './video-source';
import { SeekPreviewImage } from './seek-preview-image';
import { AutoplayCountdown } from './autoplay-countdown';
import { VideoPlaybackDiagnostic } from './video-playback-diagnostic';
import { PlaybackTrackPreferences } from './playback-track-preferences';
import { PlayerPreparedCopy } from './player-prepared-copy';
import { SourceTransition, type PlaybackSnapshot } from './source-transition';
import { EpisodePlaybackLoad } from './episode-playback-load';
import { findUnwatchedTraktEpisode, findUnwatchedTraktItem, type TraktEpisodePrompt } from './trakt-episode-prompt';
import { AnimePlaybackProgress } from './anime-playback-progress';
import { SeekGestures } from './seek-gestures';
import { playerShortcut } from './player-shortcuts';
import { VideoJsLifecycle, type VideoJsPlayer } from './video-js-lifecycle';
import { EpisodeCard } from './episode-card';
import { buildEpisodeTree, flattenEpisodes, revealEpisode, TreeNode } from './episode-tree';
import { completionRating, type CompletionRatingPrompt } from './completion-rating';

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
  readonly preparedCopy: PlayerPreparedCopy;
  readonly episodeCard: EpisodeCard;
  filesTree: TreeNode[] = [];
  episodeCount = 0;
  nextEpisode?: TreeNode;
  episodeQuery = '';
  episodesExpanded = !window.matchMedia('(max-width: 920px)').matches;
  openEpisodeGroups = new Set<string>();
  private readonly playbackProgress: PlaybackProgress;
  get seriesProgress() { return this.playbackProgress.episodes; }
  private readonly watchChanges = new Set<string>();
  watchError = '';
  get currentEpisodeWatched(): boolean { return this.seriesProgress.get(this.videoRelPath)?.completed === true; }
  get updatingWatch(): boolean { return this.watchChanges.has(this.videoRelPath); }
  private seriesRequest?: Subscription;
  private readonly playbackActivity: PlaybackActivity;
  get matchingEpisodes(): TreeNode[] {
    const query = this.episodeQuery.trim().toLocaleLowerCase('es');
    return this.episodes.filter(node => (node.data?.name || node.label || '').toLocaleLowerCase('es').includes(query));
  }

  autoplay = false;
  autoplayReady = false;
  autoplayError = '';
  private readonly autoplayCountdown = new AutoplayCountdown();
  get countdown(): number { return this.autoplayCountdown.remaining; }
  showNextEpisode = false;
  readonly animeProgress: AnimePlaybackProgress;
  private traktRequest?: Subscription;
  traktPrompt?: TraktEpisodePrompt;
  traktSaving = false;
  traktError = '';
  traktMessage = '';
  traktWatchMessage = '';
  traktWatchError = '';
  ratingPrompt?: CompletionRatingPrompt;
  ratingSelection = 0;
  ratingSync = false;
  ratingSaving = false;
  ratingError = '';
  ratingMessage = '';
  readonly ratingOptions = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  private ratingGeneration = 0;
  private readonly traktWatchPending = new Set<string>();
  private readonly traktWatchRequests = new Subscription();
  get traktWatchedSyncing(): boolean { return this.traktWatchPending.has(this.videoRelPath); }
  private viewingRequest?: Subscription;
  private readonly playbackTitle = inject(PlaybackTitleService);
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
  private readonly playbackTrackPreferences: PlaybackTrackPreferences;
  get preferenceStatus(): string { return this.playbackTrackPreferences.status; }
  hasTextSubtitles = false;

  private episodes: TreeNode[] = [];
  private readonly videoJs = new VideoJsLifecycle();
  private get player(): VideoJsPlayer | undefined { return this.videoJs.player; }
  private readonly subtitlePlayback = new SubtitlePlayback({
    selected: () => this.selectedSubtitle(),
    episodePath: () => this.videoRelPath,
    player: () => this.sourceTransition.pending ? undefined : this.player,
    url: query => streamUrl('subtitle', query)
  });

  get subtitleStatus(): string { return this.subtitlePlayback.subtitleStatus; }
  get subtitleOffset(): number { return this.subtitlePlayback.subtitleOffset; }
  get subtitleTextShadow(): string { return this.subtitlePlayback.textShadow; }
  get subtitleStyle(): SubtitleStyle { return this.subtitlePlayback.subtitleStyle; }

  adjustSubtitle(offset: number): void { this.subtitlePlayback.adjustSubtitle(offset); }
  updateSubtitleStyle(changes: Partial<SubtitleStyle>): void { this.subtitlePlayback.updateSubtitleStyle(changes); }
  resetSubtitleStyle(): void { this.subtitlePlayback.resetSubtitleStyle(); }
  private metadata?: VideoMetadata;
  private catalogRequest?: Subscription;
  private readonly episodePlaybackLoad: EpisodePlaybackLoad;
  readonly playbackDiagnostic = new VideoPlaybackDiagnostic(id => this.videoService.getPlaybackDiagnostic(id));
  settingsOpen = false;
  readonly speeds = [0.75, 1, 1.25, 1.5, 2];
  quality: 'automatic' | VideoQuality = 'automatic';
  speed = 1;
  playerTime = 0;
  resumePosition?: number;
  preview?: { x: number; time: number; chapter?: string };
  private readonly seekPreviewImage = new SeekPreviewImage((path, time) => this.videoService.getSeekPreview(path, time));
  get previewUrl(): string | undefined { return this.seekPreviewImage.url; }
  private readonly seekGestures = new SeekGestures();
  get gestureFeedback(): string { return this.seekGestures.feedback; }
  private previousSubtitle?: number;
  readonly markerKinds = [
    { id: 'intro', label: 'Intro' }, { id: 'credits', label: 'Créditos' }
  ] as const;
  private readonly playbackMarkers = new PlaybackMarkers();
  get markers(): VideoMarkers { return this.playbackMarkers.markers; }
  get markerFeedback(): string { return this.playbackMarkers.feedback; }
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
    this.seekPreviewImage.show(this.videoRelPath, time, duration);
  }

  private hideSeekPreview(): void {
    this.preview = undefined;
    this.seekPreviewImage.clear();
  }

  @HostListener('document:keydown', ['$event'])
  handleShortcut(event: KeyboardEvent): void {
    if (!this.player) return;
    const shortcut = playerShortcut(event, this.player.el(), this.settingsOpen, this.subtitles.length > 0 && !this.loadingVideo);
    if (shortcut === undefined) return;
    if (shortcut === 'close-settings') {
      this.closeSettings();
      return;
    }

    event.preventDefault();
    if (shortcut === 'toggle-subtitle') this.toggleSubtitle();
    else this.seekBy(shortcut);
  }

  private toggleSubtitle(): void {
    if (this.currentSubtitleIndex >= 0) {
      this.previousSubtitle = this.currentSubtitleIndex;
      this.cambiarSubtitulo({ value: -1 });
    } else {
      const track = subtitleToRestore(this.subtitles, this.previousSubtitle);
      if (track) this.cambiarSubtitulo({ value: track.index });
    }
  }

  private seekTo(seconds: number): boolean {
    if (!this.player || this.loadingVideo || this.sourceTransition.pending) return false;
    const duration = this.player.duration();
    if (!duration || !Number.isFinite(duration)) return false;
    this.player.currentTime(Math.min(duration, Math.max(0, seconds)));
    return true;
  }

  private seekBy(seconds: number): void {
    if (!this.seekTo((this.player?.currentTime() ?? 0) + seconds)) return;
    this.seekGestures.showFeedback(seconds);
  }

  private readonly detectDoubleTap = (event: PointerEvent): void => {
    const target = event.target as HTMLElement;
    if (event.pointerType !== 'touch' || !event.isPrimary || this.settingsOpen || !target.classList.contains('vjs-tech')) return;
    const rect = target.getBoundingClientRect();
    const jump = this.seekGestures.tap(event.clientX < rect.left + rect.width / 2 ? -1 : 1);
    if (jump !== undefined) {
      event.preventDefault();
      this.seekBy(jump);
    }
  };

  skip(kind: SkipKind): void {
    const segment = this.skips[kind];
    if (segment) this.seekTo(segment.end);
  }

  setMarker(kind: SkipKind, point: 'start' | 'end', final = false): void {
    if (this.loadingVideo || !this.metadata) return;
    const duration = this.metadata.duration || this.player?.duration() || 0;
    const time = final ? duration : this.player?.currentTime() ?? 0;
    if (!Number.isFinite(time) || time < 0 || time > duration) return;
    if (this.playbackMarkers.set(kind, point, time)) this.refreshSkipSegments();
  }

  clearMarker(kind: SkipKind): void {
    this.playbackMarkers.clear(kind);
    this.refreshSkipSegments();
  }

  private refreshSkipSegments(): void {
    const duration = this.metadata?.duration || this.player?.duration() || 0;
    this.skips = skipSegments(this.chapters, this.markers, duration);
    const opening = this.metadata?.opening;
    if (!this.skips.intro && opening) {
      this.skips.intro = skipSegments([{ ...opening, title: 'Opening' }], {}, duration).intro;
    }
    const ending = this.metadata?.ending;
    if (!this.skips.credits && ending) {
      this.skips.credits = skipSegments([{ ...ending, title: 'Ending' }], {}, duration).credits;
    }
  }

  timestamp(seconds?: number): string {
    if (seconds === undefined) return '—';
    const whole = Math.floor(seconds);
    const hours = Math.floor(whole / 3600);
    const minutes = Math.floor(whole / 60) % 60;
    return (hours ? hours + ':' + String(minutes).padStart(2, '0') : String(minutes)) +
      ':' + String(whole % 60).padStart(2, '0');
  }

  private readonly sourceTransition = new SourceTransition();

  constructor(private route: ActivatedRoute, private videoService: VideoService, private progress: WatchProgressService, trackPreferences: TrackPreferencesService, private login: LoginService, private viewing: ViewingService, private mal: MalService, private preparation: VideoPreparationService, private trakt: TraktService) {
    this.playbackProgress = new PlaybackProgress(this.progress);
    this.playbackActivity = new PlaybackActivity(preparation);
    this.preparedCopy = new PlayerPreparedCopy(preparation);
    this.category = this.route.snapshot.params['category'];
    this.subcategory = this.route.snapshot.params['subcategory'];
    this.episodeCard = new EpisodeCard(videoService, trakt, mal, this.category, this.subcategory);
    this.animeProgress = new AnimePlaybackProgress(mal, this.category, this.subcategory);
    this.playbackTrackPreferences = new PlaybackTrackPreferences(trackPreferences, this.category, this.subcategory);
    this.episodePlaybackLoad = new EpisodePlaybackLoad(this.videoService, this.progress, this.playbackTrackPreferences);
    this.video = this.route.snapshot.params['video'];
  }

  ngOnInit(): void {
    this.focusRequest = this.playbackFocus.started$.subscribe(source => {
      if (source === 'music' && this.player && !this.player.paused()) this.player.pause();
    });
    this.seriesRequest = this.progress.series(this.category, this.subcategory).subscribe({
      next: rows => this.playbackProgress.mergeSeries(rows),
      error: () => {}
    });
    this.viewingRequest = this.viewing.get().subscribe({
      next: result => { this.autoplay = result.autoplay; this.autoplayReady = true; },
      error: () => { this.autoplayError = 'No se pudo cargar la reproducción automática.'; }
    });
    this.catalogRequest = this.videoService.getVideosAndThumbnails(this.category, this.subcategory).subscribe({
      next: data => {
        this.filesTree = buildEpisodeTree(data);
        this.episodes = flattenEpisodes(this.filesTree);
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
    this.ratingGeneration++;
    this.playbackTitle.clear('video');
    this.leaveRoom();
    this.focusRequest?.unsubscribe();
    this.playbackActivity.stop();
    this.cancelCountdown();
    this.hideSeekPreview();
    this.seekGestures.reset();
    this.seriesRequest?.unsubscribe();
    this.traktRequest?.unsubscribe();
    this.traktWatchRequests.unsubscribe();
    this.animeProgress.dispose();
    this.episodeCard.close();
    this.viewingRequest?.unsubscribe();
    this.playbackDiagnostic.dispose();
    this.preparedCopy.dispose();
    this.saveProgress();
    this.sourceTransition.cancel();
    this.catalogRequest?.unsubscribe();
    this.episodePlaybackLoad.cancel();
    this.subtitlePlayback.clearSubtitle();
    this.videoJs.dispose();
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

  private cancelCountdown(): void {
    this.autoplayCountdown.cancel();
  }

  dismissNextEpisode(): void {
    this.showNextEpisode = false;
    this.cancelCountdown();
  }

  private episodeEnded(): void {
    this.saveProgress(true);
    if (this.roomId) return;
    const upcoming = this.nextEpisode?.data?.relPath;
    if (upcoming) {
      this.preparation.prepareNext(this.category, this.subcategory, this.videoRelPath, upcoming).subscribe({ error: () => {} });
    }
    if (this.category.normalize('NFC').toLowerCase() === 'anime') this.checkMalProgress();
    const path = this.videoRelPath;
    const generation = ++this.ratingGeneration;
    const index = this.episodes.findIndex(item => item.data?.relPath === path);
    void completionRating(this.videoService, this.mal, this.trakt, this.category, this.subcategory,
      path, this.video, index >= 0 && index === this.episodes.length - 1).then(prompt => {
      if (generation !== this.ratingGeneration || path !== this.videoRelPath || !this.player?.ended()) return;
      if (prompt) {
        this.dismissNextEpisode();
        this.ratingPrompt = prompt;
        this.ratingSelection = 0;
        this.ratingSync = !!(prompt.anime || prompt.trakt);
        this.ratingError = '';
      } else this.continueAfterEpisode();
    });
  }

  private continueAfterEpisode(): void {
    const episode = traktKind(this.category) === 'show' && traktEpisode(this.video, this.videoRelPath);
    if (episode && !this.traktPrompt && !this.traktSaving) {
      this.checkTraktEpisode(episode);
      return;
    }
    if (!this.traktPrompt) this.offerNextEpisode();
  }

  dismissRating(): void {
    if (this.ratingSaving) return;
    this.ratingPrompt = undefined;
    this.ratingError = '';
    if (this.player?.ended()) this.continueAfterEpisode();
  }

  async saveCompletionRating(): Promise<void> {
    const prompt = this.ratingPrompt;
    const score = this.ratingSelection;
    if (!prompt || this.ratingSaving || !this.ratingOptions.includes(score)) return;
    const category = this.category, title = this.subcategory, generation = this.ratingGeneration;
    this.ratingSaving = true;
    this.ratingError = '';
    let saved = false;
    try {
      await firstValueFrom(this.videoService.saveRating(category, title, score));
      saved = true;
      if (this.ratingSync && prompt.anime) {
        await firstValueFrom(this.mal.save(prompt.anime.id, {
          status: 'completed', episodes: prompt.anime.totalEpisodes || prompt.anime.number, score
        }));
      } else if (this.ratingSync && prompt.trakt) {
        await firstValueFrom(this.trakt.sync('ratings', prompt.trakt, { rating: score }));
      }
      if (generation === this.ratingGeneration) this.ratingMessage = 'Puntuación guardada.';
    } catch {
      if (generation === this.ratingGeneration) this.ratingError = saved
        ? 'Guardada en Nehli. No se pudo sincronizar; puedes reintentar o cerrar.'
        : 'No se pudo guardar la puntuación.';
    } finally {
      if (generation === this.ratingGeneration) {
        this.ratingSaving = false;
        if (!this.ratingError) this.dismissRating();
      }
    }
  }

  private offerNextEpisode(): void {
    this.showNextEpisode = Boolean(this.nextEpisode);
    if (this.autoplay && this.nextEpisode) {
      this.autoplayCountdown.start(() => this.player?.ended() === true, () => this.playNextEpisode());
    }
  }

  private checkTraktEpisode(episode: TraktEpisode): void {
    this.traktRequest?.unsubscribe();
    this.dismissNextEpisode();
    this.traktRequest = findUnwatchedTraktEpisode(this.trakt, this.subcategory, episode).subscribe(prompt => {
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
    if (!this.loadingVideo && !this.sourceTransition.pending) this.animeProgress.check();
  }

  @HostListener('window:pagehide')
  releasePlayback(): void {
    this.saveProgress();
    this.playbackActivity.stop();
  }

  @HostListener('window:pageshow')
  restorePlaybackReport(): void {
    if (this.player && !this.player.paused() && !this.player.ended()) this.playbackActivity.start();
  }

  async toggleCurrentEpisodeWatched(): Promise<void> {
    const path = this.videoRelPath;
    const category = this.category;
    const title = this.subcategory;
    const name = this.video;
    if (!path || this.loadingVideo || this.updatingWatch) return;
    const completed = !this.currentEpisodeWatched;
    const duration = this.seriesProgress.get(path)?.duration || this.metadata?.duration || 1;
    this.watchChanges.add(path);
    this.watchError = '';
    this.traktWatchMessage = this.traktWatchError = '';
    this.animeProgress.clearSyncFeedback();
    try {
      await firstValueFrom(this.progress.mark(this.category, this.subcategory, path, completed));
      this.seriesProgress.set(path, { path, completed, position: 0, duration });
      if (path === this.videoRelPath) this.playbackProgress.startEpisode();
      if (completed) {
        if (category.normalize('NFC').toLowerCase() === 'anime') this.animeProgress.syncWatched(path);
        this.syncTraktWatched(path, category, title, name);
      }
    } catch {
      if (path === this.videoRelPath) this.watchError = 'No se pudo actualizar el estado del episodio.';
    } finally {
      this.watchChanges.delete(path);
    }
  }

  retryTraktWatched(): void {
    this.syncTraktWatched(this.videoRelPath, this.category, this.subcategory, this.video);
  }

  private syncTraktWatched(path: string, category: string, title: string, name: string): void {
    const kind = traktKind(category);
    if (!kind || !path || this.traktWatchPending.has(path)) return;
    const episode = kind === 'show' ? traktEpisode(name, path) : undefined;
    if (kind === 'show' && !episode) return;
    this.traktWatchPending.add(path);
    if (path === this.videoRelPath) this.traktWatchError = '';
    this.traktWatchRequests.add(findUnwatchedTraktItem(this.trakt, title, episode, false).pipe(
      switchMap(item => {
        if (!item) return of(undefined);
        return this.trakt.sync('history', item.title, item.episode ?? {}).pipe(map(() => item));
      }),
      timeout({ first: 10000 }),
      finalize(() => this.traktWatchPending.delete(path))
    ).subscribe({
      next: item => {
        if (!item || path !== this.videoRelPath || !this.currentEpisodeWatched) return;
        this.traktWatchMessage = 'También marcado como visto en Trakt.';
        if (item.episode) this.dismissTraktPromptFor(item.episode);
      },
      error: error => {
        if (path === this.videoRelPath && this.currentEpisodeWatched) {
          this.traktWatchError = error.error?.message || 'No se pudo marcar como visto en Trakt.';
        }
      }
    }));
  }

  private dismissTraktPromptFor(episode: TraktEpisode): void {
    const prompt = this.traktPrompt;
    if (!prompt || prompt.episode.season !== episode.season || prompt.episode.episode !== episode.episode) return;
    this.traktPrompt = undefined;
    this.traktError = '';
    this.offerNextEpisode();
  }

  saveProgress(completed = false): void {
    const player = this.player;
    if (!player || !this.metadata || this.sourceTransition.pending || this.loadingVideo ||
        this.resumePosition !== undefined || this.updatingWatch || (player.ended() && !completed)) return;
    this.playbackProgress.save(this.videoRelPath, player.currentTime(), player.duration(), completed);
  }

  @HostListener('document:visibilitychange')
  saveProgressWhenHidden(): void {
    if (document.visibilityState === 'hidden') this.saveProgress();
  }

  seleccionarCapitulo({ node }: { node: TreeNode }): void {
    if (!node.data || node.data.relPath === this.videoRelPath) return;
    if (this.videoRelPath && this.roomId) this.leaveRoom();
    this.ratingGeneration++;
    this.ratingPrompt = undefined;
    this.ratingSaving = false;
    this.ratingError = this.ratingMessage = '';
    this.traktRequest?.unsubscribe();
    this.traktPrompt = undefined;
    this.traktError = this.traktMessage = '';
    this.traktWatchMessage = this.traktWatchError = '';
    this.watchError = '';
    this.externalSubtitleMessage = '';
    this.dismissNextEpisode();
    this.saveProgress();
    this.resumePosition = undefined;
    this.hideSeekPreview();
    this.playbackProgress.startEpisode();
    const episodeIndex = this.episodes.findIndex(item => item.data?.relPath === node.data?.relPath);
    this.nextEpisode = episodeIndex >= 0 ? this.episodes[episodeIndex + 1] : undefined;
    this.loadingVideo = true;
    this.video = node.data.name;
    this.videoRelPath = node.data.relPath;
    this.animeProgress.select(this.videoRelPath);
    this.episodeCard.close();
    this.preparedCopy.load(this.isAdmin ? this.videoRelPath : undefined);
    this.playbackTitle.clear('video');
    this.selectedNode = node;
    revealEpisode(this.filesTree, node, this.openEpisodeGroups);
    this.settingsOpen = false;
    this.playerTime = 0;
    this.playbackMarkers.load(this.login.accountId, this.videoRelPath);
    this.skips = {};
    this.previousSubtitle = undefined;
    this.seekGestures.reset();
    this.episodePlaybackLoad.cancel();
    this.player?.pause();
    this.sourceTransition.cancel();
    this.subtitlePlayback.clearSubtitle();
    this.metadata = undefined;
    this.audios = [];
    this.subtitles = [];
    this.hasTextSubtitles = false;
    this.subtitleOptions = [];
    this.currentAudioIndex = undefined;
    this.currentSubtitleIndex = -1;
    this.playbackError = '';

    this.episodePlaybackLoad.start(this.videoRelPath, {
      next: ({ metadata, progress, preferences }) => {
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
        this.currentSubtitleIndex = initialSubtitleIndex(this.subtitles, preferences?.subtitle);
        const position = this.playbackProgress.restore(progress, metadata.duration);
        if (position > 0) this.resumePosition = position;
        const invite = this.route.snapshot.queryParamMap.get('room');
        this.loadSource({ time: position, paused: position > 0 || (!!invite && !this.inviteUsed) });
        if (invite && !this.inviteUsed) this.joinRoom(invite);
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
    this.playbackTrackPreferences.remember('audio', trackPreference(track));
    if (value === this.currentAudioIndex) return;
    this.currentAudioIndex = value;
    this.reloadSource();
  }

  cambiarSubtitulo({ value }: { value: number }): void {
    const track = this.subtitles.find(item => item.index === value);
    if (value !== -1 && !track) return;
    this.playbackTrackPreferences.remember('subtitle', track ? trackPreference(track) : { off: true });
    if (value === this.currentSubtitleIndex) return;
    const previous = this.selectedSubtitle();
    if (previous && value === -1) this.previousSubtitle = previous.index;
    this.currentSubtitleIndex = value;
    if (previous?.image || this.selectedSubtitle()?.image) {
      this.reloadSource();
    } else {
      void this.subtitlePlayback.loadSubtitle();
    }
  }

  private selectedSubtitle(): VideoTrack | undefined {
    return this.subtitles.find(track => track.index === this.currentSubtitleIndex);
  }

  removePreparedCopy(): void {
    if (!this.isAdmin) return;
    const playing = Boolean(this.player && !this.player.paused() && !this.player.ended());
    this.preparedCopy.remove(playing);
  }

  private get usesPreparedCopy(): boolean {
    return Boolean(this.metadata?.prepared && this.quality === 'automatic' && !this.selectedSubtitle()?.image);
  }

  get preparedCopyStatus(): string {
    const { status } = this.preparedCopy;
    if (status === 'checking') return 'Comprobando si el vídeo tiene copia preparada…';
    if (status === 'error') return 'No se pudo comprobar si el vídeo tiene copia preparada.';
    if (status === 'unavailable') return 'Este vídeo no tiene copia preparada.';
    if (status !== 'available') return '';
    if (!this.metadata) {
      return this.loadingVideo
        ? 'Este vídeo tiene copia preparada. Preparando la reproducción…'
        : 'Este vídeo tiene copia preparada.';
    }
    if (!this.usesPreparedCopy) {
      return this.loadingVideo
        ? 'Este vídeo tiene copia preparada, pero se está cargando el vídeo original.'
        : 'Este vídeo tiene copia preparada, pero se está reproduciendo el original.';
    }
    return this.loadingVideo
      ? 'Este vídeo tiene copia preparada. Cargando la copia preparada…'
      : 'Este vídeo tiene copia preparada y se está usando en la reproducción.';
  }

  private readonly watchParty = inject(WatchPartyService);
  private roomRequest?: Subscription;
  private roomCreate?: Subscription;
  private inviteUsed = false;
  roomId?: string;
  roomLink = '';
  roomMessage = '';
  roomHost = false;
  roomBusy = false;
  roomNeedsGesture = false;

  createRoom(): void {
    const state = this.roomPlayback();
    if (!state || this.roomBusy || this.roomId) return;
    const episode = this.videoRelPath;
    this.roomBusy = true;
    this.roomMessage = '';
    this.roomCreate = this.watchParty.create(episode, state).pipe(finalize(() => this.roomBusy = false)).subscribe({
      next: ({ id }) => {
        if (episode !== this.videoRelPath) {
          this.watchParty.end(id).subscribe({ error: () => {} });
          return;
        }
        this.roomId = id;
        this.roomHost = true;
        const link = new URL(window.location.href);
        link.searchParams.set('episode', episode);
        link.searchParams.set('room', id);
        this.roomLink = link.toString();
        this.pollRoom();
      },
      error: () => { this.roomMessage = 'No se pudo crear la sala.'; }
    });
  }

  async copyRoomLink(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.roomLink);
      this.roomMessage = 'Enlace copiado.';
    } catch {
      this.roomMessage = 'Copia el enlace del campo de invitación.';
    }
  }

  leaveRoom(): void {
    this.roomCreate?.unsubscribe();
    this.roomRequest?.unsubscribe();
    if (this.roomId && this.roomHost) this.watchParty.end(this.roomId).subscribe({ error: () => {} });
    this.roomId = undefined;
    this.roomHost = this.roomNeedsGesture = false;
    this.roomLink = this.roomMessage = '';
  }

  enableRoomPlayback(): void {
    this.roomNeedsGesture = false;
    void this.player?.play()?.catch(() => this.roomNeedsGesture = true);
  }

  private joinRoom(id: string): void {
    this.inviteUsed = true;
    this.roomId = id;
    this.roomHost = false;
    this.pollRoom();
  }

  private roomPlayback(): RoomPlayback | undefined {
    const player = this.player;
    if (!player || this.loadingVideo || this.sourceTransition.pending) return;
    return { position: player.currentTime() ?? 0, paused: player.paused() || player.ended(), rate: player.playbackRate() || 1 };
  }

  private pollRoom(): void {
    const id = this.roomId;
    const path = this.videoRelPath;
    if (!id) return;
    this.roomRequest?.unsubscribe();
    this.roomRequest = timer(0, 1800).pipe(exhaustMap(() => {
      const current = this.roomPlayback();
      const request: Observable<RoomPlayback | void> = this.roomHost
        ? this.watchParty.update(id, path, current ?? { position: this.playerTime, paused: true, rate: 1 })
        : this.watchParty.read(id, path);
      return request.pipe(catchError(error => {
        if ([403, 404, 409].includes(error.status)) {
          this.leaveRoom();
          this.roomMessage = 'La sala se cerró o este episodio no está disponible en ella.';
        } else this.roomMessage = 'Conexión con la sala interrumpida. Reintentando…';
        return EMPTY;
      }));
    })).subscribe(state => {
      if (this.roomMessage.startsWith('Conexión con la sala')) this.roomMessage = '';
      if (state) this.followRoom(state);
    });
  }

  private followRoom(state: RoomPlayback): void {
    const player = this.player;
    const current = this.roomPlayback();
    if (!player || !current) return;
    this.resumePosition = undefined;
    if (Math.abs(current.position - state.position) > (state.paused ? .35 : 1.5)) this.seekTo(state.position);
    if (current.rate !== state.rate) player.playbackRate(state.rate);
    if (state.paused && !current.paused) player.pause();
    else if (!state.paused && current.paused && !this.roomNeedsGesture) {
      void player.play()?.catch(() => this.roomNeedsGesture = true);
    }
  }

  externalSubtitleBusy = false;
  externalSubtitleMessage = '';

  async uploadExternalSubtitle(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    const path = this.videoRelPath;
    input.value = '';
    if (!file || !path || this.externalSubtitleBusy || !this.isAdmin) return;
    if (file.size > 1024 * 1024) {
      this.externalSubtitleMessage = 'El archivo supera 1 MiB.';
      return;
    }
    this.externalSubtitleBusy = true;
    this.externalSubtitleMessage = '';
    try {
      const track = await firstValueFrom(this.videoService.saveExternalSubtitle(path, await file.text()));
      if (path !== this.videoRelPath) return;
      this.subtitles = [...this.subtitles.filter(item => item.index !== track.index), track];
      this.subtitleOptions = [...this.subtitleOptions.filter(item => item.index !== track.index), { index: track.index, title: track.title }];
      this.hasTextSubtitles = true;
      this.subtitlePlayback.clearSubtitle();
      this.cambiarSubtitulo({ value: track.index });
      void this.subtitlePlayback.loadSubtitle();
      this.externalSubtitleMessage = 'Subtítulos externos guardados.';
    } catch (error) {
      if (path === this.videoRelPath) this.externalSubtitleMessage = 'No se pudo guardar el archivo. Comprueba que sea un WebVTT válido y que la biblioteca permita escritura.';
    } finally { this.externalSubtitleBusy = false; }
  }

  get isAdmin(): boolean { return this.login.isAdmin(); }

  private reloadSource(): void {
    if (!this.player || !this.metadata) return;
    this.loadSource(this.sourceTransition.pending || { time: this.player.currentTime() ?? 0, paused: this.player.paused() });
  }

  private bindPlaybackEvents(player: VideoJsPlayer): void {
    player.on('error', () => {
      this.playbackTitle.clear('video');
      this.playbackActivity.stop();
      this.loadingVideo = false;
      this.playbackError = this.quality === 'automatic' ? 'No se pudo reproducir el vídeo.'
        : 'No se pudo cargar esta calidad. Prueba la opción automática.';
    });
    player.on('playing', () => {
      if (this.player === player && !player.paused() && !player.ended()) {
        this.playbackTitle.show('video', this.episodeLabel || this.titleLabel);
        this.playbackFocus.notifyStarted('video');
      }
      this.playbackDiagnostic.recordStart();
    });
    player.on('pause', () => {
      this.playbackTitle.clear('video');
      if (!this.sourceTransition.pending) this.playbackDiagnostic.pausePlayback();
      this.playbackActivity.stop();
      this.saveProgress();
    });
    player.on('ended', () => { this.playbackTitle.clear('video'); this.playbackActivity.stop(); this.episodeEnded(); });
    player.on('play', () => {
      this.playbackDiagnostic.requestPlayback();
      this.playbackActivity.start();
      this.resumePosition = undefined;
      this.dismissNextEpisode();
    });
    player.on('seeked', () => this.saveProgress());
    player.on('timeupdate', () => {
      this.playerTime = this.player?.currentTime() ?? 0;
      this.playbackActivity.refresh();
      if (!this.player?.paused() && this.playbackProgress.shouldSavePeriodically()) this.saveProgress();
    });
    player.on('ratechange', () => {
      const rate = this.player?.playbackRate();
      if (rate) this.speed = rate;
      if (rate && this.player?.defaultPlaybackRate() !== rate) this.player?.defaultPlaybackRate(rate);
    });
  }

  private loadSource(playback: PlaybackSnapshot): void {
    this.hideSeekPreview();
    const player = this.videoJs.ensure('my-video', this.overlay.nativeElement, this.speeds, {
      tap: this.detectDoubleTap,
      preview: event => this.updateSeekPreview(event),
      hidePreview: () => this.hideSeekPreview()
    }, player => this.bindPlaybackEvents(player));
    this.sourceTransition.cancel();
    this.subtitlePlayback.detachSubtitle();
    this.playbackError = '';
    this.loadingVideo = true;
    this.sourceTransition.wait(player, playback, () => {
      this.loadingVideo = false;
      if (playback.time > 0) player.currentTime(playback.time);
      this.playerTime = player.currentTime() ?? 0;
      this.refreshSkipSegments();
      this.subtitlePlayback.attachSubtitle();
      if (!playback.paused) player.play()?.catch(() => {});
    });
    const diagnostic = this.playbackDiagnostic.begin(this.isAdmin, playback.paused);
    player.src(videoSource({
      path: this.videoRelPath,
      metadata: this.metadata,
      audio: this.currentAudioIndex,
      subtitle: this.selectedSubtitle(),
      quality: this.quality,
      diagnostic
    }));
    void this.subtitlePlayback.loadSubtitle();
  }
}
