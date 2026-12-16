import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { environments } from 'src/environments/environments';

export interface RoomPlayback { position: number; paused: boolean; rate: number; }

@Injectable({ providedIn: 'root' })
export class WatchPartyService {
  private readonly http = inject(HttpClient);
  private readonly url = environments.baseURL + '/api/watch-party';

  create(path: string, state: RoomPlayback) {
    return this.http.post<{ id: string }>(this.url, { path, ...state });
  }

  read(id: string, path: string) {
    return this.http.get<RoomPlayback>(this.url + '/' + encodeURIComponent(id), { params: { path } });
  }

  update(id: string, path: string, state: RoomPlayback) {
    return this.http.put<void>(this.url + '/' + encodeURIComponent(id), { path, ...state });
  }

  end(id: string) {
    return this.http.delete<void>(this.url + '/' + encodeURIComponent(id));
  }
}
