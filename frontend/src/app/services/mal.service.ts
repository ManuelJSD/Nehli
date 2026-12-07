import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { environments } from 'src/environments/environments';

export const animeStatuses = [
  { id: 'watching', label: 'Viendo' },
  { id: 'plan_to_watch', label: 'Pendiente' },
  { id: 'completed', label: 'Completado' },
  { id: 'on_hold', label: 'En pausa' },
  { id: 'dropped', label: 'Abandonado' }
] as const;

export type AnimeStatus = typeof animeStatuses[number]['id'];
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
export interface MalCalendarEntry extends MalAnime {
  broadcast: { day: string; time: string } | null;
  localEpisode?: { category: string; title: string; name: string; relPath: string; number: number };
}
interface AnimePage { items: MalAnime[]; more: boolean; }
export interface MalStatus { searchAvailable: boolean; redirectUri?: string; username?: string; }

@Injectable({ providedIn: 'root' })
export class MalService {
  private readonly http = inject(HttpClient);
  private readonly url = environments.baseURL + '/api/mal';
  status() { return this.http.get<MalStatus>(this.url + '/status'); }
  authorize() { return this.http.post<{ url: string }>(this.url + '/authorize', {}); }
  connect(code: string, state: string) { return this.http.post<{ username: string }>(this.url + '/connection', { code, state }); }
  disconnect() { return this.http.delete<void>(this.url + '/connection'); }
  search(q: string, offset: number) { return this.http.get<AnimePage>(this.url + '/search', { params: { q, offset } }); }
  list(status: AnimeStatus | '', offset: number) {
    return this.http.get<AnimePage>(this.url + '/list', { params: status ? { status, offset } : { offset } });
  }
  calendar() { return this.http.get<MalCalendarEntry[]>(this.url + '/calendar'); }
  suggestions(offset: number) { return this.http.get<AnimePage>(this.url + '/suggestions', { params: { offset } }); }
  save(id: number, entry: AnimeTracking) { return this.http.patch<AnimeTracking>(this.url + '/list/' + id, entry); }
}
