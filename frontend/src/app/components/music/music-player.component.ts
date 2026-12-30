import { PlaybackTitleService } from '../../services/playback-title.service';
import { ChangeDetectionStrategy, AfterViewInit, Component, ElementRef, HostListener, Injector, NgZone, OnDestroy, ViewChild, afterNextRender, inject, viewChild } from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { EMPTY, Subscription, catchError, exhaustMap, timer } from 'rxjs';
import { MusicImportJob, MusicLyrics, MusicService } from '../../services/music.service';
import { LoginService } from '../../services/login.service';
import { PlaybackFocusService } from '../../services/playback-focus.service';
import { isYoutubeTrack, MusicPlayerService, MusicQueue, MusicQueueTrack, YoutubeQueueTrack } from '../../services/music-player.service';
import { MusicTrack } from '../../services/music.service';
import { PlaybackFailureGuard } from './playback-failure-guard';
import { MusicMediaSession } from './music-media-session';
import { activeLyricIndex, normalizeLyricsLines } from './music-lyrics';
import { formatQueueDuration, formatSleepCountdown } from './music-player-utils';
import { trackRef } from './music-refs';
import { loadYoutubePlayer, YoutubePlayer } from './youtube-player';
import { youtubeNeedsAudioFallback } from './youtube-origin';
import { youtubeImportHint } from './youtube-jobs';

@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
  selector: 'app-music-player',
  templateUrl: './music-player.component.html',
  styleUrls: ['./music-player.component.css']
})
export class MusicPlayerComponent implements AfterViewInit, OnDestroy {
  @ViewChild('audio', { static: true }) private audio!: ElementRef<HTMLAudioElement>;
  private readonly injector = inject(Injector);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly zone = inject(NgZone);
  private readonly playbackTitle = inject(PlaybackTitleService);
  private readonly playbackFocus = inject(PlaybackFocusService);
  private readonly iframe = viewChild<ElementRef<HTMLIFrameElement>>('youtubeFrame');
  private youtubePlayer?: YoutubePlayer;
  private youtubeTimer?: ReturnType<typeof setInterval>;
  private youtubeSession = 0;
  youtubeIframeKey = 0;
  private youtubePlayRequested = false;
  private youtubeStartedPlaybackId?: number;
  private finishedPlaybackId?: number;
  private resumePosition?: number;
  private readonly failures = new PlaybackFailureGuard();
  private readonly mediaSession = new MusicMediaSession(typeof navigator !== 'undefined' ? navigator.mediaSession : undefined);
  private readonly youtubeFallback = typeof window !== 'undefined' && youtubeNeedsAudioFallback(window.location.hostname);
  private stallTimer?: ReturnType<typeof setTimeout>;
  private hiddenPlayRetry?: ReturnType<typeof setTimeout>;
  private failedPlayback = false;
  skipNotice = '';
  youtubeEmbed?: SafeResourceUrl;
  youtubeReady = false;
  selected: MusicQueue | null = null;
  error = '';
  showQueue = false;
  showNowPlaying = false;
  showLyrics = false;
  playing = false;
  elapsed = 0;
  duration = 0;
  seekable = false;
  volume = 1;
  muted = false;
  artworkFailed = false;
  lyrics?: MusicLyrics;
  lyricsLoading = false;
  lyricsError = '';
  readonly sleepOptions = [15, 30, 45, 60];
  sleepRemaining?: number;
  sleepAtTrackEnd = false;
  private lyricsKey = '';
  private readonly lyricsCache = new Map<string, MusicLyrics>();
  private lyricsRequest?: Subscription;
  private sleepEndsAt?: number;
  private sleepTimer?: ReturnType<typeof setInterval>;
  private converting = false;
  private localPlayRequested = false;
  private recordedPlayback?: number;
  private request?: Subscription;
  private restoreRequest?: Subscription;
  private focusRequest?: Subscription;
  private importFoldersRequest?: Subscription;
  private importSubmitRequest?: Subscription;
  private importPoll?: Subscription;
  private importNoticeTimer?: ReturnType<typeof setTimeout>;
  private importFoldersLoaded = false;
  importFolders: string[] = [];
  importFolder = 'Importaciones';
  importNewFolder = '';
  showImportForm = false;
  importSubmitting = false;
  importingId = '';
  importProgress = '';
  importNotice = '';
  importError = '';

  constructor(public player: MusicPlayerService, public music: MusicService, public login: LoginService) {}

  get canImport(): boolean { return this.login.isAdmin(); }

