import { ActivatedRoute } from '@angular/router';
import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { catchError, exhaustMap, finalize, from, map, mergeMap, of, skip, Subscription, takeUntil, takeWhile, timeout, timer, toArray } from 'rxjs';
import { MusicAlbum, MusicArtworkCandidate, MusicPlaylist, MusicService, MusicTrack } from '../../services/music.service';
import { localRadioGroups, radioSong, radioTitle, youtubeRadio } from './music-radio';
import { selectYoutubeDiscoveries } from './music-discovery';
import { LoginService } from '../../services/login.service';
import { MusicPlayerService, MusicQueueTrack, YoutubeQueueTrack } from '../../services/music-player.service';

interface MusicFolder {
  name: string;
  artworkId?: string;
  folders: Map<string, MusicFolder>;
  tracks: MusicTrack[];
}

@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
  selector: 'app-music',
  templateUrl: './music.component.html',
  styleUrls: ['./music.component.css']
})
export class MusicComponent implements OnInit, OnDestroy {
  albums: MusicAlbum[] = [];
  artists: string[] = [];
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
  view: 'albums' | 'folders' | 'collection' | 'youtube' | 'foryou' = 'albums';
  folderPath: MusicFolder[] = [];
  folderQueue?: MusicAlbum;
  private readonly folderOrder = new Intl.Collator('es', { numeric: true, sensitivity: 'base' });
  loading = true;
  scanning = false;
  error = '';
  denied = false;
  queueStatus = '';
  favorites = new Set<string>();
  playlists: MusicPlaylist[] = [];
  list?: MusicPlaylist;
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
  private recommendationRound = 0;
  private youtubeRecommendationRequest?: Subscription;
  private youtubeMetadataRequest?: Subscription;
  private recommendationRequest?: Subscription;
  collectionBusy = false;
  listName = '';
  pendingTrack?: MusicTrack;
  targetList = '';
  @ViewChild('choosePlaylist', { static: true }) private choosePlaylist!: ElementRef<HTMLDialogElement>;
  @ViewChild('coverDialog', { static: true }) private coverDialog!: ElementRef<HTMLDialogElement>;
  coverArtist = '';
  coverTitle = '';
  coverIsTrack = false;
  coverChoices?: MusicArtworkCandidate[];
  coverBusy = false;
  coverError = '';
  private coverAlbumId?: string;
  private readonly collectionRequests = new Subscription();
  private request?: Subscription;
  private radioRequest?: Subscription;

  constructor(public music: MusicService, public player: MusicPlayerService, private route: ActivatedRoute,
              public login: LoginService) {}

  ngOnInit(): void {
    this.load();
    this.loadCollection();
    this.collectionRequests.add(this.route.queryParamMap.subscribe(params => {
      const query = (params.get('youtubeQuery') || '').trim().slice(0, 100);
      this.youtubeQuery = query.length >= 2 ? query : '';
      this.youtubeExclude = params.get('exclude') || '';
      if (this.youtubeQuery) this.view = 'youtube';
    }));
  }
  ngOnDestroy(): void { this.youtubeMetadataRequest?.unsubscribe(); this.youtubeRecommendationRequest?.unsubscribe(); this.recommendationRequest?.unsubscribe(); this.radioRequest?.unsubscribe(); this.request?.unsubscribe(); this.collectionRequests.unsubscribe(); }

  load(quiet = false): void {
    this.request?.unsubscribe();
    this.loading = !quiet;
    this.error = '';
    this.denied = false;
    let first = true;
    this.request = timer(0, 5000).pipe(
      exhaustMap(() => this.music.catalog()),
      takeWhile(response => response.scanning || response.artworkPending === true, true)
    ).subscribe({
      next: response => {
        this.loading = false;
        this.scanning = response.scanning;
        this.albums = response.albums.map(album => ({
          ...album,
          tracks: album.tracks.map(track => ({ ...track, artworkId: track.artworkId ?? (album.hasArtwork ? album.id : undefined) }))
        }));
        this.libraryTracks = new Map(this.albums.flatMap(album => album.tracks.map(track => [track.id, track])));
        this.buildFolders();
        const params = this.route.snapshot.queryParamMap;
        const albumId = this.album?.id || (first ? params.get('album') : undefined);
        if (albumId) this.album = this.albums.find(album => album.id === albumId);
        this.linkedTrack = params.get('track') || undefined;
        this.artists = Array.from(new Set(this.albums.map(album => album.artist)));
        this.filter(first && !quiet);
        first = false;
      },
      error: response => {
        this.loading = this.scanning = false;
        this.denied = response.status === 403;
        this.error = response.error?.error || 'No se pudo cargar Música.';
      }
    });
  }

