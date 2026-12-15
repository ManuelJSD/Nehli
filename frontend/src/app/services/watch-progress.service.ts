import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { defer, map, switchMap } from 'rxjs';
import { WatchProgress } from '../interfaces/video.interface';
import { LoginService } from './login.service';
import { environments } from 'src/environments/environments';

@Injectable({ providedIn: 'root' })
export class WatchProgressService {
  private readonly url = environments.baseURL + '/api/progress';

  private clockOffset = 0;
  private readonly pending = new Map<Promise<boolean>, { account: LoginService['accountId']; path: string }>();

  constructor(private http: HttpClient, private login: LoginService) {}

  list(library = false) {
    return defer(() => this.flush()).pipe(switchMap(() => this.http.get<WatchProgress[]>(this.url,
      library ? { params: { library: '1' } } : {})));
  }

  watched(category: string, title: string) {
    return this.http.get<string[]>(this.url + '/series', { params: { category, title } });
  }

  series(category: string, title: string) {
    return this.http.get<WatchProgress[]>(this.url + '/series', { params: { category, title, details: '1' } });
  }

  mark(category: string, title: string, path: string, completed: boolean) {
    return this.http.patch<void>(this.url + '/series', { path, completed }, { params: { category, title } });
  }

  get(path: string) {
    return defer(() => this.flush(path)).pipe(switchMap(() => {
      const sentAt = Date.now();
      return this.http.get<WatchProgress | null>(this.url, { params: { path }, observe: 'response' }).pipe(
        map(response => {
          const serverTime = Number(response.headers.get('X-Nehli-Time'));
          if (serverTime > 0 && Number.isSafeInteger(serverTime)) {
            this.clockOffset = serverTime - Math.round((sentAt + Date.now()) / 2);
          }
          return response.body;
        })
      );
    }));
  }

  save(progress: WatchProgress, observedAt: number): Promise<boolean> {
    const request = this.send(progress, observedAt + this.clockOffset);
    this.pending.set(request, { account: this.login.accountId, path: progress.path });
    void request.finally(() => this.pending.delete(request));
    return request;
  }

  private flush(path?: string) {
    const account = this.login.accountId;
    return Promise.all([...this.pending]
      .filter(([, write]) => write.account === account && (path === undefined || write.path === path))
      .map(([request]) => request));
  }

  private async send(progress: WatchProgress, observedAt: number): Promise<boolean> {
    try {
      const token = this.login.getToken();
      if (!token) return false;
      const response = await fetch(this.url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ ...progress, observedAt }),
        keepalive: true,
        signal: AbortSignal.timeout(5000)
      });
      return response.ok;
    } catch {
      return false;
    }
  }
}