  ngAfterViewInit(): void {
    this.mediaSession.bind({
      play: () => {
        if (this.youtubeTrack && !this.youtubeFallback) {
          this.youtubePlayRequested = true;
          if (this.youtubeReady) this.youtubePlayer?.playVideo();
          return;
        }
        if (this.audioTrack && this.audio.nativeElement.paused) { this.localPlayRequested = true; this.playAudio(); }
      },
      pause: () => {
        if (this.youtubeTrack && !this.youtubeFallback) {
          this.youtubePlayRequested = false;
          if (this.youtubeReady) this.youtubePlayer?.pauseVideo();
          return;
        }
        if (this.audioTrack) { this.localPlayRequested = false; this.audio.nativeElement.pause(); }
      },
      next: () => { if (this.track) this.player.skip(1); },
      previous: () => { if (this.track) this.player.skip(-1); },
      seek: time => { if (this.track && Number.isFinite(time)) this.seekCurrent(time); }
    });
    const savedVolume = this.player.readVolume();
    this.volume = savedVolume.volume;
    this.muted = savedVolume.muted;
    this.applyAudioVolume();
    this.focusRequest = this.playbackFocus.started$.subscribe(source => {
      if (source !== 'video') return;
      if (this.youtubeTrack && !this.youtubeFallback) {
        this.youtubePlayRequested = false;
        if (this.youtubeReady) this.youtubePlayer?.pauseVideo();
      } else if (this.audioTrack && !this.audio.nativeElement.paused) {
        this.localPlayRequested = false;
        this.audio.nativeElement.pause();
      }
    });
    this.request = this.player.current$.subscribe(selected => {
      const previousId = this.selected?.playbackId;
      const previousYoutubeEmbed = !!this.embedYoutubeTrack;
      if (selected?.playbackId !== previousId && this.youtubeTrack && !this.youtubeFallback) this.syncYoutubeVolume();
      this.selected = selected;
      if (selected?.playbackId === previousId) return;
      this.playbackTitle.clear('music');
      this.clearStall();
      this.clearHiddenPlayRetry();
      this.failedPlayback = false;
      this.error = '';
      this.artworkFailed = false;
      this.clearImportNotice();
      this.showImportForm = false;
      this.importNewFolder = '';
      this.mediaKey = '';
      this.mediaPlaying = undefined;
      this.lyrics = undefined;
      this.lyricsError = '';
      this.lyricsLoading = false;
      this.lyricsKey = '';
      this.youtubeStartedPlaybackId = undefined;
      this.finishedPlaybackId = undefined;
      if (!selected) {
        this.showQueue = false;
        this.showNowPlaying = false;
        this.showLyrics = false;
        this.mediaSession.clear();
        this.clearYoutube();
        this.resetAudio();
        return;
      }
      const track = selected.tracks[selected.index];
      this.resumePosition = selected.resumeAt;
      if (selected.resumeAt === undefined) this.watchStall(selected.playbackId);
      if (this.showLyrics) this.loadLyrics();
      const embeddedYoutube = isYoutubeTrack(track) && !this.youtubeFallback;
      if (embeddedYoutube) {
        this.resetAudio();
        if (previousYoutubeEmbed && this.youtubeReady && this.youtubeEmbed &&
            typeof this.youtubePlayer?.loadVideoById === 'function') {
          this.reuseYoutube(track, selected.resumeAt);
        } else {
          this.loadYoutube(track, selected.resumeAt);
        }
      } else {
        this.clearYoutube();
        this.converting = !isYoutubeTrack(track) && !this.audio.nativeElement.canPlayType(track.mime);
        this.load(track, selected.resumeAt === undefined);
      }
      this.updateMediaSession(selected.resumeAt === undefined);
    });
    if (this.player.savedPlayback()) {
      // The catalog request checks permission and renews the media cookie for local tracks.
      this.restoreRequest = this.music.catalog().subscribe({
        next: () => {
          const saved = this.player.savedPlayback();
          if (saved) this.player.restore(saved);
        },
        error: () => {}
      });
    }
  }

  playlistName = '';
  playlistStatus = '';
  savingPlaylist = false;

  get queueCanBeSaved(): boolean {
    return !!this.selected && this.selected.tracks.length > 0;
  }

  saveQueue(): void {
    const name = this.playlistName.trim();
    if (!this.selected || !this.queueCanBeSaved || !name || this.savingPlaylist) return;
    this.savingPlaylist = true;
    this.playlistStatus = '';
    this.music.savePlaylist('new', name, this.selected.tracks.map(track => trackRef(track))).subscribe({
      next: () => {
        this.playlistName = '';
        this.playlistStatus = 'Lista guardada.';
        this.savingPlaylist = false;
        this.music.notifyPlaylistsChanged();
      },
      error: () => { this.playlistStatus = 'No se pudo guardar la lista.'; this.savingPlaylist = false; }
    });
  }

  queueDuration(queue: MusicQueue | null = this.selected): string {
    if (!queue) return '';
    const seconds = queue.tracks.reduce((total, track) => total + (track.duration || 0), 0);
    return formatQueueDuration(seconds);
  }

  openQueue(): void {
    this.showQueue = !this.showQueue;
    if (this.showQueue) this.showNowPlaying = false;
  }

  openNowPlaying(): void {
    this.showNowPlaying = !this.showNowPlaying;
    if (this.showNowPlaying) this.showQueue = false;
  }

  toggleLyrics(): void {
    this.showLyrics = !this.showLyrics;
    if (this.showLyrics) this.loadLyrics();
  }

  openLyrics(): void {
    this.showNowPlaying = true;
    this.showQueue = false;
    this.showLyrics = true;
    this.loadLyrics();
  }

