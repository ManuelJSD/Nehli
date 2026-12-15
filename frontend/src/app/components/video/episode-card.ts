import { catchError, defer, forkJoin, map, of, shareReplay, Subscription, switchMap, timeout } from 'rxjs';
import { displayName } from '../../interfaces/display-name';
import type { MalService } from '../../services/mal.service';
import { exactTraktMatch, traktEpisode, traktKind, traktQuery, watchedOnTrakt, type TraktService } from '../../services/trakt.service';
import type { VideoService } from '../../services/video.service';
import { SeekPreviewImage } from './seek-preview-image';
import type { TreeNode } from './episode-tree';

interface EpisodeDetails {
  number?: string;
  title?: string;
  overview?: string;
  tracking?: { provider: string; watched: boolean };
}

export class EpisodeCard {
  node?: TreeNode;
  details?: EpisodeDetails;
  loading = false;
  readonly preview: SeekPreviewImage;
  private request?: Subscription;
  private readonly show;

  constructor(
    video: VideoService,
    private readonly trakt: TraktService,
    private readonly mal: MalService,
    private readonly category: string,
    private readonly series: string
  ) {
    this.preview = new SeekPreviewImage((path, time) => video.getSeekPreview(path, time).pipe(
      catchError(error => time > 0 && error.status === 400 ? video.getSeekPreview(path, 0) : of(null))
    ));
    const name = displayName(series).replace(/\s+S\d{1,2}$/i, '');
    this.show = defer(() => {
      const match = trakt.matches.get(series);
      return match?.type === 'show' ? of(match) : trakt.search('show', traktQuery(name)).pipe(
        map(results => exactTraktMatch(results, name))
      );
    }).pipe(shareReplay({ bufferSize: 1, refCount: true }));
  }

  toggle(node: TreeNode): void {
    const alreadyOpen = node === this.node;
    this.close();
    if (alreadyOpen || !node.data) return;
    this.node = node;
    this.preview.show(node.data.relPath, 10, Infinity);
    this.loading = true;
    this.request = this.lookup(node.data.name, node.data.relPath).pipe(
      timeout(8500), catchError(() => of(undefined))
    ).subscribe(details => {
      this.details = details;
      this.loading = false;
    });
  }

  close(): void {
    this.request?.unsubscribe();
    this.preview.clear();
    this.node = this.details = undefined;
    this.loading = false;
  }

  private lookup(name: string, path: string) {
    if (this.category.toLocaleLowerCase('es') === 'anime') {
      return this.mal.playbackEpisodeDetails({ category: this.category, title: this.series, path }).pipe(
        map((episode): EpisodeDetails | undefined => episode ? {
          number: 'Episodio ' + episode.number,
          ...(episode.watched !== null && { tracking: { provider: 'MyAnimeList', watched: episode.watched } })
        } : undefined)
      );
    }
    const episode = traktKind(this.category) === 'show' ? traktEpisode(name, path) : undefined;
    if (!episode) return of(undefined);
    const number = 'T' + episode.season + ' · E' + episode.episode;
    return this.show.pipe(switchMap(show => {
      if (!show) return of<EpisodeDetails>({ number });
      return forkJoin({
        details: this.trakt.episodeDetails(show.id, episode).pipe(catchError(() => of(null))),
        personal: this.trakt.status().pipe(
          switchMap(({ connected }) => connected ? this.trakt.personal(show, true) : of(null)),
          catchError(() => of(null))
        )
      }).pipe(map(({ details, personal }): EpisodeDetails => ({
        number,
        ...details,
        ...(personal && { tracking: { provider: 'Trakt', watched: watchedOnTrakt(personal, episode) } })
      })));
    }));
  }
}
