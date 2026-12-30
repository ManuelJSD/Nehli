import { ActivatedRoute, Router } from '@angular/router';
import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { catchError, finalize, from, map, mergeMap, of, skip, Subscription, takeUntil, timeout, toArray } from 'rxjs';
import {
  MusicAlbum, MusicArtworkCandidate, MusicArtworkProgress, MusicListeningEntry, MusicPlaylist, MusicService, MusicTrack,
  MusicYoutubeListeningEntry, YoutubeMetadata
} from '../../services/music.service';
import { localRadioGroups, radioSong, radioTitle, youtubeRadio } from './music-radio';
import { selectYoutubeDiscoveries } from './music-discovery';
import { LoginService } from '../../services/login.service';
import {
  isYoutubeTrack, MusicPlayerService, MusicQueueTrack, YoutubeQueueTrack
} from '../../services/music-player.service';
import { buildMusicQuery, MusicUrlState, MusicView, musicQueryKey, musicStateKey, parseMusicParams } from './music-url';
import { groupMusicArtists, MusicArtist, normalizeMusicText } from './music-library';
import { isYoutubeRef, trackRef, youtubeIdFromRef } from './music-refs';

interface MusicFolder {
  name: string;
  artworkId?: string;
  folders: Map<string, MusicFolder>;
  tracks: MusicTrack[];
}

interface RecentTrack {
  track: MusicTrack;
  plays: number;
  lastPlayed: string;
}

export interface ResolvedEntry {
  ref: string;
  title: string;
  artist: string;
  duration: number | null;
  local?: MusicTrack;
  youtube?: YoutubeQueueTrack;
  unavailable?: boolean;
}

@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
  selector: 'app-music',
  templateUrl: './music.component.html',
  styleUrls: ['./music.component.css', './music-discovery.component.css']
})
export class MusicComponent implements OnInit, OnDestroy {
  albums: MusicAlbum[] = [];
  trackTotal = 0;
  artists: string[] = [];
  artistGroups: MusicArtist[] = [];
  selectedArtist = '';
  selectedArtistData?: MusicArtist;
  artistTrackLimit = 20;
  results: MusicAlbum[] = [];
  resultsLimit = 36;
  trackResults: { album: MusicAlbum; track: MusicTrack; index: number }[] = [];
  trackLimit = 20;
  album?: MusicAlbum;
  linkedTrack?: string;
  search = '';
  youtubeQuery = '';
  youtubeExclude = '';
  artist = '';
  view: MusicView = 'albums';
  folderPath: MusicFolder[] = [];
  folderQueue?: MusicAlbum;
  private folderRoot?: MusicFolder;
  private readonly folderOrder = new Intl.Collator('es', { numeric: true, sensitivity: 'base' });
  loading = true;
  scanning = false;
  error = '';
  denied = false;
  queueStatus = '';
  artworkProgress?: MusicArtworkProgress;
  tracksLoading = false;
  tracksLoaded = false;
  tracksLoadedCount = 0;
  tracksError = '';
  favorites = new Set<string>();
  playlists: MusicPlaylist[] = [];
  list?: MusicPlaylist;
  newListName = '';
  libraryTracks = new Map<string, MusicTrack>();
  collectionError = '';
  recommendations: { id: string; reason: string }[] = [];
  recommendationsLoading = false;
  recommendationsError = '';
  youtubeRecommendations: YoutubeQueueTrack[] = [];
  youtubeMetadataPending = new Set<string>();
  youtubeRecommendationsLoading = false;
  youtubeRecommendationsError = '';
  youtubeRecommendationsReady = false;
  youtubeHasSeeds = false;
  historyLocal: MusicListeningEntry[] = [];
  historyYoutube: MusicYoutubeListeningEntry[] = [];
  historyLoading = false;
  historyError = '';
  historyLoaded = false;
  private recommendationRound = 0;
  private readonly youtubeInfo = new Map<string, YoutubeMetadata>();
  private readonly pendingYoutubeIds = new Set<string>();
  private readonly shownRecommendationIds = new Set<string>();
  private readonly shownYoutubeIds = new Set<string>();
  private youtubeRecommendationRequest?: Subscription;
  private youtubeMetadataRequest?: Subscription;
  private recommendationRequest?: Subscription;
  private catalogRequest?: Subscription;
  private trackRequest?: Subscription;
  private catalogPollTimer?: ReturnType<typeof setTimeout>;
  private catalogPollDue = false;
  private catalogPollActive = false;
  private urlState?: MusicUrlState;
  private urlSyncKey = '';
  private urlDebounce?: ReturnType<typeof setTimeout>;
  collectionBusy = false;
  listName = '';
  pendingTrack?: { ref: string; title: string };
  targetList = '';
  @ViewChild('choosePlaylist', { static: true }) private choosePlaylist!: ElementRef<HTMLDialogElement>;
  @ViewChild('coverDialog', { static: true }) private coverDialog!: ElementRef<HTMLDialogElement>;
  coverArtist = '';
  coverTitle = '';
  coverIsTrack = false;
  coverTarget: 'album' | 'track' = 'album';
  coverChoices?: MusicArtworkCandidate[];
  coverBusy = false;
  coverError = '';
  private coverAlbumId?: string;
  private readonly collectionRequests = new Subscription();
  private request?: Subscription;
  private radioRequest?: Subscription;
  private readonly onVisibilityChange = () => this.handleVisibilityChange();

  constructor(public music: MusicService, public player: MusicPlayerService, private route: ActivatedRoute,
              private router: Router, public login: LoginService) {}

