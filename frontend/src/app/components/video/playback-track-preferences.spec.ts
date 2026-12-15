import { fakeAsync, flushMicrotasks } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { PlaybackTrackPreferences } from './playback-track-preferences';

describe('PlaybackTrackPreferences', () => {
  it('retries a failed load and keeps the last subtitle preference when the next episode cannot refresh', fakeAsync(() => {
    const get = jasmine.createSpy('get').and.returnValues(throwError(() => new Error('offline')), of({}), throwError(() => new Error('offline')));
    const save = jasmine.createSpy('save').and.resolveTo(true);
    const preferences = new PlaybackTrackPreferences({ get, save }, 'Anime', 'Serie');
    const result = jasmine.createSpy('result');

    preferences.load().subscribe(result);
    expect(result).toHaveBeenCalledOnceWith(undefined);
    preferences.load().subscribe(result);
    preferences.remember('subtitle', { off: true });
    preferences.load().subscribe(result);
    flushMicrotasks();

    expect(get.calls.allArgs()).toEqual([['Anime', 'Serie'], ['Anime', 'Serie'], ['Anime', 'Serie']]);
    expect(save).toHaveBeenCalledOnceWith('Anime', 'Serie', 'subtitle', { off: true });
    expect(result.calls.mostRecent().args).toEqual([{ subtitle: { off: true } }]);
  }));

  it('uses the preferences updated on another device when loading a new episode', () => {
    const get = jasmine.createSpy('get').and.returnValues(of({}), of({ subtitle: { off: true } }));
    const preferences = new PlaybackTrackPreferences({ get, save: jasmine.createSpy('save') }, 'Anime', 'Serie');
    preferences.load().subscribe();
    preferences.load().subscribe(result => expect(result).toEqual({ subtitle: { off: true } }));
    expect(get).toHaveBeenCalledTimes(2);
  });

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
