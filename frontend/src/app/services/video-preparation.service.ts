import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { environments } from 'src/environments/environments';
import { LoginService } from './login.service';

export type PreparationState = 'queued' | 'running' | 'paused' | 'ready' | 'failed' | 'cancelled';
export type PreparationPriority = 'high' | 'normal' | 'low';
export interface PreparationJob {
  id: string;
  category: string;
  title: string;
  name: string;
  state: PreparationState;
  progress: number;
  failureReason?: string;
  canRemoveCopy?: boolean;
  priority?: PreparationPriority;
  queuePosition?: number;
  nodeId?: string;
  completedBy?: string;
  lastNodeId?: string;
  finishedAt?: number;
}
export type MarkerKind = 'opening' | 'ending' | 'both';
export interface OpeningJob {
  id: string;
  title: string;
  season: string;
  kind?: MarkerKind;
  state: PreparationState;
  phase: 'fingerprinting' | 'matching';
  processed: number;
  total: number;
  failed: number;
  detected: number;
  openingsDetected?: number;
  endingsDetected?: number;
  message?: string;
}
export interface OpeningSeason { id: string; count: number; }

export interface PreparationStorage {
  freeBytes: number | null;
  requiredBytes: number;
  pause: 'low' | 'unavailable' | null;
  preparedBytes: number | null;
  preparedCount: number | null;
}
export interface ConversionNodePolicy {
  alias?: string;
  enabled: boolean;
  cpuLimit: number;
  gpuLimit: number;
  priority: number;
  busyPolicy: 'auto' | 'finish' | 'requeue';
  encoderMode: 'auto' | 'cpu' | 'hardware';
  threads: number;
  quality: number;
}
export interface ConversionNode {
  temperature?: number | null;
  id: string;
  name: string;
  local?: boolean;
  online: boolean;
  lastSeen: number | null;
  encoder: string | null;
  cpu: number | null;
  gpu: number | null;
  phase?: 'download' | 'convert' | 'upload' | null;
  speed?: number | null;
  speedEncoder?: string | null;
  availableEncoder?: string | null;
  memoryFree?: number | null;
  diskFree?: number | null;
  cores?: number | null;
  platform?: string | null;
  cpuModel?: string | null;
  gpuName?: string | null;
  memoryTotal?: number | null;
  eligible?: boolean;
  jobId: string | null;
  policy: ConversionNodePolicy;
}
export interface PreparedVideoCopy { id: string; category: string; title: string; name: string; size: number; }

export interface PreparationLocation { directory: string; previousDirectories: string[]; autoNext: boolean; autoNextLimit: number; }
export interface WatchedCopyPreview { ids: string[]; bytes: number; total: number; }

export interface ReplacementCheck {
  state: 'eligible' | 'replaced' | 'restored' | 'blocked' | 'unavailable' | 'busy';
  reason?: string;
  audio?: number;
  subtitles?: number;
}

@Injectable({ providedIn: 'root' })
export class VideoPreparationService {
  private readonly http = inject(HttpClient);
  private readonly login = inject(LoginService);
  private readonly url = environments.baseURL + '/api/preparation';

  status() { return this.http.get<{ pausedForPlayback: boolean; storage?: PreparationStorage; jobs: PreparationJob[]; openingJobs: OpeningJob[]; nodes: ConversionNode[]; nodesPaused: boolean }>(this.url); }
  pauseNodes(paused: boolean) { return this.http.put<{ paused: boolean }>(this.url + '/workers/pause', { paused }); }
  downloadWorker() { return this.http.get(this.url + '/worker/download', { responseType: 'blob' }); }
  updateNode(id: string, policy: Partial<ConversionNodePolicy>) {
    return this.http.put<ConversionNodePolicy>(this.url + '/nodes/' + encodeURIComponent(id), policy);
  }
  markerSeasons(category: string, title: string) {
    return this.http.get<OpeningSeason[]>(this.url + '/analysis/seasons', { params: { category, title } });
  }
  openingSeasons(category: string, title: string) {
    return this.http.get<OpeningSeason[]>(this.url + '/openings/seasons', { params: { category, title } });
  }
  analyzeMarkers(category: string, title: string, season: string, kind: MarkerKind) {
    return this.http.post<void>(this.url + '/analysis', { category, title, season, kind });
  }
  analyzeOpening(category: string, title: string, season: string) {
    return this.analyzeMarkers(category, title, season, 'opening');
  }
  analyzeEnding(category: string, title: string, season: string) {
    return this.analyzeMarkers(category, title, season, 'ending');
  }
  analyzeOpeningAndEnding(category: string, title: string, season: string) {
    return this.analyzeMarkers(category, title, season, 'both');
  }
  copies() { return this.http.get<PreparedVideoCopy[]>(this.url + '/copies'); }
  clearHistory() { return this.http.delete<{ removed: number }>(this.url + '/history'); }
  enqueue(category: string, title: string, path?: string) {
    return this.http.post<{ added: number }>(this.url, { category, title, path });
  }
  cancel(id?: string) {
    return this.http.delete<{ cancelled: number }>(id ? this.url + '/' + encodeURIComponent(id) : this.url);
  }
  updateOrder(id: string, change: { direction: 'up' | 'down' } | { priority: PreparationPriority }) {
    return this.http.put<void>(this.url + '/' + encodeURIComponent(id) + '/order', change);
  }
  location() { return this.http.get<PreparationLocation>(this.url + '/location'); }
  saveLocation(directory: string) { return this.http.put<PreparationLocation>(this.url + '/location', { directory }); }
  setAutoNext(enabled: boolean) { return this.http.put<PreparationLocation>(this.url + '/auto-next', { enabled }); }
  prepareNext(category: string, title: string, current: string, upcoming: string) {
    return this.http.post<void>(this.url + '/auto-next', { category, title, current, upcoming });
  }
  watchedCopies() { return this.http.get<WatchedCopyPreview>(this.url + '/copies/watched'); }
  removeWatchedCopies(ids: string[]) {
    return this.http.post<{ removed: number; bytes: number; remaining: number; reasons?: Record<string, number> }>(this.url + '/copies/watched', { confirmed: true, ids });
  }
  currentCopy(path: string) { return this.http.get<{ available: boolean; id?: string }>(this.url + '/current-copy', { params: { path } }); }
  checkReplacement(id: string) { return this.http.get<ReplacementCheck>(this.url + '/copies/' + encodeURIComponent(id) + '/replacement'); }
  replaceOriginal(id: string, restore = false) {
    return this.http.post<ReplacementCheck>(this.url + '/copies/' + encodeURIComponent(id) + (restore ? '/restore' : '/replacement'), { confirmed: true });
  }
  removeCopy(id: string) {
    return this.http.delete<void>(this.url + '/' + encodeURIComponent(id) + '/copy');
  }
  retry(id?: string) {
    const target = id === undefined ? this.url : this.url + '/' + encodeURIComponent(id);
    return this.http.post<{ added: number }>(target + '/retry', {});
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
