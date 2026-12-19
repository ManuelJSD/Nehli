import { of, Subject, throwError } from 'rxjs';
import type { AnimePlaybackEpisode, AnimeTracking } from '../../services/mal.service';
import { AnimePlaybackProgress, watchedTracking } from './anime-playback-progress';

describe('watchedTracking', () => {
  const tracking: AnimeTracking = { status: 'watching', episodes: 2, score: 7 };

  it('sets the watched count to the episode when it is ahead', () => {
    expect(watchedTracking(tracking, 4, 12)).toEqual({ status: 'watching', episodes: 4, score: 7 });
  });

  it('does not lower the count or repeat an already reached episode', () => {
    expect(watchedTracking(tracking, 2, 12)).toBeUndefined();
    expect(watchedTracking(tracking, 1, 12)).toBeUndefined();
  });

  it('skips episodes outside the total and completes only at the last one', () => {
    expect(watchedTracking(tracking, 5, 4)).toBeUndefined();
    expect(watchedTracking(tracking, 4, 4)).toEqual({ status: 'completed', episodes: 4, score: 7 });
    expect(watchedTracking(tracking, 9, 0)).toEqual({ status: 'watching', episodes: 9, score: 7 });
    expect(watchedTracking(tracking, 10001, 0)).toBeUndefined();
  });

  it('moves pending titles to watching and preserves other states and the score', () => {
    expect(watchedTracking({ ...tracking, status: 'plan_to_watch', episodes: 0 }, 1, 0))
      .toEqual({ status: 'watching', episodes: 1, score: 7 });
    expect(watchedTracking({ ...tracking, status: 'on_hold' }, 3, 12))
      .toEqual({ status: 'on_hold', episodes: 3, score: 7 });
    expect(watchedTracking({ ...tracking, status: 'dropped', score: 9 }, 3, 12))
      .toEqual({ status: 'dropped', episodes: 3, score: 9 });
  });
});

