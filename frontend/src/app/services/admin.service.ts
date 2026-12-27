import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { environments } from 'src/environments/environments';

export type AccountRole = 'admin' | 'user';

export interface AdminAccount {
  id: number;
  username: string;
  role: AccountRole;
  createdAt: string;
}

export type ReviewIssue = 'synopsis' | 'cover' | 'match' | 'pending';

export interface ReviewEntry {
  category: string;
  title: string;
  issues: ReviewIssue[];
}

export interface CatalogReview {
  total: number;
  entries: ReviewEntry[];
}

export interface ServerHealth {
  hardware?: {
    cpu: { cores: number; percent: number | null };
    ram: { total: number; available: number; used: number; percent: number | null };
    temperature: number | null;
  };
  disks: Record<'video' | 'music', { total: number; free: number } | null>;
  caches: Record<'segments' | 'metadata' | 'index', number | null>;
  videoEncoder?: { name: string; hardware: boolean; device?: string };
  videoConversions: number;
  musicConversions: number;
  youtubeConversions: number;
  recent: { job: string; url: string; failures: number; message: string }[];
}

export type ScanPhase = 'discovering' | 'reading' | 'scanning';

export interface ScanProgress {
  phase: ScanPhase;
  processed: number;
  total: number | null;
}

export interface ScanStatus {
  lastScan: number | null;
  files: number;
  added: number;
  failed: boolean;
  available: boolean;
  scanning: boolean;
  progress: ScanProgress | null;
}

@Injectable({ providedIn: 'root' })
export class AdminService {
  private readonly url = environments.baseURL + '/api/auth';

  constructor(private http: HttpClient) {}

  scanStatus() { return this.http.get<Record<'video' | 'music', ScanStatus>>(environments.baseURL + '/api/access/scans'); }
  serverHealth() { return this.http.get<ServerHealth>(environments.baseURL + '/api/music-import/health'); }
  startScan(kind: 'video' | 'music') { return this.http.post(environments.baseURL + '/api/access/scans/' + kind, {}); }

  listAccounts() {
    return this.http.get<{ data: AdminAccount[] }>(this.url + '/listar');
  }

  getCatalogReview() {
    return this.http.get<CatalogReview>(environments.baseURL + '/api/video/review');
  }

  updateRole(id: number, role: AccountRole) {
    return this.http.patch<void>(this.url + '/accounts/' + id + '/role', { role });
  }
}
