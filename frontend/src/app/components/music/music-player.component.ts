import { PlaybackTitleService } from '../../services/playback-title.service';
import { ChangeDetectionStrategy, AfterViewInit, Component, ElementRef, HostListener, Injector, NgZone, OnDestroy, ViewChild, afterNextRender, inject, viewChild } from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { Subscription } from 'rxjs';
import { MusicService } from '../../services/music.service';
import { PlaybackFocusService } from '../../services/playback-focus.service';
import { isYoutubeTrack, MusicPlayerService, MusicQueue, MusicQueueTrack, YoutubeQueueTrack } from '../../services/music-player.service';
import { MusicTrack } from '../../services/music.service';
import { PlaybackFailureGuard } from './playback-failure-guard';
import { MusicMediaSession } from './music-media-session';
import { loadYoutubePlayer, YoutubePlayer } from './youtube-player';
import { youtubeNeedsAudioFallback } from './youtube-origin';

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
  private resumePosition?: number;
  private readonly failures = new PlaybackFailureGuard();
  private readonly mediaSession = new MusicMediaSession(typeof navigator !== 'undefined' ? navigator.mediaSession : undefined);
  private readonly youtubeFallback = typeof window !== 'undefined' && youtubeNeedsAudioFallback(window.location.hostname);
  private stallTimer?: ReturnType<typeof setTimeout>;
  private failedPlayback = false;
  skipNotice = '';
  youtubeEmbed?: SafeResourceUrl;
  youtubeReady = false;
  selected: MusicQueue | null = null;
  error = '';
  showQueue = false;
  playing = false;
  elapsed = 0;
  duration = 0;
  seekable = false;
  volume = 1;
  muted = false;
  artworkFailed = false;
  private converting = false;
  private localPlayRequested = false;
  private recordedPlayback?: number;
  private request?: Subscription;
  private restoreRequest?: Subscription;
  private focusRequest?: Subscription;

  constructor(public player: MusicPlayerService, public music: MusicService) {}

  ngAfterViewInit(): void {
    this.mediaSession.bind({
      play: () => { if (this.audioTrack && this.audio.nativeElement.paused) { this.localPlayRequested = true; this.playAudio(); } },
      pause: () => { if (this.audioTrack) { this.localPlayRequested = false; this.audio.nativeElement.pause(); } },
      next: () => { if (this.audioTrack) this.player.skip(1); },
      previous: () => { if (this.audioTrack) this.player.skip(-1); },
      seek: time => { if (this.audioTrack && Number.isFinite(time)) this.seek(String(time)); }
    });
    const savedVolume = this.player.readVolume();
    this.volume = savedVolume.volume;
    this.muted = savedVolume.muted;
    this.applyAudioVolume();
    this.focusRequest = this.playbackFocus.started$.subscribe(source => {
      if (source !== 'video') return;
      if (this.youtubeTrack && !this.youtubeFallback) {
        if (this.youtubeReady) this.youtubePlayer?.pauseVideo();
      } else if (this.audioTrack && !this.audio.nativeElement.paused) {
        this.localPlayRequested = false;
        this.audio.nativeElement.pause();
      }
    });
    this.request = this.player.current$.subscribe(selected => {
      const previousId = this.selected?.playbackId;
      if (selected?.playbackId !== previousId && this.youtubeTrack && !this.youtubeFallback) this.syncYoutubeVolume();
      this.selected = selected;
      if (selected?.playbackId === previousId) return;
      this.playbackTitle.clear('music');
      this.clearStall();
      this.failedPlayback = false;
      this.error = '';
      this.artworkFailed = false;
      this.clearYoutube();
      this.mediaSession.clear();
      if (!selected) {
        this.showQueue = false;
        this.resetAudio();
        return;
      }
      const track = selected.tracks[selected.index];
      this.resumePosition = selected.resumeAt;
      if (selected.resumeAt === undefined) this.watchStall(selected.playbackId);
      if (isYoutubeTrack(track) && !this.youtubeFallback) {
        this.resetAudio();
        this.loadYoutube(track, selected.playbackId, selected.resumeAt);
      } else {
        this.converting = !isYoutubeTrack(track) && !this.audio.nativeElement.canPlayType(track.mime);
        this.load(track, selected.resumeAt === undefined);
      }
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
    return !!this.selected && !this.selected.tracks.some(isYoutubeTrack);
  }

  saveQueue(): void {
    const name = this.playlistName.trim();
    if (!this.selected || !this.queueCanBeSaved || !name || this.savingPlaylist) return;
    this.savingPlaylist = true;
    this.playlistStatus = '';
    this.music.savePlaylist('new', name, this.selected.tracks.map(track => track.id)).subscribe({
      next: () => {
        this.playlistName = '';
        this.playlistStatus = 'Lista guardada.';
        this.savingPlaylist = false;
        this.music.notifyPlaylistsChanged();
      },
      error: () => { this.playlistStatus = 'No se pudo guardar la lista.'; this.savingPlaylist = false; }
    });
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
      if (this.playing) this.youtubePlayer?.pauseVideo();
      else this.youtubePlayer?.playVideo();
      return;
    }
    const audio = this.audio.nativeElement;
    this.localPlayRequested = audio.paused;
    if (this.localPlayRequested) this.playAudio();
    else audio.pause();
  }

  syncAudio(flush = false): void {
    if (!this.audioTrack || !this.selected) return;
    const audio = this.audio.nativeElement;
    this.elapsed = this.resumePosition ?? (audio.currentTime || 0);
    this.duration = Number.isFinite(audio.duration) ? audio.duration : this.track?.duration || 0;
    this.seekable = Number.isFinite(audio.duration) && audio.seekable.length > 0;
    this.playing = !audio.paused && !audio.ended;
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
    this.failures.reset();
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
    if (!this.audioTrack || !this.localPlayRequested || !this.selected) return;
    const audio = this.audio.nativeElement;
    if (audio.ended) this.onLocalEnded();
    else if (audio.paused) this.playAudio();
    else if (audio.readyState < 3) this.watchStall(this.selected.playbackId);
  }

  seek(value: string): void {
    if (this.seekable) this.audio.nativeElement.currentTime = Number(value);
  }

  changeVolume(value: string): void {
    const audio = this.audio.nativeElement;
    audio.volume = Number(value);
    audio.muted = false;
    this.onAudioVolume();
  }

  toggleMute(): void {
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
    if (!document.hidden || !this.localPlayRequested) this.updateMediaSession(false);
  }

  private updateMediaSession(playing: boolean): void {
    const track = this.audioTrack;
    const artwork = track ? (isYoutubeTrack(track) ? 'https://i.ytimg.com/vi/' + track.id + '/mqdefault.jpg' :
      track.artworkId ? this.music.artwork(track.artworkId) : undefined) : undefined;
    this.mediaSession.update(track ? { title: track.title, artist: track.artist, artwork } : undefined, playing);
  }

  retryPlayback(): void {
    this.failures.reset();
    this.skipNotice = '';
    this.player.retryCurrent();
  }

  private clearStall(): void {
    clearTimeout(this.stallTimer);
    this.stallTimer = undefined;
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
        if (document.hidden && this.localPlayRequested) return;
        this.localPlayRequested = false;
        this.error = 'Pulsa Reproducir para continuar.';
        return;
      }
      if (!this.converting && this.audio.nativeElement.error) this.onMediaError();
      else this.failTrack(id, this.youtubeTrack ? 'YouTube' : 'Biblioteca', this.track?.title || '');
    }));
  }

  ngOnDestroy(): void {
    this.clearStall();
    this.mediaSession.dispose();
    this.playbackTitle.clear('music');
    this.savePosition();
    this.restoreRequest?.unsubscribe();
    this.focusRequest?.unsubscribe();
    this.request?.unsubscribe();
    this.clearYoutube();
    this.player.detach();
  }

  onLocalEnded(): void {
    if (!this.audioTrack) return;
    this.syncAudio();
    this.localPlayRequested = false;
    this.updateMediaSession(false);
    this.player.finish();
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
    clearInterval(this.youtubeTimer);
    this.youtubeTimer = undefined;
    this.youtubeReady = false;
    this.youtubePlayer?.destroy();
    this.youtubePlayer = undefined;
    this.youtubeEmbed = undefined;
  }

  private syncYoutube(flush = false): void {
    if (!this.selected || !this.youtubeReady || this.resumePosition !== undefined) return;
    const position = this.youtubePlayer?.getCurrentTime?.();
    if (position !== undefined) {
      this.player.checkpoint(this.selected.playbackId, position, flush);
      const track = this.youtubeTrack;
      const duration = track?.duration || 0;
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

  private loadYoutube(track: YoutubeQueueTrack, playbackId: number, resumeAt?: number): void {
    const params = new URLSearchParams({ autoplay: resumeAt === undefined ? '1' : '0', playsinline: '1', enablejsapi: '1', origin: window.location.origin });
    if (resumeAt) params.set('start', String(Math.floor(resumeAt)));
    this.youtubeEmbed = this.sanitizer.bypassSecurityTrustResourceUrl(
      'https://www.youtube-nocookie.com/embed/' + track.id + '?' + params);
    afterNextRender(() => {
      const iframe = this.iframe()?.nativeElement;
      if (iframe && this.selected?.playbackId === playbackId) void this.attachYoutube(iframe, track, playbackId);
    }, { injector: this.injector });
  }

  private async attachYoutube(iframe: HTMLIFrameElement, track: YoutubeQueueTrack, playbackId: number): Promise<void> {
    const current = () => this.selected?.playbackId === playbackId && iframe.isConnected;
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
            this.youtubeTimer = setInterval(() => {
              this.syncYoutubeVolume();
              if (this.playing) this.syncYoutube();
            }, 1000);
          }),
          onStateChange: ({ data }) => this.zone.run(() => {
            if (!current()) return;
            this.playing = data === 1;
            if (data !== 1) this.playbackTitle.clear('music');
            if (data === 1) {
              this.clearStall();
              this.failures.reset();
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
            if (data === 0) this.player.finish();
          }),
          onAutoplayBlocked: () => this.zone.run(() => {
            if (!current()) return;
            this.clearStall();
            this.error = 'Pulsa Reproducir para continuar.';
          }),
          onError: () => this.zone.run(() => {
            if (current()) this.failTrack(playbackId, 'YouTube', track.title);
          })
        }
      });
    } catch {
      if (current()) this.zone.run(() => this.failTrack(playbackId, 'YouTube', track.title));
    }
  }

  private load(track: MusicQueueTrack, autoplay: boolean): void {
    const audio = this.audio.nativeElement;
    this.applyAudioVolume();
    audio.preload = autoplay ? 'none' : 'metadata';
    this.elapsed = this.resumePosition ?? 0;
    this.duration = track.duration || 0;
    this.seekable = false;
    this.playing = false;
    this.localPlayRequested = autoplay;
    audio.src = isYoutubeTrack(track) ? this.music.youtubeAudio(track.id) : this.music.stream(track.id, this.converting);
    if (autoplay) this.playAudio();
  }
}
