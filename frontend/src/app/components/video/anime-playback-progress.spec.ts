import { of, Subject } from 'rxjs';
import type { AnimePlaybackEpisode } from '../../services/mal.service';
import { AnimePlaybackProgress } from './anime-playback-progress';

describe('AnimePlaybackProgress', () => {
  const first = { id: 1, title: 'Serie', number: 1 };
  const second = { id: 1, title: 'Serie', number: 2 };

  it('does not show the old update result on the next episode', () => {
    const write = new Subject<AnimePlaybackEpisode>();
    const playbackEpisode = jasmine.createSpy('playbackEpisode').and.returnValues(of(first), of(second));
    const markPlaybackEpisode = jasmine.createSpy('markPlaybackEpisode').and.returnValue(write);
    const progress = new AnimePlaybackProgress({ autoProgress: false, playbackEpisode, markPlaybackEpisode }, 'Anime', 'Serie');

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
    const progress = new AnimePlaybackProgress({ autoProgress: true, playbackEpisode, markPlaybackEpisode }, 'Anime', 'Serie');
    progress.select('first');
    progress.check();
    expect(playbackEpisode).not.toHaveBeenCalled();
    expect(progress.feedback).toContain('marcado como visto');
    expect(progress.saving).toBeFalse();
  });
});