  loadLyrics(): void {
    const track = this.track;
    if (!track) return;
    const key = (isYoutubeTrack(track) ? 'youtube:' : 'local:') + track.id;
    const cached = this.lyricsCache.get(key);
    if (cached) {
      this.lyricsKey = key;
      this.lyrics = cached;
      this.lyricsError = '';
      this.lyricsLoading = false;
      return;
    }
    if (this.lyricsLoading && this.lyricsKey === key) return;
    this.lyricsKey = key;
    this.lyrics = undefined;
    this.lyricsError = '';
    this.lyricsLoading = true;
    this.lyricsRequest?.unsubscribe();
    const meta = isYoutubeTrack(track) ? { title: track.title, artist: track.artist } : {};
    this.lyricsRequest = this.music.lyrics(track.id, meta).subscribe({
      next: lyrics => {
        if (this.lyricsKey !== key) return;
        const normalized: MusicLyrics = {
          source: lyrics?.source === 'lrclib' ? 'lrclib' : 'local',
          synced: !!lyrics?.synced,
          lines: normalizeLyricsLines(lyrics?.lines)
        };
        this.lyrics = normalized;
        this.lyricsCache.set(key, normalized);
        this.lyricsLoading = false;
      },
      error: () => {
        if (this.lyricsKey !== key) return;
        this.lyricsLoading = false;
        this.lyricsError = 'No hay letra disponible para esta pista.';
      }
    });
  }

  lyricIndex(): number {
    return activeLyricIndex(this.lyrics?.lines || [], this.elapsed);
  }

  get sleepLabel(): string {
    if (this.sleepRemaining !== undefined) return formatSleepCountdown(this.sleepRemaining);
    return this.sleepAtTrackEnd ? 'Fin de pista' : '';
  }

  setSleepTimer(option: number | 'track'): void {
    this.clearSleepTimer();
    if (option === 'track') {
      this.sleepAtTrackEnd = true;
      return;
    }
    if (!Number.isFinite(option) || option <= 0) return;
    this.sleepEndsAt = Date.now() + option * 60_000;
    this.sleepRemaining = this.sleepEndsAt - Date.now();
    this.sleepTimer = setInterval(() => {
      if (this.sleepEndsAt === undefined) return;
      this.sleepRemaining = Math.max(0, this.sleepEndsAt - Date.now());
      if (this.sleepRemaining <= 0) {
        this.clearSleepTimer();
        this.pauseForSleep();
      }
    }, 1000);
  }

  clearSleepTimer(): void {
    clearInterval(this.sleepTimer);
    this.sleepTimer = undefined;
    this.sleepEndsAt = undefined;
    this.sleepRemaining = undefined;
    this.sleepAtTrackEnd = false;
  }

  private pauseForSleep(): void {
    if (this.youtubeTrack && !this.youtubeFallback) {
      this.youtubePlayRequested = false;
      this.youtubePlayer?.pauseVideo?.();
      this.playing = false;
    } else {
      this.localPlayRequested = false;
      this.audio.nativeElement.pause();
    }
    this.updateMediaSession(false);
  }

  get track() {
    return this.selected?.tracks[this.selected.index];
  }

  get youtubeTrack(): YoutubeQueueTrack | undefined {
    return isYoutubeTrack(this.track) ? this.track : undefined;
  }

  get localTrack(): MusicTrack | undefined {
    return isYoutubeTrack(this.track) ? undefined : this.track;
  }

  get audioTrack(): MusicQueueTrack | undefined {
    return this.youtubeTrack && this.youtubeFallback ? this.youtubeTrack : this.localTrack;
  }

  get embedYoutubeTrack(): YoutubeQueueTrack | undefined {
    return this.youtubeFallback ? undefined : this.youtubeTrack;
  }

  isFromYoutube = isYoutubeTrack;

  get volumePercent(): number {
    return this.muted ? 0 : Math.round(this.volume * 100);
  }

  togglePlayback(): void {
    if (this.youtubeTrack && !this.youtubeFallback) {
      if (!this.youtubeReady) return;
      this.youtubePlayRequested = !this.playing;
      if (this.playing) this.youtubePlayer?.pauseVideo();
      else this.youtubePlayer?.playVideo();
      return;
    }
    const audio = this.audio.nativeElement;
    this.localPlayRequested = audio.paused;
    if (this.localPlayRequested) this.playAudio();
    else audio.pause();
  }

  onAudioTimeUpdate(): void {
    this.syncAudio();
    if (document.visibilityState !== 'hidden' || !this.audioTrack || !this.selected || !this.localPlayRequested) return;
    const audio = this.audio.nativeElement;
    const total = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : this.track?.duration || 0;
    if (audio.ended || (total > 0 && audio.currentTime >= total - 0.65)) {
      this.onLocalEnded();
    }
  }