  openCoverSearch(album: MusicAlbum): void {
    this.coverAlbumId = album.id;
    this.coverIsTrack = album.tracks.length === 1 && album.title === 'Sin álbum';
    const track = this.coverIsTrack ? album.tracks[0] : undefined;
    this.coverArtist = track?.artist || album.artist;
    this.coverTitle = track?.title || album.title;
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
    this.recommendationRequest = this.music.recommendations().subscribe({
      next: result => {
        this.recommendations = result.tracks;
        this.recommendationsLoading = false;
        this.loadYoutubeRecommendations(result.youtubeQueries, result.heardYoutubeIds);
      },
      error: () => {
        this.recommendationsLoading = false;
        this.recommendationsError = 'No se pudieron cargar las recomendaciones.';
      }
    });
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
      this.youtubeRecommendations = selectYoutubeDiscoveries(batches, [...heard], 12, round)
        .map(track => ({ ...track, source: 'youtube' as const, duration: track.duration ?? null }));
      this.youtubeMetadataRequest?.unsubscribe();
      this.youtubeMetadataPending = new Set(this.youtubeRecommendations.filter(track => !track.artist || !track.duration).map(track => track.id));
      this.youtubeMetadataRequest = this.music.hydrateYoutubeTracks(this.youtubeRecommendations).subscribe(metadata => {
        this.youtubeMetadataPending.delete(metadata.id);
        this.youtubeRecommendations = this.youtubeRecommendations.map(track => track.id === metadata.id
          ? { ...track, artist: track.artist || metadata.artist, duration: track.duration || metadata.duration } : track);
      });
      this.youtubeRecommendationsLoading = false;
      if (failures === queries.length) this.youtubeRecommendationsError = 'No se pudieron consultar las sugerencias de YouTube Music.';
    });
  }

  playRecommendations(index: number): void {
    const tracks = this.resolveTracks(this.recommendations.map(item => item.id));
    const selected = this.libraryTracks.get(this.recommendations[index]?.id);
    const position = selected ? tracks.findIndex(track => track.id === selected.id) : -1;
    if (position >= 0) this.player.play({ id: 'foryou', title: 'Para ti', artist: '', hasArtwork: false, tracks }, position);
  }
  get favoriteTracks(): MusicTrack[] { return this.resolveTracks([...this.favorites]); }

  loadCollection(): void {
    this.collectionRequests.add(this.music.collection().subscribe({
      next: data => { this.favorites = new Set(data.favorites); this.playlists = data.playlists; },
      error: () => { this.collectionError = 'No se pudieron cargar las listas y favoritos.'; }
    }));
  }

  toggleFavorite(track: MusicTrack): void {
    const favorite = !this.favorites.has(track.id);
    this.collectionRequests.add(this.music.favorite(track.id, favorite).subscribe({
      next: () => { if (favorite) this.favorites.add(track.id); else this.favorites.delete(track.id); },
      error: () => { this.collectionError = 'No se pudo actualizar el favorito.'; }
    }));
  }

  playCollection(name: string, ids: string[]): void {
    this.player.play({ id: name, title: name, artist: '', hasArtwork: false, tracks: this.resolveTracks(ids) });
  }

  trackLabel(id: string): string { return this.libraryTracks.get(id)?.title || 'Pista no disponible'; }

  openList(list: MusicPlaylist): void { this.list = list; this.listName = list.name; }

  chooseList(track: MusicTrack): void {
    this.pendingTrack = track;
    this.targetList = '';
    this.loadCollection();
    this.choosePlaylist.nativeElement.showModal();
  }

  addToList(): void {
    const list = this.playlists.find(item => item.id === this.targetList);
    if (list && this.pendingTrack) {
      this.updateList(list, list.name, [...list.tracks, this.pendingTrack.id], () => this.choosePlaylist.nativeElement.close());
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
        if (this.list?.id === updated.id) this.openList(updated);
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
    this.folderPath = [...this.folderPath.slice(0, depth), folder];
    const tracks = [...folder.tracks].sort((a, b) => this.folderOrder.compare(a.filename || a.title, b.filename || b.title));
    this.folderQueue = {
      id: JSON.stringify(this.folderPath.map(item => item.name)), title: folder.name,
      artist: '', hasArtwork: false, tracks
    };
  }

  private buildFolders(): void {
    const previous = this.folderPath.slice(1).map(folder => folder.name);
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
    this.openFolder(root, 0);
    for (const name of previous) {
      const folder = this.folderPath.at(-1)?.folders.get(name);
      if (!folder) break;
      this.openFolder(folder);
    }
  }

  filter(resetLimits = true): void {
    const query = this.normalize(this.search);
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
        if (!this.normalize(track.title + ' ' + track.artist).includes(query)) return;
        this.trackResults.push({ album, track, index });
        trackMatched = true;
      });
      return trackMatched || this.normalize(album.title + ' ' + album.artist).includes(query);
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

  addTrack(track: MusicTrack): void {
    this.player.add(track);
    this.queueStatus = 'Pista añadida a la cola: ' + track.title;
  }

  duration(seconds: number | null): string {
    if (seconds === null) return '—';
    const total = Math.floor(seconds);
    return Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0');
  }

  private normalize(value: string): string {
    return value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  }
}
