import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { environments } from 'src/environments/environments';

export type TraktKind = 'movie' | 'show';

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
  if (normalized === 'series' || normalized === 'anime') return 'show';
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

  status() { return this.http.get<{ available: boolean; connected: boolean }>(this.url + '/status'); }
  authorize() { return this.http.post<{ code: string; url: string }>(this.url + '/authorize', {}); }
  connect() { return this.http.post<{ status: 'pending' | 'connected' | 'expired' | 'denied' }>(this.url + '/connection', {}); }
  disconnect() { return this.http.delete<void>(this.url + '/connection'); }
  search(type: TraktKind, query: string) { return this.http.get<TraktTitle[]>(this.url + '/search', { params: { type, query } }); }
  sync(action: 'history' | 'ratings', title: TraktTitle, details: { rating?: number; season?: number; episode?: number }) {
    return this.http.post<void>(this.url + '/sync/' + action, { id: title.id, type: title.type, ...details });
  }
}