  ngOnInit(): void {
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    this.load();
    this.loadCollection();
    this.collectionRequests.add(this.music.playlistsChanged$.subscribe(() => this.loadCollection()));
    this.collectionRequests.add(this.music.libraryChanged$.subscribe(() => this.load(true)));
    this.collectionRequests.add(this.route.queryParamMap.subscribe(params => {
      this.applyUrlState(parseMusicParams(params));
    }));
  }
  ngOnDestroy(): void {
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.stopCatalogPoll();
    clearTimeout(this.urlDebounce);
    this.youtubeMetadataRequest?.unsubscribe();
    this.youtubeRecommendationRequest?.unsubscribe();
    this.recommendationRequest?.unsubscribe();
    this.catalogRequest?.unsubscribe();
    this.trackRequest?.unsubscribe();
    this.radioRequest?.unsubscribe();
    this.request?.unsubscribe();
    this.collectionRequests.unsubscribe();
  }

  private applyUrlState(state: MusicUrlState): void {
    const key = musicStateKey(state);
    if (key === this.urlSyncKey) return;
    this.urlSyncKey = key;
    this.urlState = state;
    const previousView = this.view;
    const queryChanged = this.search !== state.q || this.artist !== state.filterArtist;
    this.view = state.view;
    this.search = state.q;
    this.artist = state.filterArtist;
    this.youtubeQuery = state.youtubeQuery;
    this.youtubeExclude = state.exclude;
    this.linkedTrack = state.track || undefined;
    this.selectedArtist = state.artist;
    this.selectedArtistData = this.findArtist(state.artist);
    this.applyAlbumState(state.album);
    this.applyFolderState(state.folder);
    this.applyListState(state.list);
    if (queryChanged && this.albums.length) this.filter();
    if (state.view === 'foryou' && previousView !== 'foryou') this.loadForYou();
    if (state.view === 'history' && previousView !== 'history') this.loadHistory();
    if (state.view === 'collection' && previousView !== 'collection') this.loadCollection();
  }

  private currentUrlState(): MusicUrlState {
    return {
      view: this.view,
      album: this.view === 'albums' ? (this.album?.id || '') : '',
      artist: this.view === 'artists' ? this.selectedArtist : '',
      folder: this.view === 'folders' ? this.folderPath.slice(1).map(folder => folder.name) : [],
      list: this.view === 'collection' ? (this.list?.id || '') : '',
      q: this.search,
      filterArtist: this.artist,
      track: this.view === 'albums' && this.album ? (this.linkedTrack || '') : '',
      youtubeQuery: this.view === 'youtube' ? this.youtubeQuery : '',
      exclude: this.view === 'youtube' ? this.youtubeExclude : ''
    };
  }

  private syncUrl(replace = false): void {
    clearTimeout(this.urlDebounce);
    this.urlDebounce = undefined;
    const state = this.currentUrlState();
    const query = buildMusicQuery(state);
    const key = musicQueryKey(query);
    this.urlState = parseMusicParams({ get: name => query[name] ?? null });
    if (key === this.urlSyncKey) return;
    this.urlSyncKey = key;
    void this.router.navigate([], { relativeTo: this.route, queryParams: query, replaceUrl: replace });
  }

  private scheduleSearchUrl(): void {
    clearTimeout(this.urlDebounce);
    this.urlDebounce = setTimeout(() => {
      this.urlDebounce = undefined;
      this.syncUrl(true);
    }, 250);
  }

  private applyLoadedUrlState(): void {
    const state = this.urlState;
    if (!state) return;
    this.applyAlbumState(state.album);
    this.applyFolderState(state.folder);
    this.applyListState(state.list);
  }

  private applyAlbumState(albumId: string): void {
    if (!albumId) {
      this.album = undefined;
      return;
    }
    if (!this.albums.length) return;
    this.album = this.albums.find(album => album.id === albumId);
  }

  private applyFolderState(names: string[]): void {
    const root = this.folderRoot;
    if (!root) return;
    this.setFolder(root, 0);
    for (const name of names) {
      const folder = this.folderPath.at(-1)?.folders.get(name);
      if (!folder) break;
      this.setFolder(folder);
    }
  }

  private applyListState(listId: string): void {
    if (!listId) {
      this.list = undefined;
      return;
    }
    const found = this.playlists.find(item => item.id === listId);
    if (found) this.openList(found, false);
    else this.list = undefined;
  }

  load(quiet = false): void {
    this.request?.unsubscribe();
    this.stopCatalogPoll();
    this.catalogRequest?.unsubscribe();
    this.trackRequest?.unsubscribe();
    if (!quiet) this.loading = true;
    this.error = '';
    this.denied = false;
    this.scanning = false;
    this.tracksError = '';
    this.tracksLoaded = false;
    this.tracksLoading = false;
    this.tracksLoadedCount = 0;
    this.fetchCatalog(true);
  }

  private fetchCatalog(initial: boolean): void {
    this.catalogPollActive = true;
    this.catalogRequest?.unsubscribe();
    this.catalogRequest = this.music.catalog({ summary: true }).subscribe({
      next: response => {
        this.catalogPollActive = false;
        this.loading = false;
        this.scanning = response.scanning;
        this.artworkProgress = response.artworkProgress ?? this.artworkProgress;
        const previous = new Map(this.albums.map(album => [album.id, album]));
        this.albums = response.albums.map(album => {
          const old = initial ? undefined : previous.get(album.id);
          return {
            ...album,
            tracks: old?.tracks?.length ? old.tracks : (album.tracks || []),
            trackCount: album.trackCount ?? old?.trackCount ?? album.tracks?.length ?? 0
          };
        });
        this.trackTotal = this.albums.reduce((total, album) => total + (album.trackCount ?? album.tracks.length), 0);
        this.rebuildLibrary();
        this.applyLoadedUrlState();
        this.filter(initial);
        if (!response.scanning) this.ensureTrackPages();
        if (response.scanning || response.artworkPending || response.artworkProgress?.active) this.scheduleCatalogPoll();
      },
      error: response => {
        this.catalogPollActive = false;
        if (!initial) return;
        this.loading = this.scanning = this.tracksLoading = false;
        this.denied = response.status === 403;
        this.error = response.error?.error || 'No se pudo cargar Música.';
      }
    });
  }

