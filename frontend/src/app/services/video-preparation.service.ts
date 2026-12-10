import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { environments } from 'src/environments/environments';
import { LoginService } from './login.service';

export type PreparationState = 'queued' | 'running' | 'paused' | 'ready' | 'failed' | 'cancelled';
export interface PreparationJob {
  id: string;
  category: string;
  title: string;
  name: string;
  state: PreparationState;
  progress: number;
}

@Injectable({ providedIn: 'root' })
export class VideoPreparationService {
  private readonly http = inject(HttpClient);
  private readonly login = inject(LoginService);
  private readonly url = environments.baseURL + '/api/preparation';

  status() { return this.http.get<{ pausedForPlayback: boolean; jobs: PreparationJob[] }>(this.url); }
  enqueue(category: string, title: string, path?: string) {
    return this.http.post<{ added: number }>(this.url, { category, title, path });
  }
  cancel(id?: string) {
    return this.http.delete<{ cancelled: number }>(id ? this.url + '/' + encodeURIComponent(id) : this.url);
  }

  reportPlayback(id: string, playing: boolean, sequence: number): void {
    const token = this.login.getToken();
    if (!token) return;
    void fetch(this.url + '/playback', {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, playing, sequence }), keepalive: true
    }).catch(() => {});
  }
}
