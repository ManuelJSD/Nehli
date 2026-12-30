import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed, fakeAsync, flushMicrotasks, tick } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { LoginService } from '../../services/login.service';
import { MusicPlayerService, YoutubeQueueTrack } from '../../services/music-player.service';
import { MusicService, MusicTrack } from '../../services/music.service';
import { ComponentsModule } from '../components.module';
import { MusicPlayerComponent } from './music-player.component';

describe('MusicPlayerComponent', () => {
  const localTracks: MusicTrack[] = [1, 2, 3].map(number => ({
    id: String(number).repeat(64).slice(0, 64), title: 'Pista ' + number, artist: 'Artista ' + number,
    album: 'Álbum', disc: 1, number, duration: 200, mime: 'audio/mpeg', artworkId: 'art-' + number
  }));
  const youtubeTrack: YoutubeQueueTrack = {
    source: 'youtube', id: 'dQw4w9WgXcQ', title: 'Vídeo', artist: 'Canal', duration: 180
  };
  let fixture: ComponentFixture<MusicPlayerComponent>;
  let component: MusicPlayerComponent;
  let player: MusicPlayerService;
  let music: jasmine.SpyObj<MusicService>;
  let mediaSession: {
    metadata: MediaMetadata | null;
    playbackState: MediaSessionPlaybackState;
    setActionHandler: jasmine.Spy;
    setPositionState: jasmine.Spy;
  };
  let originalMediaSession: PropertyDescriptor | undefined;
  let originalSaveFilePicker: PropertyDescriptor | undefined;

  function setSaveFilePicker(picker: unknown): void {
    Object.defineProperty(window, 'showSaveFilePicker', { configurable: true, writable: true, value: picker });
  }

  beforeEach(async () => {
    music = {
      artwork: jasmine.createSpy('artwork').and.callFake((id: string) => '/art/' + id),
      stream: jasmine.createSpy('stream').and.callFake((id: string) => '/stream/' + id),
      youtubeAudio: jasmine.createSpy('youtubeAudio').and.callFake((id: string) => '/youtube-audio/' + id),
      youtubeDownload: jasmine.createSpy('youtubeDownload').and.returnValue(of(new Blob(['audio'], { type: 'audio/mpeg' }))),
      lyrics: jasmine.createSpy('lyrics').and.returnValue(of({
        source: 'local' as const, synced: true, lines: [
          { time: 0, text: 'Primera línea' },
          { time: 5, text: 'Segunda línea' }
        ]
      })),
      savePlaylist: jasmine.createSpy('savePlaylist').and.callFake((id: string, name: string, tracks: string[]) =>
        of({ id: id === 'new' ? 'list-new' : id, name, tracks })),
      notifyPlaylistsChanged: jasmine.createSpy('notifyPlaylistsChanged'),
      catalog: jasmine.createSpy('catalog').and.returnValue(of({ albums: [], scanning: false })),
      recordListen: jasmine.createSpy('recordListen').and.returnValue(of({})),
      recordYoutubeListen: jasmine.createSpy('recordYoutubeListen').and.returnValue(of({})),
      radioVotes: jasmine.createSpy('radioVotes').and.returnValue(of({ votes: {} })),
      saveRadioVote: jasmine.createSpy('saveRadioVote').and.returnValue(of({})),
      download: jasmine.createSpy('download').and.callFake((id: string) => '/download/' + id)
    } as unknown as jasmine.SpyObj<MusicService>;

    spyOn(HTMLMediaElement.prototype, 'play').and.returnValue(Promise.resolve());
    spyOn(HTMLMediaElement.prototype, 'pause').and.stub();
    spyOn(HTMLMediaElement.prototype, 'load').and.stub();

    mediaSession = {
      metadata: null,
      playbackState: 'none',
      setActionHandler: jasmine.createSpy('setActionHandler'),
      setPositionState: jasmine.createSpy('setPositionState')
    };
    originalMediaSession = Object.getOwnPropertyDescriptor(navigator, 'mediaSession');
    Object.defineProperty(navigator, 'mediaSession', { configurable: true, value: mediaSession });
    originalSaveFilePicker = Object.getOwnPropertyDescriptor(window, 'showSaveFilePicker');
    setSaveFilePicker(undefined);

    await TestBed.configureTestingModule({
      imports: [ComponentsModule],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: MusicService, useValue: music },
        { provide: LoginService, useValue: { accountId: undefined, isLoggedIn: () => true, isAdmin: () => false } }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(MusicPlayerComponent);
    component = fixture.componentInstance;
    player = TestBed.inject(MusicPlayerService);
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
    if (originalMediaSession) Object.defineProperty(navigator, 'mediaSession', originalMediaSession);
    else delete (navigator as unknown as { mediaSession?: unknown }).mediaSession;
    if (originalSaveFilePicker) Object.defineProperty(window, 'showSaveFilePicker', originalSaveFilePicker);
    else delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker;
  });

  function select(tracks: (MusicTrack | YoutubeQueueTrack)[], index = 0): void {
    component['loadYoutube'] = jasmine.createSpy('loadYoutube');
    player.play({ id: 'test', title: 'Cola de prueba', tracks }, index);
    fixture.detectChanges();
  }

  it('shows the current track, history, upcoming tracks and clears the queue', () => {
    select(localTracks);
    component.openQueue();
    fixture.detectChanges();

    const panel: HTMLElement = fixture.nativeElement.querySelector('#music-queue');
    expect(panel).toBeTruthy();
    expect(panel.textContent).toContain('Pista 1');
    expect(panel.textContent).toContain('Pista 3');
    expect(panel.textContent).toContain('10 min');

    panel.querySelectorAll<HTMLButtonElement>('.queue-upcoming .queue-jump')[1].click();
    fixture.detectChanges();
    expect(player.queue?.index).toBe(2);
    expect(panel.querySelector('.queue-history')?.textContent).toContain('Pista 1');
    expect(panel.querySelector('.queue-upcoming')?.textContent).toContain('No hay pistas pendientes');

    player.jumpTo(1);
    fixture.detectChanges();
    panel.querySelector<HTMLButtonElement>('.queue-clear')!.click();
    fixture.detectChanges();
    expect(player.queue?.tracks.length).toBe(2);
  });

  it('saves a queue with local and YouTube tracks as collection refs', () => {
    select([localTracks[0], youtubeTrack]);
    component.playlistName = 'Mi cola';
    component.saveQueue();

    expect(music.savePlaylist).toHaveBeenCalledWith('new', 'Mi cola', [
      localTracks[0].id, 'youtube:' + youtubeTrack.id
    ]);
    expect(music.notifyPlaylistsChanged).toHaveBeenCalled();
    expect(component.playlistStatus).toBe('Lista guardada.');
  });

  it('loads and highlights synced lyrics for local and YouTube tracks', () => {
    select([localTracks[0]]);
    component.openLyrics();
    fixture.detectChanges();

    expect(music.lyrics).toHaveBeenCalledWith(localTracks[0].id, {});
    let panel: HTMLElement = fixture.nativeElement.querySelector('.lyrics-panel');
    expect(panel.textContent).toContain('Primera línea');
    component.elapsed = 6;
    fixture.detectChanges();
    panel = fixture.nativeElement.querySelector('.lyrics-panel');
    expect(panel.querySelector('.lyrics-lines li.active')?.textContent).toContain('Segunda línea');

    select([youtubeTrack]);
    component.openLyrics();
    fixture.detectChanges();
    expect(music.lyrics).toHaveBeenCalledWith(youtubeTrack.id, { title: 'Vídeo', artist: 'Canal' });
  });

  it('pauses at the end of the track with the track-end sleep option', () => {
    select([localTracks[0], localTracks[1]]);
    component.setSleepTimer('track');
    expect(component.sleepLabel).toBe('Fin de pista');

    component.onLocalEnded();
    fixture.detectChanges();

    expect(player.queue?.index).toBe(0);
    expect(component.sleepLabel).toBe('');
  });

  it('stops playback when the sleep timer runs out', fakeAsync(() => {
    select([localTracks[0]]);
    component.onAudioPlaying();
    (HTMLMediaElement.prototype.pause as jasmine.Spy).calls.reset();
    component.setSleepTimer(15);
    expect(component.sleepLabel).toBe('15:00');

    tick(15 * 60_000 + 1000);

    expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled();
    expect(component.sleepLabel).toBe('');
    fixture.destroy();
  }));

  it('handles keyboard shortcuts and ignores form fields', () => {
    select([localTracks[0], localTracks[1]]);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'n' }));
    fixture.detectChanges();
    expect(player.queue?.index).toBe(1);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 's' }));
    expect(player.shuffle).toBeTrue();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'r' }));
    expect(player.repeat).toBe('all');

    const input = document.createElement('input');
    document.body.appendChild(input);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true }));
    expect(player.queue?.index).toBe(1);
    input.remove();
  });

  it('downloads the current YouTube Music track as an MP3 file when no save picker is available', () => {
    const createObjectURL = spyOn(URL, 'createObjectURL').and.returnValue('blob:track');
    spyOn(URL, 'revokeObjectURL');
    const click = spyOn(HTMLAnchorElement.prototype, 'click').and.stub();
    select([youtubeTrack]);
    fixture.detectChanges();

    const button: HTMLButtonElement = fixture.nativeElement.querySelector('.player-actions .download-button');
    expect(button).toBeTruthy();
    button.click();
    fixture.detectChanges();

    expect(music.youtubeDownload).toHaveBeenCalledWith(youtubeTrack.id);
    expect(createObjectURL).toHaveBeenCalled();
    expect(click).toHaveBeenCalled();
    expect(component.downloadNotice).toContain(youtubeTrack.title);
    expect(fixture.nativeElement.querySelector('.download-toast')?.textContent).toContain('Descarga lista');

    fixture.detectChanges();
    const expandedDownload: HTMLButtonElement = (() => {
      component.openNowPlaying();
      fixture.detectChanges();
      return fixture.nativeElement.querySelector('.now-playing-tools .download-button');
    })();
    expect(expandedDownload.textContent).toContain('Descargar');
  });

  it('asks for a destination file before downloading the YouTube track', fakeAsync(() => {
    const write = jasmine.createSpy('write').and.returnValue(Promise.resolve());
    const close = jasmine.createSpy('close').and.returnValue(Promise.resolve());
    const abort = jasmine.createSpy('abort').and.returnValue(Promise.resolve());
    const createWritable = jasmine.createSpy('createWritable')
      .and.returnValue(Promise.resolve({ write, close, abort }));
    const picker = jasmine.createSpy('showSaveFilePicker')
      .and.returnValue(Promise.resolve({ createWritable }));
    setSaveFilePicker(picker);
    select([youtubeTrack]);
    fixture.detectChanges();

    fixture.nativeElement.querySelector('.player-actions .download-button').click();
    flushMicrotasks();

    expect(picker).toHaveBeenCalledWith({
      suggestedName: 'Vídeo [dQw4w9WgXcQ].mp3',
      types: [{ description: 'Audio MP3', accept: { 'audio/mpeg': ['.mp3'] } }]
    });
    expect(music.youtubeDownload).toHaveBeenCalledWith(youtubeTrack.id);
    expect(createWritable).toHaveBeenCalled();
    expect(write).toHaveBeenCalledWith(jasmine.any(Blob));
    expect(close).toHaveBeenCalled();
    expect(abort).not.toHaveBeenCalled();
    expect(component.downloadingId).toBe('');
    expect(component.downloadNotice).toContain(youtubeTrack.title);
  }));

  it('does not download when the destination dialog is cancelled', fakeAsync(() => {
    const picker = jasmine.createSpy('showSaveFilePicker')
      .and.returnValue(Promise.reject(Object.assign(new Error('cancelled'), { name: 'AbortError' })));
    setSaveFilePicker(picker);
    select([youtubeTrack]);
    fixture.detectChanges();

    component.downloadYoutubeTrack(youtubeTrack);
    flushMicrotasks();

    expect(picker).toHaveBeenCalled();
    expect(music.youtubeDownload).not.toHaveBeenCalled();
    expect(component.downloadingId).toBe('');
    expect(component.downloadError).toBe('');
  }));

  it('shows a backend error when the YouTube download fails', fakeAsync(() => {
    spyOn(Blob.prototype, 'text').and.returnValue(Promise.resolve(JSON.stringify({ error: 'La pista no está disponible.' })));
    music.youtubeDownload.and.returnValue(throwError(() => ({
      error: new Blob([JSON.stringify({ error: 'La pista no está disponible.' })], { type: 'application/json' })
    })));
    select([youtubeTrack]);
    fixture.detectChanges();

    component.downloadYoutubeTrack(youtubeTrack);
    tick(10);
    fixture.detectChanges();

    expect(component.downloadError).toBe('La pista no está disponible.');
    expect(fixture.nativeElement.querySelector('.download-toast')?.textContent).toContain('No se pudo descargar');
  }));

  it('keeps the Media Session playing while moving to the next track', () => {
    select([localTracks[0], localTracks[1]]);
    component.onAudioPlaying();
    expect(mediaSession.playbackState).toBe('playing');

    component.onLocalEnded();
    fixture.detectChanges();

    expect(player.queue?.index).toBe(1);
    expect(mediaSession.playbackState).toBe('playing');
    if (typeof MediaMetadata !== 'undefined') {
      expect(mediaSession.metadata?.title).toBe('Pista 2');
    }
  });

  it('advances a hidden local track just before the browser can suspend the page', () => {
    select([localTracks[0], localTracks[1]]);
    const audio: HTMLAudioElement = component['audio'].nativeElement;
    spyOnProperty(document, 'visibilityState', 'get').and.returnValue('hidden');
    spyOnProperty(audio, 'duration', 'get').and.returnValue(200);
    spyOnProperty(audio, 'currentTime', 'get').and.returnValue(199.8);
    spyOnProperty(audio, 'paused', 'get').and.returnValue(false);
    spyOnProperty(audio, 'ended', 'get').and.returnValue(false);

    component.onAudioTimeUpdate();
    fixture.detectChanges();

    expect(player.queue?.index).toBe(1);
  });

  it('retries hidden playback blocked by the autoplay policy when the screen unlocks', fakeAsync(() => {
    select([localTracks[0], localTracks[1]]);
    const play = HTMLMediaElement.prototype.play as jasmine.Spy;
    let state: DocumentVisibilityState = 'hidden';
    spyOnProperty(document, 'visibilityState', 'get').and.callFake(() => state);
    spyOnProperty(document, 'hidden', 'get').and.callFake(() => state === 'hidden');
    play.and.returnValue(Promise.reject(new DOMException('Bloqueado', 'NotAllowedError')));
    component['localPlayRequested'] = true;
    component['playAudio']();
    tick();

    expect(component.error).toBe('');
    expect(component['localPlayRequested']).toBeTrue();

    play.and.returnValue(Promise.resolve());
    state = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    tick();

    expect(play).toHaveBeenCalled();
    expect(component.error).toBe('');
  }));

  it('reuses the embedded YouTube player when advancing through a YouTube queue', () => {
    const secondYoutube: YoutubeQueueTrack = {
      source: 'youtube', id: 'abcdefghijk', title: 'Segundo vídeo', artist: 'Canal', duration: 120
    };
    select([youtubeTrack, secondYoutube]);
    const loadVideoById = jasmine.createSpy('loadVideoById');
    const destroy = jasmine.createSpy('destroy');
    component.youtubeEmbed = component['sanitizer'].bypassSecurityTrustResourceUrl(
      'https://www.youtube-nocookie.com/embed/' + youtubeTrack.id);
    component['youtubeReady'] = true;
    component['youtubePlayer'] = {
      getCurrentTime: () => 0, getVolume: () => 100, isMuted: () => false,
      setVolume: () => {}, mute: () => {}, unMute: () => {}, playVideo: () => {}, pauseVideo: () => {},
      seekTo: () => {}, destroy, loadVideoById, getPlayerState: () => 1
    };

    player.skip(1);
    fixture.detectChanges();

    expect(loadVideoById).toHaveBeenCalledWith(secondYoutube.id, 0);
    expect(destroy).not.toHaveBeenCalled();
    expect(player.queue?.index).toBe(1);
    expect(mediaSession.playbackState).toBe('playing');
    if (typeof MediaMetadata !== 'undefined') {
      expect(mediaSession.metadata?.title).toBe('Segundo vídeo');
    }
  });

  it('advances an embedded YouTube track when its end event was missed while hidden', () => {
    const secondYoutube: YoutubeQueueTrack = {
      source: 'youtube', id: 'abcdefghijk', title: 'Segundo vídeo', artist: 'Canal', duration: 120
    };
    select([youtubeTrack, secondYoutube]);
    const loadVideoById = jasmine.createSpy('loadVideoById');
    component.youtubeEmbed = component['sanitizer'].bypassSecurityTrustResourceUrl(
      'https://www.youtube-nocookie.com/embed/' + youtubeTrack.id);
    component['youtubeReady'] = true;
    component['youtubePlayRequested'] = true;
    component['youtubeStartedPlaybackId'] = player.queue?.playbackId;
    component['youtubePlayer'] = {
      getCurrentTime: () => 0, getVolume: () => 100, isMuted: () => false,
      setVolume: () => {}, mute: () => {}, unMute: () => {}, playVideo: () => {}, pauseVideo: () => {},
      seekTo: () => {}, destroy: () => {}, loadVideoById, getPlayerState: () => 0
    };
    spyOnProperty(document, 'visibilityState', 'get').and.returnValue('visible');

    component['savePositionWhenHidden']();
    fixture.detectChanges();

    expect(player.queue?.index).toBe(1);
    expect(loadVideoById).toHaveBeenCalledWith(secondYoutube.id, 0);
  });

  it('publishes embedded YouTube playback to the system Media Session', () => {
    select([youtubeTrack]);
    component.youtubeReady = true;
    component.playing = true;
    component['youtubePlayer'] = {
      getCurrentTime: () => 42,
      getVolume: () => 100,
      isMuted: () => false,
      setVolume: () => {}, mute: () => {}, unMute: () => {},
      playVideo: () => {}, pauseVideo: () => {}, seekTo: () => {}, destroy: () => {}
    };
    component['syncYoutube'](true);
    component['updateMediaSession'](true);

    expect(mediaSession.setPositionState).toHaveBeenCalledWith(jasmine.objectContaining({
      position: 42, duration: 180, playbackRate: 1
    }));
    expect(mediaSession.playbackState).toBe('playing');
    if (typeof MediaMetadata !== 'undefined') {
      expect(mediaSession.metadata?.title).toBe('Vídeo');
      expect(mediaSession.metadata?.artist).toBe('Canal');
      expect(mediaSession.metadata?.artwork?.[0]?.src).toContain('dQw4w9WgXcQ');
    }
  });
});
