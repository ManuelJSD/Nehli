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
export type AnimeSort = 'list_updated_at' | 'list_score' | 'remaining';
export interface AnimePlaybackEpisode { id: number; number: number; title: string; }
interface AnimePlaybackPath { category: string; title: string; path: string; }
export interface AnimeTracking { status: AnimeStatus; episodes: number; score: number; }
export interface MalAnime {
  id: number;
  title: string;
  alternativeTitle: string;
  cover: string | null;
  episodes: number;
  mean: number | null;
  year: string;
  format: string;
  tracking: AnimeTracking | null;
}
export interface LocalAnimeEpisode { category: string; title: string; name: string; relPath: string; number: number; }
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
  authorize() { return this.http.post<{ url: string }>(this.url + '/authorize', {}); }
  connect(code: string, state: string) { return this.http.post<{ username: string }>(this.url + '/connection', { code, state }); }
  disconnect() { return this.http.delete<void>(this.url + '/connection'); }
  search(q: string, offset: number) { return this.http.get<AnimePage>(this.url + '/search', { params: { q, offset } }); }
  list(status: AnimeStatus | '', offset: number, sort: AnimeSort) {
    const params = { offset, sort, ...(status && { status }) };
    return this.http.get<AnimePage>(this.url + '/list', { params });
  }
  calendar() { return this.http.get<MalCalendarEntry[]>(this.url + '/calendar'); }
  suggestions(offset: number) { return this.http.get<AnimePage>(this.url + '/suggestions', { params: { offset } }); }
  statistics() { return this.http.get<AnimeStatistics>(this.url + '/statistics'); }
  playbackEpisode({ category, title, path }: AnimePlaybackPath) {
    return this.http.get<AnimePlaybackEpisode | null>(this.url + '/playback', { params: { category, title, path } });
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
}
