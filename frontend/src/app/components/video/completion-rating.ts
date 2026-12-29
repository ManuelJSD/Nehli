import { firstValueFrom, timeout } from 'rxjs';
import { displayName } from '../../interfaces/display-name';
import type { AnimePlaybackEpisode, MalService } from '../../services/mal.service';
import { exactTraktMatch, traktEpisode, traktQuery, type TraktService, type TraktTitle } from '../../services/trakt.service';
import type { VideoService } from '../../services/video.service';

export interface CompletionRatingPrompt {
  title: string;
  availableOnly: boolean;
  anime?: AnimePlaybackEpisode;
  trakt?: TraktTitle;
}

export function isFinalAnimeEpisode(number: number, total?: number): boolean {
  return Number.isSafeInteger(number) && number > 0 && Number.isSafeInteger(total) && number === total;
}

export function isFinalTraktEpisode(season: number, episode: number,
  completion: { ended: boolean; season: number | null; episode: number | null }): boolean {
  return completion.ended && season === completion.season && episode === completion.episode;
}

export async function completionRating(
  video: Pick<VideoService, 'getRating'>, mal: Pick<MalService, 'playbackEpisodeDetails'>,
  trakt: Pick<TraktService, 'matches' | 'status' | 'search' | 'completion' | 'personal'>,
  category: string, title: string, path: string, name: string, lastLocal: boolean
): Promise<CompletionRatingPrompt | undefined> {
  const kind = category.normalize('NFC').toLowerCase();
  if (!['anime', 'series'].includes(kind)) return;
  const read = <T>(source: import('rxjs').Observable<T>) => firstValueFrom(source.pipe(timeout(6000)));
  let prompt: CompletionRatingPrompt | undefined;
  try {
    if (kind === 'anime') {
      const episode = await read(mal.playbackEpisodeDetails({ category, title, path }));
      if (episode && episode.totalEpisodes && !isFinalAnimeEpisode(episode.number, episode.totalEpisodes)) return;
      if (episode && (episode.tracking?.score ?? 0) > 0) return;
      if (episode?.totalEpisodes) prompt = { title: episode.title, availableOnly: false, anime: episode };
      else if (lastLocal) prompt = { title: displayName(title), availableOnly: true };
    } else {
      const selected = trakt.matches.get(title);
      const show = selected?.type === 'show' ? selected : exactTraktMatch(
        await read(trakt.search('show', traktQuery(displayName(title)))), displayName(title));
      const episode = traktEpisode(name, path);
      if (show && episode) {
        const completion = await read(trakt.completion(show.id));
        if (!isFinalTraktEpisode(episode.season, episode.episode, completion)) return;
        const connected = await read(trakt.status()).then(result => result.connected).catch(() => false);
        const personal = connected ? await read(trakt.personal(show)).catch(() => null) : null;
        if (personal?.rating) return;
        prompt = { title: show.title, availableOnly: false, ...(personal && { trakt: show }) };
      } else if (lastLocal) prompt = { title: displayName(title), availableOnly: true };
    }
  } catch {
    if (lastLocal) prompt = { title: displayName(title), availableOnly: true };
  }
  if (!prompt) return;
  const saved = await read(video.getRating(category, title)).catch(() => null);
  return saved && !saved.score ? prompt : undefined;
}
