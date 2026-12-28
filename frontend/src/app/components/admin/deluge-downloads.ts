export interface DelugeDownload {
  id: string;
  name: string;
  state: string;
  progress: number;
  downloadRate: number;
  uploadRate: number;
  size: number;
  eta: number | null;
  seeds: number;
  totalSeeds: number;
  peers: number;
  totalPeers: number;
  ratio: number;
  downloaded: number;
  uploaded: number;
  addedAt: number | null;
  completedAt: number | null;
  message: string;
  trackerHost: string;
}

export type DownloadFilter = 'all' | 'active' | 'paused' | 'completed' | 'error' | 'other';
export type DownloadSort = 'name' | 'progress' | 'size' | 'added' | 'eta';

export interface DownloadSummary {
  active: number;
  paused: number;
  completed: number;
  errors: number;
  other: number;
  downloadRate: number;
  uploadRate: number;
}

export function downloadCategory(item: DelugeDownload): Exclude<DownloadFilter, 'all'> {
  if (item.state === 'Error') return 'error';
  if (item.state === 'Paused') return 'paused';
  if (item.state === 'Seeding' || item.state === 'Finished') return 'completed';
  if (item.state === 'Downloading') return item.progress >= 100 ? 'completed' : 'active';
  return 'other';
}

export function summarizeDownloads(downloads: readonly DelugeDownload[]): DownloadSummary {
  const summary: DownloadSummary = { active: 0, paused: 0, completed: 0, errors: 0, other: 0, downloadRate: 0, uploadRate: 0 };
  for (const item of downloads) {
    const category = downloadCategory(item);
    if (category === 'active') summary.active++;
    else if (category === 'paused') summary.paused++;
    else if (category === 'completed') summary.completed++;
    else if (category === 'error') summary.errors++;
    else summary.other++;
    summary.downloadRate += item.downloadRate;
    summary.uploadRate += item.uploadRate;
  }
  return summary;
}

export function countDownloads(downloads: readonly DelugeDownload[]): Record<DownloadFilter, number> {
  const summary = summarizeDownloads(downloads);
  return {
    all: downloads.length,
    active: summary.active,
    paused: summary.paused,
    completed: summary.completed,
    error: summary.errors,
    other: summary.other
  };
}

function normalize(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es');
}

export function filterDownloads(
  downloads: readonly DelugeDownload[],
  filter: DownloadFilter,
  query: string,
  sort: DownloadSort
): DelugeDownload[] {
  const needle = normalize(query.trim());
  const result = downloads.filter(item => {
    if (filter !== 'all' && downloadCategory(item) !== filter) return false;
    return !needle || normalize(item.name).includes(needle);
  });
  const byName = (a: DelugeDownload, b: DelugeDownload) => a.name.localeCompare(b.name, 'es', { numeric: true });
  result.sort((a, b) => {
    switch (sort) {
      case 'progress':
        return b.progress - a.progress || byName(a, b);
      case 'size':
        return b.size - a.size || byName(a, b);
      case 'added':
        return (b.addedAt ?? 0) - (a.addedAt ?? 0) || byName(a, b);
      case 'eta': {
        const aEta = a.eta ?? Number.POSITIVE_INFINITY;
        const bEta = b.eta ?? Number.POSITIVE_INFINITY;
        return aEta === bEta ? byName(a, b) : aEta - bEta;
      }
      default:
        return byName(a, b);
    }
  });
  return result;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return Math.round(bytes) + ' B';
  const units = ['KiB', 'MiB', 'GiB', 'TiB', 'PiB'];
  const power = Math.min(units.length, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = new Intl.NumberFormat('es', { maximumFractionDigits: 1 }).format(bytes / 1024 ** power);
  return value + ' ' + units[power - 1];
}

export function formatEta(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return '—';
  const total = Math.floor(seconds);
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (days) return `${days} d ${hours} h`;
  if (hours) return `${hours} h ${minutes} min`;
  if (minutes) return `${minutes} min ${secs} s`;
  return `${secs} s`;
}

export function formatRatio(ratio: number): string {
  return Number.isFinite(ratio) && ratio > 0 ? ratio.toFixed(2) : '0.00';
}

export function stateLabel(value: string): string {
  const labels: Record<string, string> = {
    Downloading: 'Descargando', Seeding: 'Compartiendo', Paused: 'En pausa', Queued: 'En cola',
    Checking: 'Verificando', Error: 'Error', Allocating: 'Reservando espacio', Moving: 'Moviendo',
    Finished: 'Completada'
  };
  return labels[value] ?? (value || 'Sin estado');
}

export function stateClass(value: string): string {
  if (value === 'Error') return 'state-error';
  if (value === 'Paused') return 'state-paused';
  if (value === 'Seeding' || value === 'Finished') return 'state-completed';
  return value === 'Downloading' ? 'state-active' : 'state-other';
}
