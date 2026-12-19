import { fakeAsync, tick } from '@angular/core/testing';
import { NEVER, of, throwError } from 'rxjs';
import type { TraktTitle } from '../../services/trakt.service';
import { findUnwatchedTraktEpisode, findUnwatchedTraktItem } from './trakt-episode-prompt';

describe('findUnwatchedTraktEpisode', () => {
  const episode = { season: 2, episode: 3 };
  const title: TraktTitle = { id: 1, title: 'Serie', type: 'show', year: null, overview: '', rating: null, runtime: null };

  it('uses the saved match and only offers to mark an unwatched episode', () => {
    const status = jasmine.createSpy('status').and.returnValue(of({ available: true, connected: true }));
    const search = jasmine.createSpy('search');
    const personal = jasmine.createSpy('personal').and.returnValues(
      of({ rating: null, episodes: [episode] }), of({ rating: null, episodes: [] })
    );
    const service = { matches: new Map([['Serie', title]]), status, search, personal };
    const result = jasmine.createSpy('result');

    findUnwatchedTraktEpisode(service, 'Serie', episode).subscribe(result);
    findUnwatchedTraktEpisode(service, 'Serie', episode).subscribe(result);
    expect(search).not.toHaveBeenCalled();
    expect(result.calls.allArgs()).toEqual([[undefined], [{ title, episode }]]);
  });

  it('allows playback to continue if Trakt does not respond', fakeAsync(() => {
    const status = jasmine.createSpy('status').and.returnValue(NEVER);
    const search = jasmine.createSpy('search');
    const personal = jasmine.createSpy('personal');
    const result = jasmine.createSpy('result');

    findUnwatchedTraktEpisode({ matches: new Map(), status, search, personal }, 'Serie', episode).subscribe(result);
    tick(8000);
    expect(result).toHaveBeenCalledOnceWith(undefined);
    expect(search).not.toHaveBeenCalled();
    expect(personal).not.toHaveBeenCalled();
  }));

  it('resolves an unwatched movie using the saved match', () => {
    const title: TraktTitle = { id: 2, title: 'Película', type: 'movie', year: 2020, overview: '', rating: null, runtime: null };
    const status = jasmine.createSpy('status').and.returnValue(of({ available: true, connected: true }));
    const search = jasmine.createSpy('search');
    const personal = jasmine.createSpy('personal').and.returnValues(
      of({ rating: null, episodes: [], watched: false }), of({ rating: null, episodes: [], watched: true })
    );
    const service = { matches: new Map([['Película', title]]), status, search, personal };
    const result = jasmine.createSpy('result');

    findUnwatchedTraktItem(service, 'Película').subscribe(result);
    findUnwatchedTraktItem(service, 'Película').subscribe(result);
    expect(search).not.toHaveBeenCalled();
    expect(result.calls.allArgs()).toEqual([[{ title }], [undefined]]);
  });

  it('only reports errors when the caller asks for them', () => {
    const status = jasmine.createSpy('status').and.returnValue(throwError(() => ({ status: 502 })));
    const service = { matches: new Map(), status, search: jasmine.createSpy('search'), personal: jasmine.createSpy('personal') };
    const safe = jasmine.createSpy('safe');
    const strict = jasmine.createSpy('strict');

    findUnwatchedTraktItem(service, 'Serie', undefined).subscribe(safe);
    findUnwatchedTraktItem(service, 'Serie', undefined, false).subscribe({ error: strict });
    expect(safe).toHaveBeenCalledOnceWith(undefined);
    expect(strict).toHaveBeenCalledOnceWith({ status: 502 });
  });
});