  private ensureTrackPages(): void {
    if (this.tracksLoading || this.tracksLoaded) return;
    if (!this.trackTotal || this.tracksLoadedCount >= this.trackTotal) {
      this.tracksLoaded = true;
      return;
    }
    this.loadTrackPage();
  }

  retryTracks(): void {
    this.tracksError = '';
    if (!this.tracksLoaded) {
      if (this.tracksLoadedCount >= this.trackTotal && this.trackTotal > 0) this.tracksLoaded = true;
      else this.loadTrackPage();
    }
  }

  private loadTrackPage(): void {
    if (this.tracksLoading) return;
    this.tracksLoading = true;
    this.tracksError = '';
    const offset = this.tracksLoadedCount;
    this.trackRequest?.unsubscribe();
    this.trackRequest = this.music.catalogTracks(offset, 300).subscribe({
      next: response => {
        this.tracksLoading = false;
        this.artworkProgress = response.artworkProgress ?? this.artworkProgress;
        this.mergeTracks(response.tracks);
        this.tracksLoadedCount = response.offset + response.tracks.length;
        this.trackTotal = Math.max(this.trackTotal, response.total);
        this.tracksLoaded = !response.hasMore;
        this.rebuildLibrary();
        this.applyLoadedUrlState();
        this.filter(false);
        if (!this.tracksLoaded) this.loadTrackPage();
        if (response.artworkProgress?.active) this.scheduleCatalogPoll();
      },
      error: () => {
        this.tracksLoading = false;
        this.tracksError = 'No se pudieron cargar todas las pistas de la biblioteca.';
      }
    });
  }

  private mergeTracks(tracks: MusicTrack[]): void {
    if (!tracks.length) return;
    const byId = new Map(this.albums.map(album => [album.id, { ...album, tracks: [...album.tracks] }]));
    for (const track of tracks) {
      if (!track.albumId) continue;
      const album = byId.get(track.albumId);
      if (!album || album.tracks.some(item => item.id === track.id)) continue;
      album.tracks.push(track);
    }
    this.albums = this.albums.map(album => byId.get(album.id) || album);
  }

  private rebuildLibrary(): void {
    this.libraryTracks = new Map(this.albums.flatMap(album => album.tracks.map(track => [track.id, track])));
    this.trackTotal = Math.max(this.trackTotal, this.libraryTracks.size);
    this.updateArtists();
    this.buildFolders();
  }

  private scheduleCatalogPoll(): void {
    this.catalogPollDue = true;
    if (this.catalogPollTimer !== undefined || document.hidden) return;
    this.catalogPollTimer = setTimeout(() => {
      this.catalogPollTimer = undefined;
      if (document.hidden || !this.catalogPollDue || this.catalogPollActive) return;
      this.catalogPollDue = false;
      this.fetchCatalog(false);
    }, 5000);
  }

  private stopCatalogPoll(): void {
    clearTimeout(this.catalogPollTimer);
    this.catalogPollTimer = undefined;
    this.catalogPollDue = false;
  }

  private handleVisibilityChange(): void {
    if (document.hidden) {
      clearTimeout(this.catalogPollTimer);
      this.catalogPollTimer = undefined;
      return;
    }
    if (this.catalogPollDue && !this.catalogPollActive) {
      this.catalogPollDue = false;
      this.fetchCatalog(false);
    }
  }

  private updateArtists(): void {
    this.artists = [...new Set(this.albums.map(album => album.artist))].sort((a, b) => this.folderOrder.compare(a, b));
    this.artistGroups = groupMusicArtists(this.albums, this.folderOrder);
    this.selectedArtistData = this.findArtist(this.selectedArtist);
  }

  private findArtist(name: string): MusicArtist | undefined {
    const key = normalizeMusicText(name);
    return key ? this.artistGroups.find(artist => artist.key === key) : undefined;
  }

  get filteredArtists(): MusicArtist[] {
    const query = normalizeMusicText(this.search);
    if (!query) return this.artistGroups;
    return this.artistGroups.filter(artist => {
      const haystack = [artist.name, ...artist.albums.map(album => album.title)].join(' ');
      return normalizeMusicText(haystack).includes(query);
    });
  }

  selectArtist(value: MusicArtist | string): void {
    const name = typeof value === 'string' ? value : value.name;
    const match = typeof value === 'string' ? this.findArtist(value) : value;
    this.view = 'artists';
    this.album = undefined;
    this.artistTrackLimit = 20;
    this.selectedArtist = match?.name || name;
    this.selectedArtistData = match;
    this.syncUrl();
  }

  closeArtist(): void {
    this.selectedArtist = '';
    this.selectedArtistData = undefined;
    this.syncUrl();
  }

  artistArtwork(artist: MusicArtist): MusicAlbum | undefined {
    const album = artist.artworkAlbum;
    return album?.hasArtwork ? album : undefined;
  }

  playArtist(artist: MusicArtist, shuffle = false): void {
    const tracks = [...artist.tracks];
    if (shuffle) {
      for (let i = tracks.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [tracks[i], tracks[j]] = [tracks[j], tracks[i]];
      }
    }
    if (!tracks.length) return;
    this.player.play({
      id: 'artist:' + artist.key, title: artist.name, artist: artist.name,
      hasArtwork: Boolean(artist.artworkAlbum?.hasArtwork), tracks
    });
  }

  playArtistTrack(artist: MusicArtist, track: MusicTrack): void {
    const tracks = artist.tracks;
    const index = tracks.findIndex(item => item.id === track.id);
    if (index < 0) return;
    this.player.play({
      id: 'artist:' + artist.key, title: artist.name, artist: artist.name,
      hasArtwork: Boolean(artist.artworkAlbum?.hasArtwork), tracks
    }, index);
  }

  startArtistRadio(artist: MusicArtist): void {
    const seed = artist.tracks[0];
    if (seed) this.startRadio(seed);
  }

