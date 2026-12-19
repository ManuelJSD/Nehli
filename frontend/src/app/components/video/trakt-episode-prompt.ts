import { catchError, map, of, switchMap, timeout } from 'rxjs';
import { displayName } from '../../interfaces/display-name';
import { exactTraktMatch, traktQuery, watchedOnTrakt } from '../../services/trakt.service';
import type { TraktEpisode, TraktService, TraktTitle } from '../../services/trakt.service';

export interface TraktEpisodePrompt {
  title: TraktTitle;
  episode: TraktEpisode;
}

export interface TraktWatchedItem {
  title: TraktTitle;
  episode?: TraktEpisode;
}

export function findUnwatchedTraktItem(
  trakt: Pick<TraktService, 'matches' | 'status' | 'search' | 'personal'>,
  series: string,
  episode?: TraktEpisode,
  safe = true
) {
  const name = displayName(series).replace(/\s+S\d{1,2}$/i, '');
  const selected = trakt.matches.get(series);
  const type = episode ? 'show' : 'movie';
  const lookup = trakt.status().pipe(
    switchMap(({ connected }) => {
      if (!connected) return of(undefined);
      if (selected?.type === type) return of(selected);
      return trakt.search(type, traktQuery(name)).pipe(map(results => exactTraktMatch(results, name)));
    }),
    switchMap(title => {
      if (!title) return of(undefined);
      return trakt.personal(title, true).pipe(map((personal): TraktWatchedItem | undefined => {
        if (episode) return watchedOnTrakt(personal, episode) ? undefined : { title, episode };
        return personal.watched ? undefined : { title };
      }));
    }),
    timeout({ first: 8000 })
  );
  return safe ? lookup.pipe(catchError(() => of(undefined))) : lookup;
}

export function findUnwatchedTraktEpisode(
  trakt: Pick<TraktService, 'matches' | 'status' | 'search' | 'personal'>,
  series: string,
  episode: TraktEpisode
) {
  return findUnwatchedTraktItem(trakt, series, episode).pipe(
    map(item => item?.episode ? { title: item.title, episode: item.episode } : undefined)
  );
}
