import { catchError, map, of, switchMap, timeout } from 'rxjs';
import { displayName } from '../../interfaces/display-name';
import { exactTraktMatch, traktQuery, watchedOnTrakt } from '../../services/trakt.service';
import type { TraktEpisode, TraktService, TraktTitle } from '../../services/trakt.service';

export interface TraktEpisodePrompt {
  title: TraktTitle;
  episode: TraktEpisode;
}

export function findUnwatchedTraktEpisode(
  trakt: Pick<TraktService, 'matches' | 'status' | 'search' | 'personal'>,
  series: string,
  episode: TraktEpisode
) {
  const name = displayName(series).replace(/\s+S\d{1,2}$/i, '');
  const selected = trakt.matches.get(series);
  return trakt.status().pipe(
    switchMap(({ connected }) => {
      if (!connected) return of(undefined);
      if (selected?.type === 'show') return of(selected);
      return trakt.search('show', traktQuery(name)).pipe(map(results => exactTraktMatch(results, name)));
    }),
    switchMap(title => title ? trakt.personal(title, true).pipe(
      map(personal => watchedOnTrakt(personal, episode) ? undefined : { title, episode })
    ) : of(undefined)),
    timeout({ first: 8000 }),
    catchError(() => of(undefined))
  );
}