  openAlbum(album: MusicAlbum): void {
    this.album = album;
    this.linkedTrack = undefined;
    this.view = 'albums';
    this.syncUrl();
  }

  closeAlbum(): void {
    this.album = undefined;
    this.linkedTrack = undefined;
    this.syncUrl();
  }

  setView(view: MusicView): void {
    if (view === 'foryou') {
      this.openForYou();
      return;
    }
    const changed = this.view !== view;
    this.view = view;
    if (view !== 'albums') this.album = undefined;
    if (view === 'collection') this.loadCollection();
    if (view === 'history' && (changed || !this.historyLoaded)) this.loadHistory();
    this.syncUrl();
  }

  onSearchChange(value: string): void {
    this.search = value;
    this.filter();
    this.scheduleSearchUrl();
  }

  onArtistFilterChange(value: string): void {
    this.artist = value;
    this.filter();
    this.syncUrl();
  }

  openCoverSearch(album: MusicAlbum): void {
    this.coverAlbumId = album.id;
    this.coverTarget = 'album';
    this.coverIsTrack = album.tracks.length === 1 && album.title === 'Sin álbum';
    const track = this.coverIsTrack ? album.tracks[0] : undefined;
    this.coverArtist = track?.artist || album.artist;
    this.coverTitle = track?.title || album.title;
    this.coverChoices = undefined;
    this.coverError = '';
    this.coverDialog.nativeElement.showModal();
  }

  openTrackCoverSearch(track: MusicTrack): void {
    this.coverAlbumId = track.id;
    this.coverTarget = 'track';
    this.coverIsTrack = true;
    this.coverArtist = track.artist || '';
    this.coverTitle = track.title;
    this.coverChoices = undefined;
    this.coverError = '';
    this.coverDialog.nativeElement.showModal();
  }

  searchCover(): void {
    const id = this.coverAlbumId;
    if (this.coverBusy || !id || !this.coverArtist.trim() || !this.coverTitle.trim()) return;
    this.coverBusy = true;
    this.coverError = '';
    this.collectionRequests.add(this.music.searchArtwork(id, this.coverArtist.trim(), this.coverTitle.trim(), this.coverIsTrack).subscribe({
      next: choices => { this.coverChoices = choices; this.coverBusy = false; },
      error: () => { this.coverError = 'No se pudo consultar MusicBrainz.'; this.coverBusy = false; }
    }));
  }

  chooseCover(choice: MusicArtworkCandidate): void {
    const id = this.coverAlbumId;
    if (this.coverBusy || !id) return;
    this.coverBusy = true;
    this.coverError = '';
    this.collectionRequests.add(this.music.selectArtwork(id, choice).subscribe({
      next: () => { this.coverBusy = false; this.coverDialog.nativeElement.close(); this.load(true); },
      error: response => {
        this.coverBusy = false;
        this.coverError = response.error?.message || 'No se pudo guardar la portada.';
      }
    }));
  }

  openForYou(): void {
    this.view = 'foryou';
    this.album = undefined;
    this.loadForYou();
    this.syncUrl();
  }

  refreshForYou(): void {
    this.loadForYou();
  }

  private loadForYou(): void {
    this.recommendationRequest?.unsubscribe();
    this.youtubeRecommendationRequest?.unsubscribe();
    this.youtubeMetadataRequest?.unsubscribe();
    this.youtubeRecommendations = [];
    this.youtubeMetadataPending.clear();
    this.youtubeRecommendationsLoading = false;
    this.youtubeRecommendationsError = '';
    this.youtubeRecommendationsReady = false;
    this.youtubeHasSeeds = false;
    this.recommendationsLoading = true;
    this.recommendationsError = '';
    const exclude = [...this.shownRecommendationIds];
    this.recommendationRequest = this.music.recommendations(exclude).subscribe({
      next: result => this.applyRecommendations(result.tracks, result.youtubeQueries, result.heardYoutubeIds, exclude.length > 0),
      error: () => {
        this.recommendationsLoading = false;
        this.recommendationsError = 'No se pudieron cargar las recomendaciones.';
      }
    });
  }

  private applyRecommendations(tracks: { id: string; reason: string }[], queries: string[], heardIds: string[],
                               retryWithoutExclude: boolean): void {
    let next = tracks.filter(item => !this.shownRecommendationIds.has(item.id));
    if (!next.length && !tracks.length && retryWithoutExclude) {
      // Everything was already shown; start a fresh cycle without exclusions.
      this.shownRecommendationIds.clear();
      this.recommendationRequest = this.music.recommendations().subscribe({
        next: fresh => {
          this.recommendations = fresh.tracks;
          fresh.tracks.forEach(item => this.shownRecommendationIds.add(item.id));
          this.recommendationsLoading = false;
          this.loadYoutubeRecommendations(fresh.youtubeQueries, fresh.heardYoutubeIds);
        },
        error: () => {
          this.recommendationsLoading = false;
          this.recommendationsError = 'No se pudieron cargar las recomendaciones.';
        }
      });
      return;
    }
    if (!next.length && tracks.length) {
      // The server only returned previously displayed suggestions; show them again once.
      this.shownRecommendationIds.clear();
      next = tracks;
    }
    this.recommendations = next;
    next.forEach(item => this.shownRecommendationIds.add(item.id));
    this.recommendationsLoading = false;
    this.loadYoutubeRecommendations(queries, heardIds);
  }

