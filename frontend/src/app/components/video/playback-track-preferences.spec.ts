import { fakeAsync, flushMicrotasks } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { PlaybackTrackPreferences } from './playback-track-preferences';

describe('PlaybackTrackPreferences', () => {
  it('retries a failed load and keeps the selected subtitle preference for the next episode', fakeAsync(() => {
    const get = jasmine.createSpy('get').and.returnValues(throwError(() => new Error('offline')), of({}));
    const save = jasmine.createSpy('save').and.resolveTo(true);
    const preferences = new PlaybackTrackPreferences({ get, save }, 'Anime', 'Serie');
    const result = jasmine.createSpy('result');

    preferences.load().subscribe(result);
    expect(result).toHaveBeenCalledOnceWith(undefined);
    preferences.load().subscribe(result);
    preferences.remember('subtitle', { off: true });
    preferences.load().subscribe(result);
    flushMicrotasks();

    expect(get.calls.allArgs()).toEqual([['Anime', 'Serie'], ['Anime', 'Serie']]);
    expect(save).toHaveBeenCalledOnceWith('Anime', 'Serie', 'subtitle', { off: true });
    expect(result.calls.mostRecent().args).toEqual([{ subtitle: { off: true } }]);
  }));

  it('ignores a failed save that has been superseded for the same track type', fakeAsync(() => {
    const get = jasmine.createSpy('get').and.returnValue(of({}));
    const save = jasmine.createSpy('save').and.returnValues(Promise.resolve(false), Promise.resolve(true), Promise.resolve(false));
    const preferences = new PlaybackTrackPreferences({ get, save }, 'Anime', 'Serie');

    preferences.remember('subtitle', { off: true });
    preferences.remember('subtitle', { off: true });
    flushMicrotasks();
    expect(preferences.status).toBe('');
    preferences.remember('subtitle', { off: true });
    flushMicrotasks();
    expect(preferences.status).toContain('No se pudo guardar');
  }));
});