  syncAudio(flush = false): void {
    if (!this.audioTrack || !this.selected) return;
    const audio = this.audio.nativeElement;
    this.elapsed = this.resumePosition ?? (audio.currentTime || 0);
    this.duration = Number.isFinite(audio.duration) ? audio.duration : this.track?.duration || 0;
    this.seekable = Number.isFinite(audio.duration) && audio.seekable.length > 0;
    this.playing = !audio.paused && !audio.ended;
    if (this.audioTrack) this.mediaSession.updatePosition(this.duration, this.elapsed);
    if (!audio.ended && (!document.hidden || !this.localPlayRequested)) this.updateMediaSession(this.playing);
    if (!this.playing) this.playbackTitle.clear('music');
    if (this.resumePosition === undefined && audio.readyState >= 1) {
      this.player.checkpoint(this.selected.playbackId, this.elapsed, flush);
      const track = this.audioTrack;
      const threshold = this.duration > 0 ? Math.min(30, Math.max(5, this.duration / 2)) : 30;
      if (this.playing && track && this.elapsed >= threshold &&
          this.recordedPlayback !== this.selected.playbackId) {
        this.recordedPlayback = this.selected.playbackId;
        const request = isYoutubeTrack(track)
          ? this.music.recordYoutubeListen(track.id, track.artist)
          : this.music.recordListen(track.id);
        request.subscribe({ error: () => {} });
      }
    }
  }

  onAudioPlaying(): void {
    const track = this.audioTrack;
    if (!track) return;
    this.clearStall();
    this.clearHiddenPlayRetry();
    this.finishedPlaybackId = undefined;
    this.failures.reset();
    this.skipNotice = '';
    this.error = '';
    this.syncAudio();
    this.updateMediaSession(true);
    if (this.playing) {
      this.playbackTitle.show('music', track.title);
      this.playbackFocus.notifyStarted('music');
    }
  }

  onAudioMetadata(): void {
    const audio = this.audio.nativeElement;
    if (this.audioTrack && this.resumePosition !== undefined) {
      audio.currentTime = Number.isFinite(audio.duration) && this.resumePosition >= audio.duration ? 0 : this.resumePosition;
      this.resumePosition = undefined;
    }
    this.syncAudio();
  }

  @HostListener('window:pagehide')
  savePosition(): void {
    if (this.youtubeTrack && !this.youtubeFallback) {
      this.syncYoutubeVolume();
      this.syncYoutube(true);
    }
    else this.syncAudio(true);
  }

  @HostListener('document:visibilitychange')
  savePositionWhenHidden(): void {
    if (document.visibilityState === 'hidden') {
      this.clearStall();
      this.savePosition();
      return;
    }
    this.clearHiddenPlayRetry();
    if (this.embedYoutubeTrack) {
      this.resumeYoutubeWhenVisible();
      return;
    }
    if (!this.audioTrack || !this.localPlayRequested || !this.selected) return;
    const audio = this.audio.nativeElement;
    const total = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : this.track?.duration || 0;
    if (audio.ended || (total > 0 && audio.currentTime >= total - 0.75)) this.onLocalEnded();
    else if (audio.paused) this.playAudio();
    else if (audio.readyState < 3) this.watchStall(this.selected.playbackId);
  }

  seek(value: string): void {
    if (this.seekable) this.audio.nativeElement.currentTime = Number(value);
  }

  private seekCurrent(time: number): void {
    if (!Number.isFinite(time)) return;
    const target = Math.max(0, time);
    if (this.youtubeTrack && !this.youtubeFallback) {
      if (this.youtubeReady) {
        this.youtubePlayer?.seekTo?.(target, true);
        this.elapsed = target;
      }
      return;
    }
    if (this.seekable) {
      this.audio.nativeElement.currentTime = target;
      this.elapsed = target;
    }
  }

