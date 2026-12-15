import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { environments } from 'src/environments/environments';
import { seasonNumber } from '../interfaces/display-name';

export type TraktKind = 'movie' | 'show';
export type TraktChart = 'popular' | 'trending';
export interface TraktDiscoveryTitle extends TraktTitle {
  poster: string | null;
  genres?: string[];
  status?: string | null;
}
export interface TraktCalendarItem {
  id: number;
  title: string;
  year: number | null;
  date: string;
  episode?: TraktEpisode & { title: string };
}
export interface TraktStatistics {
  minutes: { movies: number; episodes: number };
  months: { month: string; movies: number; episodes: number }[];
  ratings: { score: number; count: number }[];
}
export type TraktTrackingSection = 'shows' | 'watchlist' | 'movieRatings' | 'showRatings';
export interface TraktTrackingItem {
  id: number;
  type: TraktKind;
  title: string;
  year: number | null;
  rating: number | null;
  poster?: string | null;
  completed?: number;
  aired?: number;
  nextEpisode?: (TraktEpisode & { title: string }) | null;
}
export interface TraktEpisode { season: number; episode: number; }
export interface TraktPersonal {
  rating: number | null;
  episodes: TraktEpisode[];
  watched?: boolean;
  completed?: number;
  aired?: number;
}

export function traktEpisode(name: string, encodedPath?: string): TraktEpisode | undefined {
  const cleaned = name.replace(/\[[^\]]+\]/g, ' ');
  const match = cleaned
    .match(/(?:^|[^a-z0-9])(?:S(\d{1,2})[ ._-]*E(\d{1,3})|(\d{1,2})x(\d{1,3}))(?!\d|[ ._-]*(?:E\d|x\d|[-–]\s*\d))/i);
  if (match) {
    const episode = Number(match[2] || match[4]);
    return episode > 0 ? { season: Number(match[1] || match[3]), episode } : undefined;
  }
  const episode = Number(cleaned.match(/\b(?:episodio|episode|ep|e)[ ._-]*(\d{1,3})\b/i)?.[1]);
  if (!episode) return undefined;
  let season = seasonNumber(cleaned);
  if (season === undefined && encodedPath) {
    try {
      const folders = atob(encodedPath).split(/[\\/]/).slice(0, -1).reverse();
      season = folders.map(seasonNumber).find(value => value !== undefined);
    } catch { return undefined; }
  }
  return season === undefined ? undefined : { season, episode };
}

export function watchedOnTrakt(personal: TraktPersonal, episode: TraktEpisode): boolean {
  return personal.episodes.some(item => item.season === episode.season && item.episode === episode.episode);
}

export interface TraktTitle {
  id: number;
  type: TraktKind;
  title: string;
  year: number | null;
  overview: string;
  rating: number | null;
  runtime: number | null;
}

export function traktKind(category: string): TraktKind | null {
  const normalized = normalizeTraktTitle(category);
  if (normalized === 'peliculas') return 'movie';
  if (normalized === 'series') return 'show';
  return null;
}

export function traktQuery(title: string): string {
  return title.replace(/\s*\(\d{4}\)\s*$/, '').trim().slice(0, 200);
}

function normalizeTraktTitle(value: string): string {
  return value.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').trim();
}

export function exactTraktMatch(results: TraktTitle[], title: string, year?: number | string | null): TraktTitle | undefined {
  const query = normalizeTraktTitle(traktQuery(title));
  const releaseYear = Number(year || title.match(/\((\d{4})\)\s*$/)?.[1]);
  const exact = results.filter(item => normalizeTraktTitle(item.title) === query && (!releaseYear || item.year === releaseYear));
  return exact.length === 1 ? exact[0] : undefined;
}

@Injectable({ providedIn: 'root' })
export class TraktService {
  private readonly http = inject(HttpClient);
  private readonly url = environments.baseURL + '/api/trakt';
  readonly matches = new Map<string, TraktTitle>();

  status() { return this.http.get<{ available: boolean; connected: boolean }>(this.url + '/status'); }
  poster(key: string): string { return this.url + '/poster/' + encodeURIComponent(key); }
  statistics(timezone: string) {
    return this.http.get<TraktStatistics>(this.url + '/statistics', { params: { timezone } });
  }
  calendar(type: TraktKind, start: string) {
    return this.http.get<{ items: TraktCalendarItem[] }>(this.url + '/calendar/' + type, { params: { start } });
  }
  discover(type: TraktKind, chart: TraktChart, page: number, query = '', filters: Record<string, string | number> = {}) {
    return this.http.get<{ items: TraktDiscoveryTitle[]; more: boolean; tooBroad?: boolean }>(this.url + '/discover',
      { params: { type, chart, page, ...filters, ...(query && { query }) } });
  }
  tracking(section: TraktTrackingSection, page: number) {
    return this.http.get<{ items: TraktTrackingItem[]; pages: number }>(this.url + '/tracking/' + section, { params: { page } });
  }
  authorize() { return this.http.post<{ code: string; url: string }>(this.url + '/authorize', {}); }
  connect() { return this.http.post<{ status: 'pending' | 'connected' | 'expired' | 'denied' }>(this.url + '/connection', {}); }
  disconnect() { return this.http.delete<void>(this.url + '/connection'); }
  search(type: TraktKind, query: string) { return this.http.get<TraktTitle[]>(this.url + '/search', { params: { type, query } }); }
  episodeDetails(show: number, { season, episode }: TraktEpisode) {
    return this.http.get<{ title: string; overview: string }>(`${this.url}/episode/${show}/${season}/${episode}`);
  }
  personal(title: TraktTitle, progressOnly = false) {
    return this.http.get<TraktPersonal>(this.url + '/personal/' + title.type + '/' + title.id,
      { params: { progressOnly: progressOnly ? '1' : '0' } });
  }
  sync(action: 'history' | 'ratings', title: TraktTitle, details: { rating?: number; season?: number; episode?: number }) {
    return this.http.post<void>(this.url + '/sync/' + action, { id: title.id, type: title.type, ...details });
  }
}
