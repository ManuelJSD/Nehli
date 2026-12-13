import { fakeAsync, tick } from '@angular/core/testing';
import { NEVER, of } from 'rxjs';
import type { TraktTitle } from '../../services/trakt.service';
import { findUnwatchedTraktEpisode } from './trakt-episode-prompt';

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
});
