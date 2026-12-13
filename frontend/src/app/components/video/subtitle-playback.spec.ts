import { SubtitlePlayback, initialSubtitleIndex, subtitleToRestore } from './subtitle-playback';
import { trackPreference } from '../../interfaces/track-preferences';
import { VideoTrack } from '../../interfaces/video.interface';

const spanish: VideoTrack = { index: 4, title: 'Español', language: 'spa', codec: 'subrip', default: false };
const english: VideoTrack = { ...spanish, index: 2, title: 'English', language: 'eng', default: true };

describe('SubtitlePlayback', () => {
  it('finds the preferred language when track indices change across episodes', () => {
    const next = [{ ...english, index: 4 }, { ...spanish, index: 8, language: 'es' }];
    expect(initialSubtitleIndex(next, trackPreference(spanish))).toBe(8);
    expect(initialSubtitleIndex(next, { off: true })).toBe(-1);
    expect(initialSubtitleIndex(next)).toBe(4);
    expect(subtitleToRestore(next, 8)?.index).toBe(8);
    expect(subtitleToRestore(next, 99)?.index).toBe(4);
  });

  it('cancels the old request and restores timing only for the selected episode and track', async () => {
    let path = 'subtitle-test-first';
    const timingKey = 'nehli:subtitle-offset:' + path + ':' + spanish.index;
    localStorage.setItem(timingKey, '250');
    const playback = new SubtitlePlayback({
      selected: () => spanish, episodePath: () => path, player: () => undefined,
      url: query => '/subtitle?' + query
    });
    let finishPreview!: (value: Response) => void;
    const fetches = spyOn(window, 'fetch').and.returnValues(
      new Promise(resolve => { finishPreview = resolve; }),
      Promise.resolve(new Response('WEBVTT')),
      Promise.resolve(new Response('WEBVTT'))
    );
    try {
      const first = playback.loadSubtitle();
      expect(playback.subtitleOffset).toBe(250);
      const oldSignal = fetches.calls.first().args[1]?.signal;
      playback.clearSubtitle();
      path = 'subtitle-test-second';
      await playback.loadSubtitle();
      finishPreview(new Response('WEBVTT'));
      await first;
      expect(oldSignal?.aborted).toBeTrue();
      expect(playback.subtitleOffset).toBe(0);
      expect(fetches.calls.mostRecent().args[0]).toContain('path=subtitle-test-second&trackIndex=4');
      expect(fetches.calls.count()).toBe(3);
    } finally {
      playback.clearSubtitle();
      localStorage.removeItem(timingKey);
    }
  });
});
