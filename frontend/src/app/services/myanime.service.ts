import { Injectable } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Observable, catchError, defer, finalize, map, of, shareReplay, tap, throwError, timeout } from 'rxjs';
import { environments } from 'src/environments/environments';
import { LocalAnimeEpisode, MalAnime } from './mal.service';

export interface AnimeCard {
  id: number;
  title: string;
  cover: string | null;
  year: string;
  episodes: number;
  score: number | null;
  format?: string;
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
  trackingStatus?: string;
  url: string;
}

type AnimePage = { data: AnimeCard[]; more: boolean; pagination: { last_visible_page: number } };

@Injectable({ providedIn: 'root' })
export class MyanimeService {
  private readonly cache = new Map<string, { page: AnimePage; saved: number }>();
  private readonly pending = new Map<string, Observable<AnimePage>>();
  private blockedUntil = 0;

  constructor(private http: HttpClient) {}

  obtenerPopulares(page: number): Observable<AnimePage> {
    return this.discover({ kind: 'popular', page: String(page) });
  }

  obtenerSeason(temporada: string, anio: number): Observable<AnimeCard[]> {
    return this.discover({ kind: 'season', season: temporada, year: String(anio) }).pipe(map(response => response.data));
  }

  obtenerGeneros(genero: number, paginacion: number): Observable<AnimePage> {
    return this.discover({ kind: 'genre', genre: String(genero), page: String(paginacion) });
  }

  private discover(variables: Record<string, string>): Observable<AnimePage> {
    return defer(() => {
      const key = JSON.stringify(variables);
      const cached = this.cache.get(key);
      if (cached && Date.now() - cached.saved < 10 * 60_000) return of(cached.page);
      const stale = cached && Date.now() - cached.saved < 60 * 60_000 ? cached.page : undefined;
      if (Date.now() < this.blockedUntil) {
        return stale ? of(stale) : throwError(() => new HttpErrorResponse({ status: 429 }));
      }
      const pending = this.pending.get(key);
      if (pending) return pending;

      const request = this.fetchPage(variables).pipe(
        tap(page => {
          this.cache.delete(key);
          this.cache.set(key, { page, saved: Date.now() });
          const oldest = this.cache.keys().next();
          if (this.cache.size > 30 && !oldest.done) this.cache.delete(oldest.value);
        }),
        catchError(error => {
          if (error.status === 429) {
            const retry = Number(error.headers?.get('Retry-After'));
            const reset = Number(error.headers?.get('X-RateLimit-Reset')) * 1000;
            const wait = retry > 0 ? retry * 1000 : reset > Date.now() ? reset - Date.now() : 60_000;
            this.blockedUntil = Math.max(this.blockedUntil, Date.now() + wait);
          }
          return stale ? of(stale) : throwError(() => error);
        }),
        finalize(() => this.pending.delete(key)),
        shareReplay({ bufferSize: 1, refCount: false })
      );
      this.pending.set(key, request);
      return request;
    });
  }

  private fetchPage(params: Record<string, string>): Observable<AnimePage> {
    return this.http.get<{ items: MalAnime[]; more?: boolean; pages?: number }>(environments.baseURL + '/api/mal/discover', { params }).pipe(
      timeout(10_000),
      map(result => ({
        data: result.items.map(item => ({
          id: item.id,
          title: item.alternativeTitle || item.title,
          cover: item.cover,
          year: item.year,
          episodes: item.episodes,
          score: item.mean,
          format: item.format,
          airingStatus: item.airingStatus,
          genres: params['kind'] === 'season' ? item.genres : undefined,
          genreIds: item.genreIds,
          url: 'https://myanimelist.net/anime/' + item.id
        })),
        more: result.more === true,
        pagination: { last_visible_page: result.pages || 1 }
      }))
    );
  }
}