  private loadYoutubeRecommendations(queries: string[], heardIds: string[]): void {
    this.youtubeHasSeeds = queries.length > 0;
    this.youtubeRecommendationsReady = true;
    if (!queries.length) return;
    this.youtubeRecommendationsLoading = true;
    const heard = new Set(heardIds);
    const round = this.recommendationRound++;
    let failures = 0;
    this.youtubeRecommendationRequest = from(queries).pipe(
      mergeMap((q, index) => this.music.youtubeMusic({
        q: index % 2 ? (q + ' similar songs').slice(0, 100) : q, section: 'songs'
      }).pipe(
        catchError(() => { failures++; return of([]); }),
        map(tracks => ({ index, tracks }))
      ), 2),
      toArray()
    ).subscribe(results => {
      const batches = results.sort((a, b) => a.index - b.index).map(result => result.tracks);
      let picks = selectYoutubeDiscoveries(batches, [...heard, ...this.shownYoutubeIds], 12, round);
      if (!picks.length && this.shownYoutubeIds.size) {
        this.shownYoutubeIds.clear();
        picks = selectYoutubeDiscoveries(batches, [...heard], 12, round);
      }
      picks.forEach(track => this.shownYoutubeIds.add(track.id));
      this.youtubeRecommendations = picks
        .map(track => ({ ...track, source: 'youtube' as const, duration: track.duration ?? null }));
      this.youtubeMetadataPending = new Set(this.youtubeRecommendations.filter(track => !track.artist || !track.duration).map(track => track.id));
      if (this.youtubeMetadataPending.size) {
        this.youtubeMetadataRequest = this.music.hydrateYoutubeTracks(this.youtubeRecommendations).pipe(
          finalize(() => this.youtubeMetadataPending.clear())
        ).subscribe(metadataList => {
          for (const metadata of metadataList) {
            this.cacheYoutubeInfo(metadata);
            this.youtubeMetadataPending.delete(metadata.id);
            this.youtubeRecommendations = this.youtubeRecommendations.map(track => track.id === metadata.id
              ? {
                ...track,
                title: track.title || metadata.title || track.title,
                artist: track.artist || metadata.artist,
                duration: track.duration || metadata.duration
              } : track);
          }
        });
      }
      this.youtubeRecommendationsLoading = false;
      if (failures === queries.length) this.youtubeRecommendationsError = 'No se pudieron consultar las sugerencias de YouTube Music.';
    });
  }

  private cacheYoutubeInfo(metadata: YoutubeMetadata): void {
    if (!/^[\w-]{11}$/.test(metadata.id)) return;
    const previous = this.youtubeInfo.get(metadata.id);
    this.youtubeInfo.set(metadata.id, {
      id: metadata.id,
      title: metadata.title || previous?.title || '',
      artist: metadata.artist || previous?.artist || '',
      duration: metadata.duration ?? previous?.duration ?? null
    });
  }

  private ensureYoutubeMetadata(refs: string[]): void {
    const missing = [...new Set(refs.map(ref => youtubeIdFromRef(ref)).filter((id): id is string => !!id))]
      .filter(id => !this.youtubeInfo.has(id) && !this.pendingYoutubeIds.has(id));
    if (!missing.length) return;
    missing.forEach(id => this.pendingYoutubeIds.add(id));
    this.collectionRequests.add(this.music.youtubeMetadata(missing).pipe(
      finalize(() => missing.forEach(id => this.pendingYoutubeIds.delete(id)))
    ).subscribe(metadataList => {
      for (const metadata of metadataList) this.cacheYoutubeInfo(metadata);
    }));
  }

  entryFor(ref: string): ResolvedEntry {
    if (isYoutubeRef(ref)) {
      const id = youtubeIdFromRef(ref)!;
      const meta = this.youtubeInfo.get(id);
      const youtube: YoutubeQueueTrack = {
        source: 'youtube', id, title: meta?.title || 'Vídeo de YouTube',
        artist: meta?.artist || '', duration: meta?.duration ?? null
      };
      return { ref, title: youtube.title, artist: youtube.artist, duration: youtube.duration, youtube };
    }
    const local = this.libraryTracks.get(ref);
    if (local) return { ref, title: local.title, artist: local.artist, duration: local.duration, local };
    return { ref, title: 'Pista no disponible', artist: '', duration: null, unavailable: true };
  }

  readonly isYoutube = isYoutubeTrack;
  readonly skeletonRows = [0, 1, 2, 3, 4];

  get favoriteEntries(): ResolvedEntry[] {
    return [...this.favorites].map(ref => this.entryFor(ref));
  }

  isFavorite(track: MusicQueueTrack | MusicTrack | undefined): boolean {
    if (!track) return false;
    return this.favorites.has(trackRef(track as MusicQueueTrack));
  }

  removeFavorite(ref: string): void {
    this.collectionRequests.add(this.music.favorite(ref, false).subscribe({
      next: () => { this.favorites.delete(ref); },
      error: () => { this.collectionError = 'No se pudo actualizar el favorito.'; }
    }));
  }

  clearFilters(): void {
    this.search = '';
    this.artist = '';
    this.filter();
    this.syncUrl();
  }

  get listEntries(): ResolvedEntry[] {
    return this.list ? this.list.tracks.map(ref => this.entryFor(ref)) : [];
  }

  historyYoutubeTrack(entry: MusicYoutubeListeningEntry): YoutubeQueueTrack {
    const meta = this.youtubeInfo.get(entry.id);
    return {
      source: 'youtube', id: entry.id, title: meta?.title || 'YouTube Music',
      artist: entry.artist || meta?.artist || '', duration: meta?.duration ?? null
    };
  }

  playYoutubeTrack(track: YoutubeQueueTrack): void {
    this.cacheYoutubeInfo({ id: track.id, title: track.title, artist: track.artist, duration: track.duration });
    this.player.playYoutube(track);
  }

  addYoutubeTrack(track: YoutubeQueueTrack): void {
    this.cacheYoutubeInfo({ id: track.id, title: track.title, artist: track.artist, duration: track.duration });
    this.addToQueueTrack(track);
  }

  private addToQueueTrack(track: MusicQueueTrack): void {
    this.player.add(track);
    this.queueStatus = 'Pista añadida a la cola: ' + track.title;
  }

