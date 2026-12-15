import { PlaybackProgress } from './playback-progress';

describe('PlaybackProgress', () => {
  it('resumes incomplete episodes and starts completed episodes from the beginning', () => {
    const progress = new PlaybackProgress({ save: async () => true });
    const episode = { path: 'one', position: 30, duration: 60, completed: false };
    expect(progress.restore(episode, 60)).toBe(30);
    expect(progress.restore({ ...episode, completed: true }, 60)).toBe(0);
    expect(progress.restore(episode, 25)).toBe(0);
  });

  it('keeps a watched episode marked when playback is restarted', () => {
    const save = jasmine.createSpy('save').and.resolveTo(true);
    const progress = new PlaybackProgress({ save });
    const episode = { path: 'one', position: 0, duration: 60, completed: true };
    progress.restore(episode, 60);
    progress.save('one', 20, 60, false);
    expect(save).not.toHaveBeenCalled();
    expect(progress.episodes.get('one')).toEqual(episode);
  });

  it('saves completion even if the last recorded position is unchanged', () => {
    const save = jasmine.createSpy('save').and.resolveTo(true);
    const progress = new PlaybackProgress({ save });
    progress.startEpisode();
    progress.save('one', 60, 60, false);
    progress.save('one', 60, 60, false);
    progress.save('one', 62, 60, true);

    expect(save).toHaveBeenCalledTimes(2);
    expect(save.calls.mostRecent().args[0]).toEqual({
      path: 'one', position: 60, duration: 60, completed: true
    });
  });

  it('keeps the latest progress when an earlier write fails or the series loads late', async () => {
    let finishEarlier!: (saved: boolean) => void;
    const save = jasmine.createSpy('save').and.returnValues(
      new Promise<boolean>(resolve => { finishEarlier = resolve; }),
      Promise.resolve(true)
    );
    const progress = new PlaybackProgress({ save });
    progress.startEpisode();
    progress.save('one', 20, 60, false);
    progress.save('one', 40, 60, false);
    progress.mergeSeries([{ path: 'one', position: 5, duration: 60, completed: false }]);
    finishEarlier(false);
    await Promise.resolve();
    expect(progress.episodes.get('one')?.position).toBe(40);
  });
});
