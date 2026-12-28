import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { environments } from 'src/environments/environments';
import { LoginService } from './login.service';

export const animeStatuses = [
  { id: 'watching', label: 'Viendo' },
  { id: 'plan_to_watch', label: 'Pendiente' },
  { id: 'completed', label: 'Completado' },
  { id: 'on_hold', label: 'En pausa' },
  { id: 'dropped', label: 'Abandonado' }
] as const;

export type AnimeStatus = typeof animeStatuses[number]['id'];
export type AnimeSort = 'list_updated_at' | 'list_score' | 'remaining' | 'mal_score';
export interface PendingAnimeFilters { formats: string[]; duration: string; genres: number[]; minScore: string; library: boolean; }
export const animeFormats = [
  { id: 'tv', name: 'Serie de TV' }, { id: 'movie', name: 'Película' }, { id: 'ova', name: 'OVA' },
  { id: 'ona', name: 'ONA' }, { id: 'special', name: 'Especial' }, { id: 'tv_special', name: 'Especial de TV' }
];
export interface AnimeTracking { status: AnimeStatus; episodes: number; score: number; }
export interface AnimePlaybackEpisode {
  id: number;
  number: number;
  title: string;
  totalEpisodes?: number;
  tracking?: AnimeTracking | null;
}
interface AnimePlaybackPath { category: string; title: string; path: string; }
export interface AnimeDetail {
  synopsis?: string;
  coverUrl?: string;
  year?: number;
  rating: number | null;
  genres: string[];
}
export interface MalAnime {
  id: number;
  title: string;
  alternativeTitle: string;
  cover: string | null;
  episodes: number;
  mean: number | null;
  year: string;
  format: string;
  airingStatus?: string;
  genres?: string[];
  genreIds?: number[];
  studios?: string[];
  source?: string;
  rating?: string;
  season?: string;
  members?: number;
  broadcast?: { day: string; time: string } | null;
  episodeDuration?: number;
  inLibrary?: boolean;
  localEpisodeCount?: number;
  localEpisode?: LocalAnimeEpisode;
  tracking: AnimeTracking | null;
}
export interface AnimeView {
  name: string;
  filters: Record<string, unknown>;
  isDefault: boolean;
}
export interface MalExploreResponse {
  items: MalAnime[];
  total?: number;
  more?: boolean;
  partial?: boolean;
  warning?: string;
  count?: number;
  reset?: boolean;
}
export interface AnimeFranchiseItem extends MalAnime { group: 'main' | 'extra' | 'alternative'; }
export interface AnimeFranchise { items: AnimeFranchiseItem[]; nextId?: number; trackingState: 'available' | 'disconnected' | 'unavailable'; partial: boolean; }
export interface LocalAnimeEpisode { category: string; title: string; name: string; relPath: string; number: number; }
export interface AnimeRecommendation extends MalAnime {
  reason: { title: string; score: number } | null;
  inLibrary: boolean;
  localEpisode?: LocalAnimeEpisode;
}
export interface AnimeForYou {
  sequels: AnimeRecommendation[];
  recommendations: AnimeRecommendation[];
  incomplete: boolean;
}
export type HiddenAnime = Pick<MalAnime, 'id' | 'title' | 'cover'>;
export interface AnimeChatFilters { library: boolean; short: boolean; finished: boolean; }
export interface AnimeChatItem extends AnimeRecommendation { chatReason: string; }
export interface AnimeChatReply { reply: string; items: AnimeChatItem[]; }
export interface MalCalendarEntry extends MalAnime {
  broadcast: { day: string; time: string } | null;
  localEpisode?: LocalAnimeEpisode;
}
interface AnimePage { items: MalAnime[]; more: boolean; }
export interface MalStatus { searchAvailable: boolean; redirectUri?: string; username?: string; }
export interface AnimeDistribution { label: string; count: number; }
export interface AnimeRanking { name: string; count: number; rated: number; mean: number | null; }
export interface AnimeScoreGroup {
  score: number;
  titles: Pick<MalAnime, 'id' | 'title' | 'cover'>[];
}
export interface AnimeScoreComparison extends Pick<MalAnime, 'id' | 'title' | 'cover'> {
  score: number;
  community: number;
  difference: number;
}
export interface AnimePending extends Pick<MalAnime, 'id' | 'title' | 'cover' | 'episodes'> {
  tracking: AnimeTracking;
  remaining: number | null;
  localEpisode?: LocalAnimeEpisode;
}
export interface AnimeDecade {
  decade: number;
  count: number;
  genres: AnimeRanking[];
  studios: AnimeRanking[];
}
export interface AnimeFormat extends AnimeDistribution {
  episodes: number;
  durationEpisodes: number;
  seconds: number;
}
export interface AnimeStatistics {
  total: number;
  episodes: number;
  seconds: number;
  durationEpisodes: number;
  rated: number;
  mean: number | null;
  byStatus: Record<AnimeStatus, number>;
  scores: AnimeScoreGroup[];
  genres: AnimeRanking[];
  studios: AnimeRanking[];
  years: AnimeDistribution[];
  formats: AnimeFormat[];
  pending: AnimePending[];
  decades: AnimeDecade[];
  comparison: { count: number; meanDifference: number | null; higher: AnimeScoreComparison[]; lower: AnimeScoreComparison[] };
}