  startYoutubeRadio(track: YoutubeQueueTrack): void {
    this.radioRequest?.unsubscribe();
    this.cacheYoutubeInfo({ id: track.id, title: track.title, artist: track.artist, duration: track.duration });
    const query = (track.artist ? track.artist + ' radio' : track.title).slice(0, 100).trim();
    if (query.length < 2) {
      this.player.playYoutube(track);
      return;
    }
    this.queueStatus = 'Buscando radio en YouTube Music…';
    const seedTitle = radioTitle(track.title);
    this.radioRequest = this.music.youtubeMusic({ q: query, section: 'songs' }).pipe(
      timeout(16_000),
      catchError(() => of([])),
      finalize(() => {
        if (this.queueStatus === 'Buscando radio en YouTube Music…') this.queueStatus = '';
      })
    ).subscribe(results => {
      const seenIds = new Set([track.id]);
      const seenTitles = new Set(seedTitle ? [seedTitle] : []);
      const remote: YoutubeQueueTrack[] = [];
      for (const item of results) {
        const title = radioTitle(item.title);
        if (!/^[\w-]{11}$/.test(item.id) || !title || seenIds.has(item.id) || seenTitles.has(title) ||
            !radioSong({ title: item.title, duration: item.duration ?? null })) continue;
        seenIds.add(item.id);
        seenTitles.add(title);
        remote.push({ ...item, duration: item.duration ?? null, source: 'youtube' });
      }
      const queue = this.player.rankRadio([track, ...remote]).slice(0, 30);
      if (queue.length > 1) {
        this.player.playRadio(queue);
        this.queueStatus = 'Radio de YouTube iniciada: ' + track.title;
      } else {
        this.player.playYoutube(track);
        this.queueStatus = 'No encontré más canciones similares; reproduciendo la pista.';
      }
    });
  }

  importYoutubeTrack(track: YoutubeQueueTrack): void {
    const query = [track.title, track.artist].filter(Boolean).join(' ').slice(0, 100).trim();
    this.youtubeExclude = track.id;
    this.youtubeQuery = query.length >= 2 ? query : '';
    this.setView('youtube');
  }

  isCurrentTrack(track: MusicQueueTrack | MusicTrack | undefined): boolean {
    const queue = this.player.queue;
    const current = queue?.tracks[queue.index];
    if (!current || !track) return false;
    const currentYoutube = isYoutubeTrack(current);
    const candidateYoutube = 'source' in track && track.source === 'youtube';
    return currentYoutube === candidateYoutube && track.id === current.id;
  }

  playRecommendations(index: number): void {
    const tracks = this.resolveTracks(this.recommendations.map(item => item.id));
    const selected = this.libraryTracks.get(this.recommendations[index]?.id);
    const position = selected ? tracks.findIndex(track => track.id === selected.id) : -1;
    if (position >= 0) this.player.play({ id: 'foryou', title: 'Para ti', artist: '', hasArtwork: false, tracks }, position);
  }

  playFavorites(index = 0): void {
    const entries = this.favoriteEntries;
    const queue: MusicQueueTrack[] = [];
    let position = 0;
    entries.forEach((entry, entryIndex) => {
      const track = entry.local || entry.youtube;
      if (!track) return;
      if (entryIndex < index) position++;
      queue.push(track);
    });
    if (!queue.length) return;
    const selected = entries[index];
    const selectedTrack = selected?.local || selected?.youtube;
    if (selectedTrack) position = Math.max(0, queue.indexOf(selectedTrack as MusicQueueTrack));
    this.player.play({
      id: 'favorites', title: 'Favoritos', artist: '', hasArtwork: false, tracks: queue
    }, Math.max(0, Math.min(position, queue.length - 1)));
  }

  get recentLocalTracks(): RecentTrack[] {
    return this.historyLocal.flatMap(entry => {
      const track = this.libraryTracks.get(entry.id);
      return track ? [{ track, plays: entry.plays, lastPlayed: entry.lastPlayed }] : [];
    });
  }

  loadHistory(): void {
    this.historyLoading = true;
    this.historyError = '';
    this.collectionRequests.add(this.music.history().subscribe({
      next: data => {
        this.historyLocal = data.local || [];
        this.historyYoutube = data.youtube || [];
        this.historyLoading = false;
        this.historyLoaded = true;
      },
      error: () => {
        this.historyLoading = false;
        this.historyError = 'No se pudo cargar el historial.';
      }
    }));
  }

  playHistory(index: number): void {
    const entries = this.recentLocalTracks;
    const picked = entries[index];
    if (!picked) return;
    this.player.play({
      id: 'history', title: 'Escuchado recientemente', artist: '', hasArtwork: false,
      tracks: entries.map(item => item.track)
    }, index);
  }

  playHistoryYoutube(entry: MusicYoutubeListeningEntry): void {
    this.player.playYoutube(this.historyYoutubeTrack(entry));
  }

  loadCollection(): void {
    this.collectionRequests.add(this.music.collection().subscribe({
      next: data => {
        this.favorites = new Set(data.favorites);
        this.playlists = data.playlists;
        this.ensureYoutubeMetadata([...data.favorites, ...data.playlists.flatMap(item => item.tracks)]);
        if (this.list) {
          const updated = this.playlists.find(item => item.id === this.list?.id);
          this.list = updated;
          if (updated) this.listName = updated.name;
        }
        if (this.urlState?.list) this.applyListState(this.urlState.list);
      },
      error: () => { this.collectionError = 'No se pudieron cargar las listas y favoritos.'; }
    }));
  }

  toggleFavorite(track: MusicQueueTrack): void {
    const ref = trackRef(track);
    const favorite = !this.favorites.has(ref);
    if (favorite && isYoutubeTrack(track)) {
      this.cacheYoutubeInfo({ id: track.id, title: track.title, artist: track.artist, duration: track.duration });
    }
    this.collectionRequests.add(this.music.favorite(ref, favorite).subscribe({
      next: () => { if (favorite) this.favorites.add(ref); else this.favorites.delete(ref); },
      error: () => { this.collectionError = 'No se pudo actualizar el favorito.'; }
    }));
  }

