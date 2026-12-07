import { ChangeDetectionStrategy, AfterViewInit, Component, ElementRef, Injector, NgZone, OnDestroy, ViewChild, afterNextRender, inject, viewChild } from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { Subscription } from 'rxjs';
import { MusicService } from '../../services/music.service';
import { isYoutubeTrack, MusicPlayerService, MusicQueue, YoutubeQueueTrack } from '../../services/music-player.service';
import { MusicTrack } from '../../services/music.service';
import { loadYoutubePlayer, YoutubePlayer } from './youtube-player';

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
  private readonly iframe = viewChild<ElementRef<HTMLIFrameElement>>('youtubeFrame');
  private youtubePlayer?: YoutubePlayer;
  youtubeEmbed?: SafeResourceUrl;
  youtubeReady = false;
  unavailableTrack?: YoutubeQueueTrack;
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
  private request?: Subscription;

  constructor(public player: MusicPlayerService, public music: MusicService) {}

  ngAfterViewInit(): void {
    this.request = this.player.current$.subscribe(selected => {
      const previousId = this.selected?.playbackId;
      this.selected = selected;
      if (selected?.playbackId === previousId) return;
      this.error = '';
      this.artworkFailed = false;
      this.clearYoutube();
      if (!selected) {
        this.showQueue = false;
        this.unavailableTrack = undefined;
        this.resetAudio();
        return;
      }
      const track = selected.tracks[selected.index];
      if (isYoutubeTrack(track)) {
        this.resetAudio();
        this.loadYoutube(track, selected.playbackId);
      } else {
        this.converting = !this.audio.nativeElement.canPlayType(track.mime);
        this.load(track);
      }
    });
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
      next: () => { this.playlistName = ''; this.playlistStatus = 'Lista guardada.'; this.savingPlaylist = false; },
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

  isFromYoutube = isYoutubeTrack;

  togglePlayback(): void {
    if (this.youtubeTrack) {
      if (!this.youtubeReady) return;
      if (this.playing) this.youtubePlayer?.pauseVideo();
      else this.youtubePlayer?.playVideo();
      return;
    }
    const audio = this.audio.nativeElement;
    if (audio.paused) void audio.play().catch(() => {});
    else audio.pause();
  }

  syncAudio(): void {
    if (!this.localTrack) return;
    const audio = this.audio.nativeElement;
    this.elapsed = audio.currentTime || 0;
    this.duration = Number.isFinite(audio.duration) ? audio.duration : this.track?.duration || 0;
    this.seekable = Number.isFinite(audio.duration) && audio.seekable.length > 0;
    this.playing = !audio.paused && !audio.ended;
    this.volume = audio.volume;
    this.muted = audio.muted;
  }

  seek(value: string): void {
    if (this.seekable) this.audio.nativeElement.currentTime = Number(value);
  }

  changeVolume(value: string): void {
    const audio = this.audio.nativeElement;
    audio.volume = Number(value);
    audio.muted = false;
  }

  toggleMute(): void {
    const audio = this.audio.nativeElement;
    audio.muted = !audio.muted;
  }

  formatTime(value: number): string {
    const seconds = Math.max(0, Math.floor(value));
    return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  }

  onMediaError(): void {
    const track = this.localTrack;
    if (!track) return;
    if (this.converting) {
      this.error = 'No se pudo reproducir esta pista.';
      return;
    }
    this.converting = true;
    this.load(track);
  }

  ngOnDestroy(): void {
    this.player.close();
    this.request?.unsubscribe();
    this.clearYoutube();
  }

  onLocalEnded(): void {
    if (!this.localTrack) return;
    this.syncAudio();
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
    this.youtubeReady = false;
    this.youtubePlayer?.destroy();
    this.youtubePlayer = undefined;
    this.youtubeEmbed = undefined;
  }

  private loadYoutube(track: YoutubeQueueTrack, playbackId: number): void {
    const params = new URLSearchParams({ autoplay: '1', playsinline: '1', enablejsapi: '1', origin: window.location.origin });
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
            if (current()) this.youtubeReady = true;
          }),
          onStateChange: ({ data }) => this.zone.run(() => {
            if (!current()) return;
            this.playing = data === 1;
            if (data === 0) this.player.finish();
          }),
          onError: () => this.zone.run(() => {
            if (!current()) return;
            this.unavailableTrack = track;
            this.playing = false;
            this.clearYoutube();
            this.player.advanceAfterFailure();
          })
        }
      });
    } catch { /* The iframe retains its playback controls. */ }
  }

  private load(track: MusicTrack): void {
    const audio = this.audio.nativeElement;
    this.elapsed = 0;
    this.duration = track.duration || 0;
    this.seekable = false;
    audio.src = this.music.stream(track.id, this.converting);
    void audio.play().catch(() => {});
  }
}
