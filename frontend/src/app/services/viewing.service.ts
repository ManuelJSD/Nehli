import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { environments } from 'src/environments/environments';

export interface SavedTitle { category: string; title: string; }

@Injectable({ providedIn: 'root' })
export class ViewingService {
  private readonly url = environments.baseURL + '/api/viewing';

  constructor(private http: HttpClient) {}

  get() { return this.http.get<{ autoplay: boolean; translateSynopsis?: boolean; watchlist: SavedTitle[] }>(this.url); }
  autoplay(enabled: boolean) { return this.http.put<void>(this.url + '/autoplay', { enabled }); }
  translateSynopsis(enabled: boolean) { return this.http.put<void>(this.url + '/translate-synopsis', { enabled }); }
  save(entry: SavedTitle, saved: boolean) {
    return this.http.put<void>(this.url + '/watchlist', { category: entry.category, title: entry.title, saved });
  }
}