  playCollection(name: string, ids: string[], startIndex = 0): void {
    const entries = ids.map(ref => this.entryFor(ref));
    const queue: MusicQueueTrack[] = [];
    let position = 0;
    entries.forEach((entry, index) => {
      const track = entry.local || entry.youtube;
      if (!track) return;
      if (index < startIndex) position++;
      queue.push(track);
    });
    if (!queue.length) return;
    const selected = entries[startIndex];
    const selectedTrack = selected?.local || selected?.youtube;
    if (selectedTrack) position = Math.max(0, queue.indexOf(selectedTrack as MusicQueueTrack));
    this.player.play({ id: name, title: name, artist: '', hasArtwork: false, tracks: queue }, Math.max(0, position));
  }

  collectionDuration(ids: string[]): string {
    let total = 0;
    for (const id of ids) {
      const entry = this.entryFor(id);
      const seconds = entry.local?.duration ?? entry.youtube?.duration;
      if (seconds) total += seconds;
    }
    return this.formatTotalDuration(total);
  }

  tracksDuration(tracks: MusicTrack[]): string {
    let total = 0;
    for (const track of tracks) {
      if (track.duration) total += track.duration;
    }
    return this.formatTotalDuration(total);
  }

  private formatTotalDuration(total: number): string {
    if (!total) return '';
    const minutes = Math.round(total / 60);
    const hours = Math.floor(minutes / 60);
    return hours ? hours + ' h ' + (minutes % 60) + ' min' : minutes + ' min';
  }

  playedLabel(iso: string): string {
    const time = new Date(iso).getTime();
    if (Number.isNaN(time)) return '';
    const minutes = Math.max(0, Math.round((Date.now() - time) / 60_000));
    if (minutes < 1) return 'ahora mismo';
    if (minutes < 60) return 'hace ' + minutes + ' min';
    const hours = Math.round(minutes / 60);
    if (hours < 24) return 'hace ' + hours + ' h';
    const days = Math.round(hours / 24);
    if (days < 7) return 'hace ' + days + (days === 1 ? ' día' : ' días');
    return new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short' }).format(new Date(time));
  }

  trackLabel(id: string): string {
    const entry = this.entryFor(id);
    return entry.local?.title || entry.youtube?.title || 'Pista no disponible';
  }

  openList(list: MusicPlaylist, sync = true): void {
    this.list = list;
    this.listName = list.name;
    if (sync) this.syncUrl();
  }

  createList(): void {
    const name = this.newListName.trim();
    if (!name || this.collectionBusy) return;
    this.collectionBusy = true;
    this.collectionError = '';
    this.collectionRequests.add(this.music.savePlaylist('new', name, []).subscribe({
      next: created => {
        this.playlists = [...this.playlists, created];
        this.newListName = '';
        this.collectionBusy = false;
        this.openList(created);
      },
      error: () => { this.collectionBusy = false; this.collectionError = 'No se pudo crear la lista.'; }
    }));
  }

  deleteList(list: MusicPlaylist): void {
    if (this.collectionBusy) return;
    if (!window.confirm('¿Eliminar la lista «' + list.name + '»?')) return;
    this.collectionBusy = true;
    this.collectionError = '';
    this.collectionRequests.add(this.music.deletePlaylist(list.id).subscribe({
      next: () => {
        this.playlists = this.playlists.filter(item => item.id !== list.id);
        if (this.list?.id === list.id) {
          this.list = undefined;
          this.listName = '';
        }
        this.collectionBusy = false;
        this.syncUrl();
      },
      error: () => { this.collectionBusy = false; this.collectionError = 'No se pudo eliminar la lista.'; }
    }));
  }

  chooseList(track: MusicQueueTrack): void {
    if (isYoutubeTrack(track)) {
      this.cacheYoutubeInfo({ id: track.id, title: track.title, artist: track.artist, duration: track.duration });
    }
    this.pendingTrack = { ref: trackRef(track), title: track.title };
    this.targetList = '';
    this.loadCollection();
    this.choosePlaylist.nativeElement.showModal();
  }

  addToList(): void {
    const list = this.playlists.find(item => item.id === this.targetList);
    if (list && this.pendingTrack) {
      this.updateList(list, list.name, [...list.tracks, this.pendingTrack.ref], () => this.choosePlaylist.nativeElement.close());
    }
  }

  renameList(): void {
    if (this.list && this.listName.trim()) this.updateList(this.list, this.listName, this.list.tracks);
  }

  removeTrack(index: number): void {
    if (this.list) this.updateList(this.list, this.list.name, this.list.tracks.filter((_, position) => position !== index));
  }

  moveTrack(index: number, direction: -1 | 1): void {
    const list = this.list;
    const target = index + direction;
    if (!list || target < 0 || target >= list.tracks.length || this.collectionBusy) return;
    const tracks = [...list.tracks];
    [tracks[index], tracks[target]] = [tracks[target], tracks[index]];
    this.updateList(list, list.name, tracks);
  }

  private updateList(list: MusicPlaylist, name: string, tracks: string[], done?: () => void): void {
    if (this.collectionBusy) return;
    this.collectionBusy = true;
    this.collectionError = '';
    this.collectionRequests.add(this.music.savePlaylist(list.id, name, tracks).subscribe({
      next: updated => {
        this.playlists = this.playlists.map(item => item.id === updated.id ? updated : item);
        if (this.list?.id === updated.id) this.openList(updated, false);
        this.collectionBusy = false;
        done?.();
      },
      error: () => { this.collectionBusy = false; this.collectionError = 'No se pudo guardar la lista.'; }
    }));
  }

  private resolveTracks(ids: string[]): MusicTrack[] {
    return ids.flatMap(id => {
      const track = this.libraryTracks.get(id);
      return track ? [track] : [];
    });
  }

