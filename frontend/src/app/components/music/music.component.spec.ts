import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of, Subject } from 'rxjs';
import { LoginService } from '../../services/login.service';
import { MusicPlaylist, MusicService, MusicTrack } from '../../services/music.service';
import { ComponentsModule } from '../components.module';
import { MusicComponent } from './music.component';

describe('MusicComponent collections', () => {
  const localId = 'a'.repeat(64);
  const youtubeId = 'dQw4w9WgXcQ';
  const youtubeRef = 'youtube:' + youtubeId;
  const localTrack: MusicTrack = {
    id: localId, title: 'Pista local', artist: 'Artista local', album: 'Álbum', albumId: 'album-1',
    artworkId: 'art-1', disc: 1, number: 1, duration: 180, mime: 'audio/mpeg'
  };
  let fixture: ComponentFixture<MusicComponent>;
  let component: MusicComponent;
  let music: jasmine.SpyObj<MusicService> & { playlistsChanged$: Subject<void>; libraryChanged$: Subject<void> };
  let player: { queue: null; play: jasmine.Spy; add: jasmine.Spy; playYoutube: jasmine.Spy; playRadio: jasmine.Spy; rankRadio: (tracks: unknown[]) => unknown[] };

  beforeEach(async () => {
    const playlists: MusicPlaylist[] = [{ id: 'list-1', name: 'Lista mixta', tracks: [localId, youtubeRef] }];
    music = {
      playlistsChanged$: new Subject<void>(),
      libraryChanged$: new Subject<void>(),
      catalog: jasmine.createSpy('catalog').and.returnValue(of({
        albums: [{ id: 'album-1', title: 'Álbum', artist: 'Artista local', hasArtwork: true, trackCount: 1, tracks: [] }],
        scanning: false
      })),
      catalogTracks: jasmine.createSpy('catalogTracks').and.returnValue(of({
        tracks: [localTrack], total: 1, offset: 0, limit: 300, hasMore: false
      })),
      collection: jasmine.createSpy('collection').and.returnValue(of({ favorites: [localId, youtubeRef], playlists })),
      youtubeMetadata: jasmine.createSpy('youtubeMetadata').and.returnValue(of([
        { id: youtubeId, title: 'Vídeo de YouTube', artist: 'Canal', duration: 210 }
      ])),
      favorite: jasmine.createSpy('favorite').and.returnValue(of({})),
      savePlaylist: jasmine.createSpy('savePlaylist').and.callFake((id: string, name: string, tracks: string[]) =>
        of({ id: id === 'new' ? 'list-new' : id, name, tracks })),
      deletePlaylist: jasmine.createSpy('deletePlaylist').and.returnValue(of(null)),
      artwork: jasmine.createSpy('artwork').and.callFake((id: string) => '/art/' + id),
      download: jasmine.createSpy('download').and.callFake((id: string) => '/download/' + id),
      recommendations: jasmine.createSpy('recommendations').and.returnValue(of({ tracks: [], youtubeQueries: [], heardYoutubeIds: [] })),
      youtubeMusic: jasmine.createSpy('youtubeMusic').and.returnValue(of([])),
      history: jasmine.createSpy('history').and.returnValue(of({ local: [], youtube: [] })),
      hydrateYoutubeTracks: jasmine.createSpy('hydrateYoutubeTracks').and.returnValue(of([]))
    } as unknown as jasmine.SpyObj<MusicService> & { playlistsChanged$: Subject<void>; libraryChanged$: Subject<void> };
    player = {
      queue: null,
      play: jasmine.createSpy('play'),
      add: jasmine.createSpy('add'),
      playYoutube: jasmine.createSpy('playYoutube'),
      playRadio: jasmine.createSpy('playRadio'),
      rankRadio: (tracks: unknown[]) => tracks
    };

    await TestBed.configureTestingModule({
      imports: [ComponentsModule],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: MusicService, useValue: music },
        { provide: ActivatedRoute, useValue: { queryParamMap: of(convertToParamMap({})) } },
        { provide: LoginService, useValue: { isAdmin: () => false, isLoggedIn: () => true } }
      ]
    }).overrideProvider(MusicService, { useValue: music }).compileComponents();

    fixture = TestBed.createComponent(MusicComponent);
    component = fixture.componentInstance;
    component.player = player as unknown as MusicComponent['player'];
    fixture.detectChanges();
    component.openList(component.playlists[0], false);
  });

  afterEach(() => fixture.destroy());

  it('resolves YouTube refs in favorites and lists and plays the mixed queue', () => {
    expect(component.favoriteEntries.map(entry => entry.ref)).toEqual([localId, youtubeRef]);
    expect(component.listEntries.map(entry => entry.title)).toEqual(['Pista local', 'Vídeo de YouTube']);
    expect(component.listEntries[1].youtube).toEqual(jasmine.objectContaining({
      source: 'youtube', id: youtubeId, title: 'Vídeo de YouTube', artist: 'Canal', duration: 210
    }));

    component.playCollection('Lista mixta', component.list!.tracks, 1);

    expect(player.play).toHaveBeenCalledTimes(1);
    const [queue, index] = player.play.calls.mostRecent().args;
    expect(index).toBe(1);
    expect(queue.tracks[0]).toEqual(jasmine.objectContaining({ id: localId }));
    expect(queue.tracks[1]).toEqual(jasmine.objectContaining({
      source: 'youtube', id: youtubeId, title: 'Vídeo de YouTube'
    }));
  });

  it('persists favorites with YouTube refs', () => {
    const otherId = 'abcdefghijk';
    const track = { source: 'youtube' as const, id: otherId, title: 'Otra', artist: 'Canal 2', duration: 100 };

    component.toggleFavorite(track);

    expect(music.favorite).toHaveBeenCalledWith('youtube:' + otherId, true);
    expect(component.favorites.has('youtube:' + otherId)).toBeTrue();
    component.removeFavorite('youtube:' + otherId);
    expect(music.favorite).toHaveBeenCalledWith('youtube:' + otherId, false);
    expect(component.favorites.has('youtube:' + otherId)).toBeFalse();
  });

  it('adds a YouTube track to a list using its prefixed ref', () => {
    const dialog = component['choosePlaylist'].nativeElement;
    dialog.close = jasmine.createSpy('close');
    component.pendingTrack = { ref: 'youtube:abcdefghijk', title: 'Otra' };
    component.targetList = 'list-1';

    component.addToList();

    expect(music.savePlaylist).toHaveBeenCalledWith('list-1', 'Lista mixta', [localId, youtubeRef, 'youtube:abcdefghijk']);
    expect(dialog.close).toHaveBeenCalled();
    expect(component.listEntries.map(entry => entry.ref)).toEqual([localId, youtubeRef, 'youtube:abcdefghijk']);
  });
});