  @HostListener('document:keydown', ['$event'])
  onKeydown(event: KeyboardEvent): void {
    if (!this.selected || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    if (document.querySelector('dialog[open]')) return;
    const target = event.target as HTMLElement | null;
    const tag = target?.tagName?.toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
    const interactive = tag === 'button' || tag === 'a';
    const key = event.key;
    if (key === ' ' || key === 'k' || key === 'K') {
      if (interactive) return;
      event.preventDefault();
      this.togglePlayback();
    } else if (key === 'ArrowRight' || key === 'ArrowLeft') {
      if (interactive) return;
      const delta = key === 'ArrowRight' ? 5 : -5;
      const current = this.youtubeTrack && !this.youtubeFallback
        ? (this.youtubePlayer?.getCurrentTime?.() ?? this.elapsed)
        : (this.audio.nativeElement.currentTime || 0);
      const limit = this.duration || this.track?.duration || 0;
      let next = Math.max(0, current + delta);
      if (limit > 0) next = Math.min(limit, next);
      event.preventDefault();
      this.seekCurrent(next);
    } else if (key === 'n' || key === 'N') {
      if (!interactive) this.player.skip(1);
    } else if (key === 'p' || key === 'P') {
      if (!interactive) this.player.skip(-1);
    } else if (key === 'm' || key === 'M') {
      if (!interactive) this.toggleMute();
    } else if (key === 's' || key === 'S') {
      if (!interactive) this.player.toggleShuffle();
    } else if (key === 'r' || key === 'R') {
      if (!interactive) this.player.cycleRepeat();
    }
  }

  changeVolume(value: string): void {
    const audio = this.audio.nativeElement;
    audio.volume = Number(value);
    audio.muted = false;
    this.onAudioVolume();
  }

  toggleMute(): void {
    if (this.youtubeTrack && !this.youtubeFallback) {
      if (!this.youtubeReady) return;
      const nextMuted = !this.muted;
      if (nextMuted) this.youtubePlayer?.mute?.();
      else this.youtubePlayer?.unMute?.();
      this.updateVolume(this.volume, nextMuted);
      return;
    }
    const audio = this.audio.nativeElement;
    audio.muted = !audio.muted;
  }

  onAudioVolume(): void {
    if (this.youtubeTrack && !this.youtubeFallback) return;
    const audio = this.audio.nativeElement;
    this.updateVolume(audio.volume, audio.muted);
  }

  private updateVolume(volume: number, muted: boolean): void {
    if (!Number.isFinite(volume) || volume < 0 || volume > 1 || typeof muted !== 'boolean' ||
        (this.volume === volume && this.muted === muted)) return;
    this.volume = volume;
    this.muted = muted;
    this.player.saveVolume(volume, muted);
  }

  private applyAudioVolume(): void {
    const audio = this.audio.nativeElement;
    audio.volume = this.volume;
    audio.muted = this.muted;
  }

  formatTime(value: number): string {
    const seconds = Math.max(0, Math.floor(value));
    return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  }

  onMediaError(): void {
    const track = this.audioTrack;
    const queue = this.selected;
    if (!track || !queue || !this.audio.nativeElement.error) return;
    if (isYoutubeTrack(track)) {
      this.failTrack(queue.playbackId, 'YouTube', track.title);
      return;
    }
    if (!this.converting) {
      this.converting = true;
      this.resumePosition = this.elapsed || this.resumePosition;
      this.watchStall(queue.playbackId);
      this.load(track, this.localPlayRequested);
      return;
    }
    this.failTrack(queue.playbackId, 'Biblioteca', track.title);
  }

  onAudioWaiting(): void {
    if (this.audioTrack && this.selected && this.localPlayRequested) this.watchStall(this.selected.playbackId);
  }

  onAudioPause(): void {
    if (!this.audioTrack) return;
    if (!this.localPlayRequested) this.clearStall();
    this.syncAudio(true);
    if (!this.audio.nativeElement.ended && (!document.hidden || !this.localPlayRequested)) this.updateMediaSession(false);
  }

  private mediaKey = '';
  private mediaPlaying?: boolean;

  private updateMediaSession(playing: boolean): void {
    const track = this.track;
    if (!track) {
      if (this.mediaKey || this.mediaPlaying !== undefined) {
        this.mediaKey = '';
        this.mediaPlaying = undefined;
        this.mediaSession.clear();
      }
      return;
    }
    const youtube = isYoutubeTrack(track);
    const artwork = youtube ? 'https://i.ytimg.com/vi/' + track.id + '/mqdefault.jpg' :
      track.artworkId ? this.music.artwork(track.artworkId, track.artworkVersion) : undefined;
    const key = (youtube ? 'youtube:' : 'local:') + track.id + '|' + track.title + '|' + track.artist + '|' + (artwork || '');
    if (key === this.mediaKey && playing === this.mediaPlaying) return;
    this.mediaKey = key;
    this.mediaPlaying = playing;
    this.mediaSession.update({ title: track.title, artist: track.artist, artwork }, playing);
  }

  retryPlayback(): void {
    this.failures.reset();
    this.skipNotice = '';
    this.error = '';
    this.player.retryCurrent();
  }

  dismissPlaybackNotice(): void {
    this.skipNotice = '';
    this.error = '';
  }

  toggleImportForm(track: YoutubeQueueTrack): void {
    if (!this.canImport || this.importSubmitting || this.importingId) return;
    this.clearImportNotice();
    this.showImportForm = !this.showImportForm;
    if (this.showImportForm) this.loadImportFolders();
  }

  openImportForm(track: YoutubeQueueTrack): void {
    if (!this.canImport || this.importSubmitting || this.importingId) return;
    this.clearImportNotice();
    this.showNowPlaying = true;
    this.showQueue = false;
    this.showImportForm = true;
    this.loadImportFolders();
  }

  private loadImportFolders(): void {
    if (this.importFoldersLoaded || this.importFoldersRequest) return;
    this.importFoldersRequest = this.music.importFolders().subscribe({
      next: result => {
        this.importFolders = (result.folders || []).filter(folder => folder !== 'Importaciones');
        this.importFoldersLoaded = true;
        this.importFoldersRequest = undefined;
      },
      error: () => { this.importFoldersRequest = undefined; }
    });
  }

  importYoutubeTrack(track: YoutubeQueueTrack): void {
    if (!this.canImport || this.importSubmitting || this.importingId) return;
    this.clearImportNotice();
    this.importSubmitting = true;
    const newFolder = this.importNewFolder.trim();
    this.importSubmitRequest = this.music.importYoutubeTrack(track.id, this.importFolder, newFolder).subscribe({
      next: job => {
        this.importSubmitting = false;
        this.showImportForm = false;
        this.importNewFolder = '';
        this.importingId = track.id;
        this.importProgress = 'En cola';
        this.watchImportJob(job.id, track);
      },
      error: error => {
        this.importSubmitting = false;
        this.showImportNotice(this.describeImportError(error), true);
      }
    });
  }

  private watchImportJob(jobId: string, track: YoutubeQueueTrack): void {
    this.importPoll?.unsubscribe();
    this.importPoll = timer(0, 3000).pipe(
      exhaustMap(() => this.music.importJobs().pipe(catchError(() => EMPTY)))
    ).subscribe(jobs => this.updateImportJob(jobs, jobId, track));
  }

  private updateImportJob(jobs: MusicImportJob[], jobId: string, track: YoutubeQueueTrack): void {
    const job = jobs.find(item => item.id === jobId);
    if (!job) {
      this.finishImport();
      this.showImportNotice('La importación ya no está en la cola.', true);
      return;
    }
    if (job.state === 'queued') {
      this.importProgress = 'En cola';
      return;
    }
    if (job.state === 'running') {
      const percent = job.progress?.percent;
      this.importProgress = percent == null ? 'Importando…' : 'Importando ' + Math.round(percent) + '%';
      return;
    }
    this.finishImport();
    if (job.imported) {
      this.music.notifyLibraryChanged();
      this.showImportNotice('Añadida a Música: ' + track.title + '.');
    } else {
      const message = job.state === 'cancelled' ? 'Importación cancelada.' :
        job.failures?.[0]?.message || job.message ||
        (job.skipped ? 'Ya existe en esa carpeta de Música.' : 'La importación no se completó.');
      this.showImportNotice(this.withImportHint(message), true);
    }
  }

  private finishImport(): void {
    this.importPoll?.unsubscribe();
    this.importPoll = undefined;
    this.importingId = '';
    this.importProgress = '';
  }

  private describeImportError(error: unknown): string {
    const message = (error as { error?: { error?: unknown } })?.error?.error;
    const text = typeof message === 'string' ? message : 'No se pudo añadir la pista a Música.';
    return this.withImportHint(text);
  }

  private withImportHint(message: string): string {
    const hint = youtubeImportHint(message);
    return hint && !message.includes(hint) ? message + ' ' + hint : message;
  }

  clearImportNotice(): void {
    clearTimeout(this.importNoticeTimer);
    this.importNoticeTimer = undefined;
    this.importNotice = '';
    this.importError = '';
  }

  private showImportNotice(message: string, isError = false): void {
    this.clearImportNotice();
    if (isError) {
      this.importError = message;
      return;
    }
    this.importNotice = message;
    this.importNoticeTimer = setTimeout(() => {
      this.importNotice = '';
      this.importNoticeTimer = undefined;
    }, 6000);
  }

  private clearStall(): void {
    clearTimeout(this.stallTimer);
    this.stallTimer = undefined;
  }

  private clearHiddenPlayRetry(): void {
    clearTimeout(this.hiddenPlayRetry);
    this.hiddenPlayRetry = undefined;
  }

  private scheduleHiddenPlayRetry(id: number): void {
    if (this.hiddenPlayRetry !== undefined) return;
    this.hiddenPlayRetry = setTimeout(() => this.zone.run(() => {
      this.hiddenPlayRetry = undefined;
      if (document.visibilityState !== 'hidden' || !this.localPlayRequested || this.selected?.playbackId !== id) return;
      const audio = this.audio.nativeElement;
      if (audio.paused && !audio.ended) this.playAudio();
    }), 1500);
  }

  private watchStall(id: number): void {
    if (document.visibilityState === 'hidden') return;
    if (this.stallTimer !== undefined) return;
    this.stallTimer = setTimeout(() => this.zone.run(() => {
      this.stallTimer = undefined;
      if (document.visibilityState === 'hidden') return;
      if (this.selected?.playbackId !== id) return;
      this.failTrack(id, this.youtubeTrack ? 'YouTube' : 'Biblioteca', this.track?.title || '');
    }), 25000);
  }

  private failTrack(id: number, source: string, title: string): void {
    if (this.selected?.playbackId !== id || this.failedPlayback) return;
    this.clearStall();
    const result = this.failures.fail(id);
    if (result === 'duplicate') return;
    this.failedPlayback = true;
    const paused = this.resumePosition !== undefined && this.selected.resumeAt !== undefined;
    this.playing = false;
    this.localPlayRequested = false;
    this.youtubePlayRequested = false;
    this.clearHiddenPlayRetry();
    this.updateMediaSession(false);
    this.playbackTitle.clear('music');
    if (this.youtubeTrack && !this.youtubeFallback) this.clearYoutube();
    else this.resetAudio();
    this.skipNotice = source + ' no pudo reproducir «' + title + '».';
    if (result === 'stop') {
      this.player.stopAfterFailure();
      this.error = 'Varias pistas consecutivas fallaron. Comprueba la conexión y vuelve a intentarlo.';
    } else {
      this.player.advanceAfterFailure(paused);
      if (this.selected?.playbackId === id) this.error = 'No se pudo reproducir esta pista.';
    }
  }

  private playAudio(): void {
    const id = this.selected?.playbackId;
    if (id === undefined) return;
    this.watchStall(id);
    void this.audio.nativeElement.play().catch((error: DOMException) => this.zone.run(() => {
      if (this.selected?.playbackId !== id || error.name === 'AbortError') return;
      if (error.name === 'NotAllowedError') {
        this.clearStall();
        if (document.hidden && this.localPlayRequested) {
          this.scheduleHiddenPlayRetry(id);
          return;
        }
        this.localPlayRequested = false;
        this.playing = false;
        this.updateMediaSession(false);
        this.error = 'Pulsa Reproducir para continuar.';
        return;
      }
      if (!this.converting && this.audio.nativeElement.error) this.onMediaError();
      else this.failTrack(id, this.youtubeTrack ? 'YouTube' : 'Biblioteca', this.track?.title || '');
    }));
  }

  ngOnDestroy(): void {
    this.clearStall();
    this.clearHiddenPlayRetry();
    this.clearSleepTimer();
    this.lyricsRequest?.unsubscribe();
    this.importFoldersRequest?.unsubscribe();
    this.importSubmitRequest?.unsubscribe();
    this.importPoll?.unsubscribe();
    this.importingId = '';
    this.clearImportNotice();
    this.mediaSession.dispose();
    this.playbackTitle.clear('music');
    this.savePosition();
    this.restoreRequest?.unsubscribe();
    this.focusRequest?.unsubscribe();
    this.request?.unsubscribe();
    this.clearYoutube();
    this.player.detach();
  }

  onAudioEnded(): void {
    if (!this.audio.nativeElement.ended) return;
    this.onLocalEnded();
  }

  onLocalEnded(): void {
    const playbackId = this.selected?.playbackId;
    if (!this.audioTrack || playbackId === undefined || this.finishedPlaybackId === playbackId) return;
    this.finishedPlaybackId = playbackId;
    this.clearHiddenPlayRetry();
    this.syncAudio();
    this.localPlayRequested = false;
    if (this.sleepAtTrackEnd) {
      this.clearSleepTimer();
      this.playing = false;
      this.updateMediaSession(false);
      return;
    }
    if (!this.hasNextAfterEnd()) this.updateMediaSession(false);
    this.player.finish();
  }

  private hasNextAfterEnd(): boolean {
    const queue = this.selected;
    if (!queue) return false;
    return this.player.repeat === 'one' || this.player.repeat === 'all' || !!queue.tracks[queue.index + 1];
  }

  youtubeVersionQuery(track: YoutubeQueueTrack): string {
    return [track.title, track.artist].filter(Boolean).join(' ').slice(0, 100).trim();
  }

  private resetAudio(): void {
    const audio = this.audio.nativeElement;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    this.playing = false;
    this.elapsed = this.duration = 0;
    this.seekable = false;
  }

  private clearYoutube(): void {
    this.youtubeSession++;
    this.youtubeIframeKey = 0;
    this.youtubePlayRequested = false;
    this.youtubeStartedPlaybackId = undefined;
    clearInterval(this.youtubeTimer);
    this.youtubeTimer = undefined;
    this.youtubeReady = false;
    const player = this.youtubePlayer;
    this.youtubePlayer = undefined;
    player?.destroy();
    this.youtubeEmbed = undefined;
  }

  private syncYoutube(flush = false): void {
    if (!this.selected || !this.youtubeReady || this.resumePosition !== undefined) return;
    const position = this.youtubePlayer?.getCurrentTime?.();
    if (position !== undefined) {
      this.player.checkpoint(this.selected.playbackId, position, flush);
      this.elapsed = position;
      const track = this.youtubeTrack;
      const duration = this.duration || track?.duration || 0;
      this.duration = duration;
      this.mediaSession.updatePosition(duration, position);
      const threshold = duration > 0 ? Math.min(30, Math.max(5, duration / 2)) : 30;
      if (this.playing && track && position >= threshold && this.recordedPlayback !== this.selected.playbackId) {
        this.recordedPlayback = this.selected.playbackId;
        this.music.recordYoutubeListen(track.id, track.artist).subscribe({ error: () => {} });
      }
    }
  }

  private syncYoutubeVolume(): void {
    if (!this.youtubeReady || !this.youtubePlayer) return;
    const volume = this.youtubePlayer.getVolume?.();
    const muted = this.youtubePlayer.isMuted?.();
    if (volume !== undefined && muted !== undefined) this.updateVolume(volume / 100, muted);
  }

  private reuseYoutube(track: YoutubeQueueTrack, resumeAt?: number): void {
    this.youtubePlayRequested = resumeAt === undefined;
    this.elapsed = resumeAt ?? 0;
    this.duration = track.duration || 0;
    this.playing = false;
    try {
      this.youtubePlayer?.loadVideoById?.(track.id, resumeAt ?? 0);
    } catch {
      const playbackId = this.selected?.playbackId;
      if (playbackId !== undefined) this.failTrack(playbackId, 'YouTube', track.title);
    }
  }

  private loadYoutube(track: YoutubeQueueTrack, resumeAt?: number): void {
    this.clearYoutube();
    const session = this.youtubeSession;
    this.youtubeIframeKey = session;
    this.youtubePlayRequested = resumeAt === undefined;
    const params = new URLSearchParams({ autoplay: resumeAt === undefined ? '1' : '0', playsinline: '1', enablejsapi: '1', origin: window.location.origin });
    if (resumeAt) params.set('start', String(Math.floor(resumeAt)));
    this.youtubeEmbed = this.sanitizer.bypassSecurityTrustResourceUrl(
      'https://www.youtube-nocookie.com/embed/' + track.id + '?' + params);
    afterNextRender(() => {
      const iframe = this.iframe()?.nativeElement;
      if (iframe && this.youtubeSession === session) void this.attachYoutube(iframe, session);
    }, { injector: this.injector });
  }

  private async attachYoutube(iframe: HTMLIFrameElement, session: number): Promise<void> {
    const current = () => this.youtubeSession === session && iframe.isConnected && !!this.embedYoutubeTrack;
    const failCurrent = () => {
      if (!current()) return;
      const playbackId = this.selected?.playbackId;
      if (playbackId !== undefined) this.failTrack(playbackId, 'YouTube', this.youtubeTrack?.title || '');
    };
    try {
      const api = await loadYoutubePlayer();
      if (!current()) return;
      this.youtubePlayer = new api.Player(iframe, {
        events: {
          onReady: () => this.zone.run(() => {
            if (!current()) return;
            this.youtubePlayer?.setVolume?.(Math.round(this.volume * 100));
            if (this.muted) this.youtubePlayer?.mute?.();
            else this.youtubePlayer?.unMute?.();
            this.youtubeReady = true;
            const track = this.youtubeTrack;
            if (track?.duration) this.duration = track.duration;
            if (!this.youtubeTimer) {
              this.youtubeTimer = setInterval(() => {
                this.syncYoutubeVolume();
                if (this.playing) this.syncYoutube();
              }, 1000);
            }
          }),
          onStateChange: ({ data }) => this.zone.run(() => {
            if (!current()) return;
            const track = this.youtubeTrack;
            const playbackId = this.selected?.playbackId;
            if (!track || playbackId === undefined) return;
            if (data === 0) {
              if (this.youtubeStartedPlaybackId === playbackId) this.finishYoutubeTrack();
              return;
            }
            this.playing = data === 1;
            if (data === 1) {
              this.youtubeStartedPlaybackId = playbackId;
              this.youtubePlayRequested = true;
              this.clearStall();
              this.failures.reset();
              this.skipNotice = '';
              this.error = '';
              this.playbackTitle.show('music', track.title);
              this.playbackFocus.notifyStarted('music');
              const position = this.resumePosition;
              this.resumePosition = undefined;
              if (position) this.youtubePlayer?.seekTo?.(position, true);
            } else if (data === 3 && this.resumePosition === undefined) {
              this.watchStall(playbackId);
            } else if (data === 2) {
              this.clearStall();
              this.syncYoutube(true);
            }
            if (data !== 1) this.playbackTitle.clear('music');
            const active = data === 1 || data === 3 || ((data === -1 || data === 5) && this.youtubePlayRequested);
            this.updateMediaSession(active);
          }),
          onAutoplayBlocked: () => this.zone.run(() => {
            if (!current()) return;
            this.clearStall();
            if (document.hidden && this.youtubePlayRequested) return;
            this.playing = false;
            this.updateMediaSession(false);
            this.error = 'Pulsa Reproducir para continuar.';
          }),
          onError: () => this.zone.run(failCurrent)
        }
      });
    } catch {
      failCurrent();
    }
  }

  private finishYoutubeTrack(): void {
    if (!this.youtubeTrack) return;
    this.clearStall();
    this.clearHiddenPlayRetry();
    this.playbackTitle.clear('music');
    this.playing = false;
    if (this.sleepAtTrackEnd) {
      this.clearSleepTimer();
      this.youtubePlayRequested = false;
      this.updateMediaSession(false);
      return;
    }
    if (!this.hasNextAfterEnd()) {
      this.youtubePlayRequested = false;
      this.updateMediaSession(false);
    }
    this.player.finish();
  }

  private resumeYoutubeWhenVisible(): void {
    if (!this.youtubeTrack || this.youtubeFallback) return;
    if (!this.youtubePlayRequested || !this.youtubeReady || !this.youtubePlayer) return;
    const state = this.youtubePlayer.getPlayerState?.();
    if (state === 0) {
      if (this.youtubeStartedPlaybackId === this.selected?.playbackId) this.finishYoutubeTrack();
      else this.youtubePlayer.playVideo?.();
      return;
    }
    if (state === 1 || state === 3) return;
    if (state === -1 || state === 5 || this.error === 'Pulsa Reproducir para continuar.') {
      this.error = '';
      this.youtubePlayer.playVideo?.();
    }
  }

  private load(track: MusicQueueTrack, autoplay: boolean): void {
    const audio = this.audio.nativeElement;
    this.applyAudioVolume();
    audio.preload = autoplay ? 'auto' : 'metadata';
    this.elapsed = this.resumePosition ?? 0;
    this.duration = track.duration || 0;
    this.seekable = false;
    this.playing = false;
    this.localPlayRequested = autoplay;
    audio.src = isYoutubeTrack(track) ? this.music.youtubeAudio(track.id) : this.music.stream(track.id, this.converting);
    if (autoplay) this.playAudio();
  }
}