  get subfolders(): MusicFolder[] {
    const current = this.folderPath.at(-1);
    return [...(current?.folders.values() || [])].sort((a, b) => this.folderOrder.compare(a.name, b.name));
  }

  openFolder(folder: MusicFolder, depth = this.folderPath.length): void {
    this.setFolder(folder, depth);
    this.syncUrl();
  }

  private setFolder(folder: MusicFolder, depth = this.folderPath.length): void {
    this.folderPath = [...this.folderPath.slice(0, depth), folder];
    const tracks = [...folder.tracks].sort((a, b) => this.folderOrder.compare(a.filename || a.title, b.filename || b.title));
    this.folderQueue = {
      id: JSON.stringify(this.folderPath.map(item => item.name)), title: folder.name,
      artist: '', hasArtwork: false, tracks
    };
  }

  private buildFolders(): void {
    const root: MusicFolder = { name: 'Música', folders: new Map(), tracks: [] };
    for (const album of this.albums) {
      for (const track of album.tracks) {
        let parent = root;
        for (const name of track.folders || []) {
          let folder = parent.folders.get(name);
          if (!folder) {
            folder = { name, folders: new Map(), tracks: [] };
            parent.folders.set(name, folder);
          }
          folder.artworkId ??= track.artworkId;
          parent = folder;
        }
        parent.tracks.push(track);
      }
    }
    this.folderRoot = root;
    this.setFolder(root, 0);
  }

  filter(resetLimits = true): void {
    const query = normalizeMusicText(this.search);
    if (resetLimits) {
      this.resultsLimit = 36;
      this.trackLimit = 20;
    }
    this.trackResults = [];
    this.results = this.albums.filter(album => {
      if (this.artist && album.artist !== this.artist) return false;
      if (!query) return true;
      let trackMatched = false;
      album.tracks.forEach((track, index) => {
        if (!normalizeMusicText(track.title + ' ' + track.artist).includes(query)) return;
        this.trackResults.push({ album, track, index });
        trackMatched = true;
      });
      return trackMatched || normalizeMusicText(album.title + ' ' + album.artist).includes(query);
    });
  }

  startRadio(seed: MusicTrack, mixed = false): void {
    this.radioRequest?.unsubscribe();
    const source = this.player.radioSource;
    mixed ||= source !== 'library';
    const album = this.albums.find(item => item.tracks.some(track => track.id === seed.id));
    if (!album) return;
    const library = this.albums.flatMap(item => item.tracks);
    const seenTitles = new Set([radioTitle(seed.title)]);
    const tracks = [seed];
    for (const track of localRadioGroups(seed, album.tracks, library).flatMap(group => this.player.rankRadio(group))) {
      const title = radioTitle(track.title);
      if (!title || seenTitles.has(title)) continue;
      seenTitles.add(title);
      tracks.push(track);
      if (tracks.length === 30) break;
    }
    const play = (remote: YoutubeQueueTrack[]) => {
      const queue: MusicQueueTrack[] = [seed];
      const remoteTracks = this.player.rankRadio(remote).slice(0, 15);
      let localIndex = 1;
      let remoteIndex = 0;
      while (queue.length < 30 && (localIndex < tracks.length || remoteIndex < remoteTracks.length)) {
        if (remoteTracks[remoteIndex]) queue.push(remoteTracks[remoteIndex++]);
        if (source === 'youtube' && queue.length < 30 && remoteTracks[remoteIndex]) queue.push(remoteTracks[remoteIndex++]);
        if (queue.length < 30 && tracks[localIndex]) queue.push(tracks[localIndex++]);
      }
      this.player.playRadio(queue.slice(0, 30));
      this.queueStatus = remoteTracks.length ? 'Radio mixta iniciada: ' + seed.title
        : mixed && tracks.length > 1 ? 'No encontré coincidencias en YouTube Music. Radio de la biblioteca iniciada.'
        : tracks.length > 1 ? 'Radio iniciada: ' + seed.title : 'No hay más pistas relacionadas en la biblioteca.';
    };
    const discovery = mixed ? youtubeRadio(seed) : undefined;
    if (!discovery || discovery.query.length < 2) {
      play([]);
      return;
    }
    const seenIds = new Set<string>();
    this.queueStatus = 'Buscando canciones en YouTube Music…';
    this.radioRequest = this.music.youtubeMusic({ q: discovery.query, section: 'songs' }).pipe(
      timeout(16_000),
      catchError(() => of([])),
      takeUntil(this.player.current$.pipe(skip(1))),
      finalize(() => {
        if (this.queueStatus === 'Buscando canciones en YouTube Music…') this.queueStatus = '';
      })
    ).subscribe(results => {
      const remote: YoutubeQueueTrack[] = [];
      for (const track of results) {
        const title = radioTitle(track.title);
        if (!/^[\w-]{11}$/.test(track.id) || !title || seenIds.has(track.id) || seenTitles.has(title) ||
            !discovery.matches(track) || !radioSong({ ...track, duration: track.duration ?? null })) continue;
        seenTitles.add(title);
        seenIds.add(track.id);
        remote.push({ ...track, duration: track.duration ?? null, source: 'youtube' });
      }
      play(remote);
    });
  }

  addTrack(track: MusicQueueTrack | MusicTrack | undefined): void {
    if (!track) return;
    if (isYoutubeTrack(track as MusicQueueTrack)) this.addYoutubeTrack(track as YoutubeQueueTrack);
    else this.addToQueueTrack(track);
  }

  startTrackRadio(track: MusicQueueTrack | MusicTrack | undefined): void {
    if (!track) return;
    if (isYoutubeTrack(track as MusicQueueTrack)) this.startYoutubeRadio(track as YoutubeQueueTrack);
    else this.startRadio(track as MusicTrack);
  }

  duration(seconds: number | null): string {
    if (seconds === null) return '—';
    const total = Math.floor(seconds);
    return Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0');
  }
}