@Injectable({ providedIn: 'root' })
export class MalService {
  private readonly http = inject(HttpClient);
  private readonly login = inject(LoginService);
  private readonly url = environments.baseURL + '/api/mal';
  status() { return this.http.get<MalStatus>(this.url + '/status'); }
  franchise(id: number) { return this.http.get<AnimeFranchise>(this.url + '/franchise/' + id); }
  detail(id: number) { return this.http.get<AnimeDetail>(this.url + '/details/' + id); }
  translateSynopsis(id: number) { return this.http.get<{ synopsis: string }>(this.url + '/details/' + id + '/synopsis-es'); }
  authorize() { return this.http.post<{ url: string }>(this.url + '/authorize', {}); }
  connect(code: string, state: string) { return this.http.post<{ username: string }>(this.url + '/connection', { code, state }); }
  disconnect() { return this.http.delete<void>(this.url + '/connection'); }
  search(q: string, offset: number) { return this.http.get<AnimePage>(this.url + '/search', { params: { q, offset } }); }
  list(status: AnimeStatus | '', offset: number, sort: AnimeSort, finishedOnly = false, filters?: PendingAnimeFilters) {
    const params = { offset, sort, ...(status && { status }), ...(finishedOnly && { finished: true }),
      ...(filters?.formats.length && { format: filters.formats.join(',') }),
      ...(filters?.genres.length && { genre: filters.genres.join(',') }),
      ...(filters?.minScore && { minScore: filters.minScore }), ...(filters?.library && { library: true }),
      ...(filters?.duration && (filters.duration === 'episodes' ? { episodes: 13 } : { minutes: filters.duration })) };
    return this.http.get<AnimePage>(this.url + '/list', { params });
  }
  completedIds() { return this.http.get<number[]>(this.url + '/completed-ids'); }
  calendar() { return this.http.get<MalCalendarEntry[]>(this.url + '/calendar'); }
  forYou() { return this.http.get<AnimeForYou>(this.url + '/for-you'); }
  related(id: number) { return this.http.get<{ items: MalAnime[] }>(this.url + '/related/' + id); }
  chatStatus() { return this.http.get<{ available: boolean }>(this.url + '/for-you/chat/status'); }
  askAnime(prompts: string[], filters: AnimeChatFilters, shown: number[], recent: Pick<MalAnime, 'id' | 'title'>[],
           previousReply: string | undefined, variety: boolean) {
    return this.http.post<AnimeChatReply>(this.url + '/for-you/chat', { prompts, filters, shown, recent, previousReply, variety });
  }
  hiddenAnime(after?: number) {
    return this.http.get<{ items: HiddenAnime[]; next: number | null }>(this.url + '/for-you/dismissals',
      { params: after === undefined ? {} : { after } });
  }
  dismissAnime(id: number, dismissed: boolean) {
    const url = this.url + '/for-you/dismissals/' + id;
    return dismissed ? this.http.put<void>(url, {}) : this.http.delete<void>(url);
  }
  statistics() { return this.http.get<AnimeStatistics>(this.url + '/statistics'); }
  playbackEpisode({ category, title, path }: AnimePlaybackPath) {
    return this.http.get<AnimePlaybackEpisode | null>(this.url + '/playback', { params: { category, title, path } });
  }
  playbackEpisodeDetails({ category, title, path }: AnimePlaybackPath) {
    return this.http.get<(AnimePlaybackEpisode & { watched: boolean | null }) | null>(this.url + '/playback',
      { params: { category, title, path, details: '1' } });
  }
  markPlaybackEpisode(episode: AnimePlaybackPath) {
    return this.http.post<AnimePlaybackEpisode | null>(this.url + '/playback', episode);
  }
  get autoProgress(): boolean {
    return localStorage.getItem('nehli.malAutoProgress:' + this.login.username) === 'true';
  }
  set autoProgress(enabled: boolean) {
    localStorage.setItem('nehli.malAutoProgress:' + this.login.username, String(enabled));
  }
  save(id: number, entry: AnimeTracking) { return this.http.patch<AnimeTracking>(this.url + '/list/' + id, entry); }
  explore(body: Record<string, unknown>) { return this.http.post<MalExploreResponse>(this.url + '/explore', body); }
  views() { return this.http.get<{ views: AnimeView[] }>(this.url + '/views'); }
  saveView(name: string, filters: Record<string, unknown>, makeDefault?: boolean) {
    return this.http.put<{ views: AnimeView[] }>(this.url + '/views/' + encodeURIComponent(name),
      makeDefault === undefined ? { filters } : { filters, makeDefault });
  }
  deleteView(name: string) { return this.http.delete<{ views: AnimeView[] }>(this.url + '/views/' + encodeURIComponent(name)); }
  renameView(name: string, to: string) {
    return this.http.post<{ views: AnimeView[] }>(this.url + '/views/' + encodeURIComponent(name) + '/rename', { to });
  }
  setDefaultView(name: string) {
    return this.http.put<{ views: AnimeView[] }>(this.url + '/views/' + encodeURIComponent(name) + '/default', {});
  }
}