describe('AnimePlaybackProgress', () => {
  const first = { id: 1, title: 'Serie', number: 1 };
  const second = { id: 1, title: 'Serie', number: 2 };
  const details = (tracking: AnimeTracking | null, number = 1): AnimePlaybackEpisode & { watched: boolean | null } => ({
    id: 1, title: 'Serie', number, watched: null, totalEpisodes: 12, tracking
  });
  const save = () => jasmine.createSpy('save').and.returnValue(of({ status: 'watching', episodes: 1, score: 0 }));

  it('does not show the old update result on the next episode', () => {
    const write = new Subject<AnimePlaybackEpisode>();
    const playbackEpisode = jasmine.createSpy('playbackEpisode').and.returnValues(of(first), of(second));
    const markPlaybackEpisode = jasmine.createSpy('markPlaybackEpisode').and.returnValue(write);
    const progress = new AnimePlaybackProgress({
      autoProgress: false, playbackEpisode, markPlaybackEpisode,
      playbackEpisodeDetails: jasmine.createSpy('playbackEpisodeDetails'), save: save()
    }, 'Anime', 'Serie');

    progress.select('first');
    progress.check();
    progress.mark();
    expect(progress.saving).toBeTrue();
    progress.select('second');
    progress.check();
    write.next(first);
    write.complete();

    expect(progress.episode).toEqual(second);
    expect(progress.saving).toBeFalse();
    expect(progress.feedback).toBe('');
    expect(markPlaybackEpisode).toHaveBeenCalledOnceWith({ category: 'Anime', title: 'Serie', path: 'first' });
  });

  it('automatically saves the episode when automatic progress is enabled', () => {
    const playbackEpisode = jasmine.createSpy('playbackEpisode');
    const markPlaybackEpisode = jasmine.createSpy('markPlaybackEpisode').and.returnValue(of(first));
    const progress = new AnimePlaybackProgress({
      autoProgress: true, playbackEpisode, markPlaybackEpisode,
      playbackEpisodeDetails: jasmine.createSpy('playbackEpisodeDetails'), save: save()
    }, 'Anime', 'Serie');
    progress.select('first');
    progress.check();
    expect(playbackEpisode).not.toHaveBeenCalled();
    expect(progress.feedback).toContain('marcado como visto');
    expect(progress.saving).toBeFalse();
  });

  it('saves the current episode in MyAnimeList when it is ahead of the watched count', () => {
    const playbackEpisodeDetails = jasmine.createSpy('playbackEpisodeDetails')
      .and.returnValue(of(details({ status: 'watching', episodes: 1, score: 8 }, 3)));
    const malSave = save();
    const progress = new AnimePlaybackProgress({
      autoProgress: false, playbackEpisode: jasmine.createSpy('playbackEpisode'),
      markPlaybackEpisode: jasmine.createSpy('markPlaybackEpisode'), playbackEpisodeDetails, save: malSave
    }, 'Anime', 'Serie');
    progress.select('third');
    progress.syncWatched('third');

    expect(playbackEpisodeDetails).toHaveBeenCalledOnceWith({ category: 'Anime', title: 'Serie', path: 'third' });
    expect(malSave).toHaveBeenCalledOnceWith(1, { status: 'watching', episodes: 3, score: 8 });
    expect(progress.syncFeedback).toContain('MyAnimeList');
    expect(progress.syncError).toBe('');
  });

  it('does not write to MyAnimeList when the episode is already watched or the title has no tracking', () => {
    const malSave = save();
    const playbackEpisodeDetails = jasmine.createSpy('playbackEpisodeDetails')
      .and.returnValues(of(details({ status: 'watching', episodes: 3, score: 8 }, 3)), of(details(null, 3)));
    const progress = new AnimePlaybackProgress({
      autoProgress: false, playbackEpisode: jasmine.createSpy('playbackEpisode'),
      markPlaybackEpisode: jasmine.createSpy('markPlaybackEpisode'), playbackEpisodeDetails, save: malSave
    }, 'Anime', 'Serie');
    progress.select('third');
    progress.syncWatched('third');
    progress.syncWatched('third');

    expect(playbackEpisodeDetails).toHaveBeenCalledTimes(2);
    expect(malSave).not.toHaveBeenCalled();
    expect(progress.syncFeedback).toBe('');
    expect(progress.syncError).toBe('');
  });

  it('ignores a result cleared while it was in flight and reports MyAnimeList errors', () => {
    const write = new Subject<AnimeTracking>();
    const progress = new AnimePlaybackProgress({
      autoProgress: false, playbackEpisode: jasmine.createSpy('playbackEpisode'),
      markPlaybackEpisode: jasmine.createSpy('markPlaybackEpisode'),
      playbackEpisodeDetails: jasmine.createSpy('playbackEpisodeDetails')
        .and.returnValue(of(details({ status: 'watching', episodes: 1, score: 8 }, 3))),
      save: jasmine.createSpy('save').and.returnValue(write)
    }, 'Anime', 'Serie');
    progress.select('third');
    progress.syncWatched('third');
    progress.clearSyncFeedback();
    write.next({ status: 'watching', episodes: 3, score: 8 });
    write.complete();
    expect(progress.syncFeedback).toBe('');

    const errorProgress = new AnimePlaybackProgress({
      autoProgress: false, playbackEpisode: jasmine.createSpy('playbackEpisode'),
      markPlaybackEpisode: jasmine.createSpy('markPlaybackEpisode'),
      playbackEpisodeDetails: jasmine.createSpy('playbackEpisodeDetails')
        .and.returnValue(of(details({ status: 'watching', episodes: 1, score: 8 }, 3))),
      save: jasmine.createSpy('save').and.returnValue(throwError(() => ({ error: { message: 'Fallo de prueba' } })))
    }, 'Anime', 'Serie');
    errorProgress.select('third');
    errorProgress.syncWatched('third');
    expect(errorProgress.syncError).toBe('Fallo de prueba');

    const unlinked = new AnimePlaybackProgress({
      autoProgress: false, playbackEpisode: jasmine.createSpy('playbackEpisode'),
      markPlaybackEpisode: jasmine.createSpy('markPlaybackEpisode'),
      playbackEpisodeDetails: jasmine.createSpy('playbackEpisodeDetails')
        .and.returnValue(throwError(() => ({ status: 409, error: { message: 'Vincula tu cuenta de MyAnimeList para continuar.' } }))),
      save: jasmine.createSpy('save')
    }, 'Anime', 'Serie');
    unlinked.select('third');
    unlinked.syncWatched('third');
    expect(unlinked.syncError).toBe('');
  });
});
