import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { environments } from 'src/environments/environments';

export interface IptvChannel { id: string; name: string; group: string; logo: string | null; tvgId: string; url: string; }
export interface IptvSource { id: string; name: string; updatedAt: string; refreshable?: boolean; channels: IptvChannel[]; }

@Injectable({ providedIn: 'root' })
export class IptvService {
  private readonly url = environments.baseURL + '/api/iptv';
  constructor(private readonly http: HttpClient) {}
  sources() { return this.http.get<{ sources: IptvSource[] }>(this.url + '/sources'); }
  addUrl(name: string, url: string) { return this.http.post<IptvSource>(this.url + '/sources/url', { name, url }); }
  addFile(name: string, content: string) {
    return this.http.post<IptvSource>(this.url + '/sources/file?name=' + encodeURIComponent(name), content,
      { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
  refresh(id: string) { return this.http.post<IptvSource>(this.url + '/sources/' + encodeURIComponent(id) + '/refresh', {}); }
  remove(id: string) { return this.http.delete<void>(this.url + '/sources/' + encodeURIComponent(id)); }
}
