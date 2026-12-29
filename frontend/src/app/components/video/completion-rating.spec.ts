import { of, throwError } from 'rxjs';
import { completionRating, isFinalAnimeEpisode, isFinalTraktEpisode } from './completion-rating';

describe('completion ratings', () => {
  const video = { getRating: () => of({ score: null }) };
  const mal = { playbackEpisodeDetails: () => of({
    id: 1, title: 'Anime', number: 12, totalEpisodes: 12, tracking: null, watched: null
  }) };
  const trakt = {} as Parameters<typeof completionRating>[2];

  it('only treats a known final episode as final', () => {
    expect(isFinalAnimeEpisode(12, 12)).toBeTrue();
    expect(isFinalAnimeEpisode(11, 12)).toBeFalse();
    expect(isFinalAnimeEpisode(12, 0)).toBeFalse();
    expect(isFinalTraktEpisode(2, 8, { ended: false, season: 2, episode: 8 })).toBeFalse();
    expect(isFinalTraktEpisode(2, 8, { ended: true, season: 2, episode: 8 })).toBeTrue();
  });

  it('offers the MAL score after the final episode and skips existing scores', async () => {
    const args = ['Anime', 'Anime', 'path', 'episode', true] as const;
    const prompt = await completionRating(video as never, mal as never, trakt, ...args);
    expect(prompt?.anime?.id).toBe(1);
    const rated = { playbackEpisodeDetails: () => of({
      id: 1, title: 'Anime', number: 12, totalEpisodes: 12, tracking: { score: 8 }
    }) };
    expect(await completionRating(video as never, rated as never, trakt, ...args)).toBeUndefined();
    expect(await completionRating({ getRating: () => of({ score: 7 }) } as never, mal as never, trakt, ...args)).toBeUndefined();
  });

  it('labels the local fallback when provider data is unavailable', async () => {
    const unavailable = { playbackEpisodeDetails: () => throwError(() => new Error()) };
    const prompt = await completionRating(video as never, unavailable as never, trakt, 'Anime', 'Anime', 'path', 'episode', true);
    expect(prompt?.availableOnly).toBeTrue();
    expect(await completionRating(video as never, unavailable as never, trakt, 'Anime', 'Anime', 'path', 'episode', false)).toBeUndefined();
  });
});
