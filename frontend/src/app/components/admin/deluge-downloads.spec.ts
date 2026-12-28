import {
  DelugeDownload, countDownloads, downloadCategory, filterDownloads, formatBytes, formatEta, formatRatio,
  stateClass, stateLabel, summarizeDownloads
} from './deluge-downloads';

function item(overrides: Partial<DelugeDownload> = {}): DelugeDownload {
  return {
    id: 'a'.repeat(40), name: 'Archivo', state: 'Downloading', progress: 50, downloadRate: 1024, uploadRate: 128,
    size: 2048, eta: 120, seeds: 3, totalSeeds: 8, peers: 5, totalPeers: 20, ratio: 0.25,
    downloaded: 1024, uploaded: 256, addedAt: 1700000000, completedAt: null, message: '', trackerHost: 'tracker.example',
    ...overrides
  };
}

describe('deluge downloads helpers', () => {
  it('clasifica estados, resume velocidades y cuenta descargas', () => {
    const downloads = [
      item({ id: '1', name: 'B', downloadRate: 1000, uploadRate: 100 }),
      item({ id: '2', name: 'A', state: 'Paused', progress: 20, downloadRate: 0, uploadRate: 0 }),
      item({ id: '3', name: 'C', state: 'Seeding', progress: 100, downloadRate: 0, uploadRate: 500 }),
      item({ id: '4', name: 'D', state: 'Error', progress: 10, downloadRate: 0, uploadRate: 0 })
    ];
    expect(downloads.map(downloadCategory)).toEqual(['active', 'paused', 'completed', 'error']);
    expect(summarizeDownloads(downloads)).toEqual({
      active: 1, paused: 1, completed: 1, errors: 1, other: 0, downloadRate: 1000, uploadRate: 600
    });
    expect(countDownloads(downloads)).toEqual({ all: 4, active: 1, paused: 1, completed: 1, error: 1, other: 0 });
  });

  it('separa descargas de estados en cola, verificación y movimiento', () => {
    const downloads = ['Downloading', 'Queued', 'Checking', 'Moving', 'Allocating', 'Unknown']
      .map(state => item({ state }));
    expect(downloads.map(downloadCategory)).toEqual(['active', 'other', 'other', 'other', 'other', 'other']);
    expect(countDownloads(downloads).active).toBe(1);
    expect(filterDownloads(downloads, 'other', '', 'name').length).toBe(5);
    expect(stateClass('Queued')).toBe('state-other');
  });

  it('filtra, busca sin tildes y ordena', () => {
    const downloads = [
      item({ id: '1', name: 'Película', size: 300, progress: 40, eta: 90, addedAt: 100 }),
      item({ id: '2', name: 'Serie', size: 100, progress: 80, eta: null, addedAt: 300 }),
      item({ id: '3', name: 'Documental', size: 200, progress: 60, eta: 30, addedAt: 200, state: 'Paused' })
    ];
    expect(filterDownloads(downloads, 'all', 'peli', 'name').map(i => i.name)).toEqual(['Película']);
    expect(filterDownloads(downloads, 'paused', '', 'name').map(i => i.name)).toEqual(['Documental']);
    expect(filterDownloads(downloads, 'all', '', 'size').map(i => i.id)).toEqual(['1', '3', '2']);
    expect(filterDownloads(downloads, 'all', '', 'progress').map(i => i.id)).toEqual(['2', '3', '1']);
    expect(filterDownloads(downloads, 'all', '', 'added').map(i => i.id)).toEqual(['2', '3', '1']);
    expect(filterDownloads(downloads, 'all', '', 'eta').map(i => i.id)).toEqual(['3', '1', '2']);
  });

  it('formatea tamaño, ETA, ratio y estados', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1536)).toBe('1,5 KiB');
    expect(formatBytes(1024 ** 3)).toBe('1 GiB');
    expect(formatEta(null)).toBe('—');
    expect(formatEta(45)).toBe('45 s');
    expect(formatEta(125)).toBe('2 min 5 s');
    expect(formatEta(7200)).toBe('2 h 0 min');
    expect(formatEta(90_000)).toBe('1 d 1 h');
    expect(formatRatio(0)).toBe('0.00');
    expect(formatRatio(1.234)).toBe('1.23');
    expect(stateLabel('Moving')).toBe('Moviendo');
    expect(stateLabel('Desconocido')).toBe('Desconocido');
    expect(stateClass('Error')).toBe('state-error');
    expect(stateClass('Paused')).toBe('state-paused');
    expect(stateClass('Seeding')).toBe('state-completed');
    expect(stateClass('Downloading')).toBe('state-active');
  });
});
