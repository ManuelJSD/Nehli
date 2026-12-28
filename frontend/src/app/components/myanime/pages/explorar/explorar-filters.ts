export interface Filters {
  from: number;
  to: number;
  q: string;
  include: number[];
  exclude: number[];
  match: 'all' | 'any';
  formats: string[];
  excludeFormats: string[];
  studio: string;
  minEpisodes: number | null;
  maxEpisodes: number | null;
  maxMinutes: number | null;
  minScore: number | null;
  maxScore: number | null;
  minMembers: number | null;
  maxMembers: number | null;
  airing: string;
  season: string;
  source: string;
  rating: string;
  list: string;
  library: boolean;
  hideDismissed: boolean;
  sort: string;
}

export interface SavedView {
  name: string;
  filters: Filters;
  isDefault: boolean;
}

export interface FilterChip {
  key: string;
  label: string;
  remove: (filters: Filters) => void;
}

export interface Preset {
  id: string;
  label: string;
  description: string;
  filters: Filters;
}

export interface Option {
  id: string;
  name: string;
}

export const MAX_YEARS = 10;
export const MAX_VIEWS = 30;
export const STATUS_IDS = ['plan_to_watch', 'watching', 'completed', 'on_hold', 'dropped'] as const;
export const FORMAT_IDS = ['tv', 'movie', 'ova', 'ona', 'special', 'tv_special'] as const;
export const SORT_OPTIONS: readonly Option[] = [
  { id: 'popular', name: 'Popularidad' },
  { id: 'score', name: 'Nota MAL: de mayor a menor' },
  { id: 'score_asc', name: 'Nota MAL: de menor a mayor' },
  { id: 'newest', name: 'Año más reciente' },
  { id: 'oldest', name: 'Año más antiguo' },
  { id: 'episodes', name: 'Más episodios' },
  { id: 'episodes_asc', name: 'Menos episodios' },
  { id: 'duration', name: 'Más largos primero' },
  { id: 'duration_asc', name: 'Más cortos primero' },
  { id: 'title', name: 'Título (A–Z)' },
  { id: 'random', name: 'Aleatorio' }
];
export const AIRING_OPTIONS: readonly Option[] = [
  { id: '', name: 'Todas' },
  { id: 'finished_airing', name: 'Terminada' },
  { id: 'currently_airing', name: 'En emisión' },
  { id: 'not_yet_aired', name: 'Aún sin estrenar' }
];
export const LIST_OPTIONS: readonly Option[] = [
  { id: '', name: 'Todos' },
  { id: 'unseen', name: 'Ocultar completados' },
  { id: 'unlisted', name: 'Fuera de mi lista' },
  { id: 'plan_to_watch', name: 'Pendientes' },
  { id: 'watching', name: 'Viendo' },
  { id: 'completed', name: 'Completados' },
  { id: 'on_hold', name: 'En pausa' },
  { id: 'dropped', name: 'Abandonados' }
];
export const SEASON_OPTIONS: readonly Option[] = [
  { id: '', name: 'Cualquiera' },
  { id: 'winter', name: 'Invierno' },
  { id: 'spring', name: 'Primavera' },
  { id: 'summer', name: 'Verano' },
  { id: 'fall', name: 'Otoño' }
];
export const SOURCE_OPTIONS: readonly Option[] = [
  { id: '', name: 'Cualquiera' },
  { id: 'original', name: 'Original' },
  { id: 'manga', name: 'Manga' },
  { id: 'light_novel', name: 'Novela ligera' },
  { id: 'novel', name: 'Novela' },
  { id: 'game', name: 'Videojuego' },
  { id: 'visual_novel', name: 'Novela visual' },
  { id: 'music', name: 'Música' },
  { id: 'anime', name: 'Basado en anime' },
  { id: 'other', name: 'Otra' }
];
export const RATING_OPTIONS: readonly Option[] = [
  { id: '', name: 'Cualquiera' },
  { id: 'g', name: 'G (todos los públicos)' },
  { id: 'pg', name: 'PG' },
  { id: 'pg_13', name: 'PG-13' },
  { id: 'r', name: 'R' },
  { id: 'r_plus', name: 'R+' },
  { id: 'rx', name: 'RX (adultos)' }
];
export const DRAW_SOURCES: readonly Option[] = [
  { id: 'plan_to_watch', name: 'Mis pendientes de MAL' },
  { id: 'watching', name: 'Viendo en MAL' },
  { id: 'on_hold', name: 'En pausa en MAL' },
  { id: 'dropped', name: 'Abandonados en MAL' },
  { id: 'completed', name: 'Completados en MAL' },
  { id: 'unlisted', name: 'Fuera de todas mis listas de MAL' },
  { id: 'catalogue', name: 'Catálogo general' }
];

const OPTION_SETS = {
  airing: new Set(AIRING_OPTIONS.map(option => option.id)),
  season: new Set(SEASON_OPTIONS.map(option => option.id)),
  source: new Set(SOURCE_OPTIONS.map(option => option.id)),
  rating: new Set(RATING_OPTIONS.map(option => option.id)),
  list: new Set(LIST_OPTIONS.map(option => option.id)),
  sort: new Set(SORT_OPTIONS.map(option => option.id))
};

export function optionName(options: readonly Option[], id: string, fallback = ''): string {
  return options.find(option => option.id === id)?.name ?? (fallback || id);
}

export function defaultFilters(year = new Date().getFullYear()): Filters {
  return {
    from: year, to: year, q: '', include: [], exclude: [], match: 'all', formats: [], excludeFormats: [], studio: '',
    minEpisodes: null, maxEpisodes: null, maxMinutes: null, minScore: null, maxScore: null,
    minMembers: null, maxMembers: null, airing: '', season: '', source: '', rating: '', list: '',
    library: false, hideDismissed: true, sort: 'popular'
  };
}

export function filterYearError(filters: Pick<Filters, 'from' | 'to'>, year = new Date().getFullYear()): string {
  const { from, to } = filters;
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1917 || to > year + 2 || to < from) {
    return 'Introduce un intervalo válido entre 1917 y ' + (year + 2) + '.';
  }
  return to - from >= MAX_YEARS ? 'Elige hasta ' + MAX_YEARS + ' años consecutivos.' : '';
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function positiveInt(value: unknown, max: number): number | null {
  const number = finiteNumber(value);
  if (number === null || !Number.isInteger(number) || number < 1 || number > max) return null;
  return number;
}

function score(value: unknown): number | null {
  const number = finiteNumber(value);
  if (number === null || number <= 0 || number > 10) return null;
  return Math.round(number * 100) / 100;
}

function stringArray(value: unknown, allowed: readonly string[]): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((item): item is string => typeof item === 'string' && allowed.includes(item)))];
}

function numberArray(value: unknown, max = 999): number[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((item): item is number => Number.isInteger(item) && item > 0 && item <= max))];
}

function option(value: unknown, allowed: Set<string>, fallback = ''): string {
  return typeof value === 'string' && allowed.has(value) ? value : fallback;
}

export function normalizeFilters(raw: unknown, year = new Date().getFullYear()): Filters {
  const base = defaultFilters(year);
  if (!raw || typeof raw !== 'object') return base;
  const data = raw as Record<string, unknown>;
  const fromNumber = finiteNumber(data['from']);
  let from = fromNumber !== null && Number.isInteger(fromNumber) && fromNumber >= 1917 && fromNumber <= year + 2
    ? fromNumber : base.from;
  const toNumber = finiteNumber(data['to']);
  let to = toNumber !== null && Number.isInteger(toNumber) && toNumber >= 1917 && toNumber <= year + 2
    ? toNumber : base.to;
  if (to < from) to = from;
  if (to - from >= MAX_YEARS) to = from + MAX_YEARS - 1;
  if (to > year + 2) { to = year + 2; if (to < from) from = to; }
  const minEpisodes = positiveInt(data['minEpisodes'], 9999);
  const maxEpisodesRaw = positiveInt(data['maxEpisodes'], 9999);
  const minScore = score(data['minScore']);
  const maxScoreRaw = score(data['maxScore']);
  const minMembers = positiveInt(data['minMembers'], 100_000_000);
  const maxMembersRaw = positiveInt(data['maxMembers'], 100_000_000);
  return {
    from, to,
    q: typeof data['q'] === 'string' ? data['q'].trim().slice(0, 100) : '',
    include: numberArray(data['include']),
    exclude: numberArray(data['exclude']),
    match: data['match'] === 'any' ? 'any' : 'all',
    formats: stringArray(data['formats'], FORMAT_IDS),
    excludeFormats: stringArray(data['excludeFormats'], FORMAT_IDS),
    studio: typeof data['studio'] === 'string' ? data['studio'].trim().slice(0, 100) : '',
    minEpisodes: maxEpisodesRaw !== null && minEpisodes !== null && minEpisodes > maxEpisodesRaw ? null : minEpisodes,
    maxEpisodes: maxEpisodesRaw,
    maxMinutes: positiveInt(data['maxMinutes'], 60000),
    minScore: maxScoreRaw !== null && minScore !== null && minScore > maxScoreRaw ? null : minScore,
    maxScore: maxScoreRaw,
    minMembers: maxMembersRaw !== null && minMembers !== null && minMembers > maxMembersRaw ? null : minMembers,
    maxMembers: maxMembersRaw,
    airing: option(data['airing'], OPTION_SETS.airing),
    season: option(data['season'], OPTION_SETS.season),
    source: option(data['source'], OPTION_SETS.source),
    rating: option(data['rating'], OPTION_SETS.rating),
    list: option(data['list'], OPTION_SETS.list),
    library: data['library'] === true,
    hideDismissed: data['hideDismissed'] !== false,
    sort: option(data['sort'], OPTION_SETS.sort, 'popular')
  };
}

export function toApiFilters(filters: Filters): Record<string, unknown> {
  return {
    from: filters.from, to: filters.to, q: filters.q.trim(), include: [...filters.include], exclude: [...filters.exclude],
    match: filters.match, formats: [...filters.formats], excludeFormats: [...filters.excludeFormats],
    studio: filters.studio.trim(), minEpisodes: filters.minEpisodes ?? 0, maxEpisodes: filters.maxEpisodes ?? 0,
    maxMinutes: filters.maxMinutes ?? 0, minScore: filters.minScore ?? 0, maxScore: filters.maxScore ?? 0,
    minMembers: filters.minMembers ?? 0, maxMembers: filters.maxMembers ?? 0, airing: filters.airing,
    season: filters.season, source: filters.source, rating: filters.rating, list: filters.list,
    library: filters.library, hideDismissed: filters.hideDismissed, sort: filters.sort
  };
}

const QUERY_KEYS = ['from', 'to', 'q', 'include', 'exclude', 'match', 'formats', 'excludeFormats', 'studio',
  'minEpisodes', 'maxEpisodes', 'maxMinutes', 'minScore', 'maxScore', 'minMembers', 'maxMembers',
  'airing', 'season', 'source', 'rating', 'list', 'library', 'hideDismissed', 'sort'] as const;

export function filtersToQuery(filters: Filters, year = new Date().getFullYear()): string {
  const params = new URLSearchParams();
  const def = defaultFilters(year);
  params.set('from', String(filters.from));
  params.set('to', String(filters.to));
  if (filters.q.trim()) params.set('q', filters.q.trim());
  if (filters.include.length) params.set('include', filters.include.join(','));
  if (filters.exclude.length) params.set('exclude', filters.exclude.join(','));
  if (filters.match !== def.match) params.set('match', filters.match);
  if (filters.formats.length) params.set('formats', filters.formats.join(','));
  if (filters.excludeFormats.length) params.set('excludeFormats', filters.excludeFormats.join(','));
  if (filters.studio.trim()) params.set('studio', filters.studio.trim());
  for (const key of ['minEpisodes', 'maxEpisodes', 'maxMinutes', 'minScore', 'maxScore', 'minMembers', 'maxMembers'] as const) {
    const value = filters[key];
    if (value !== null && value !== undefined) params.set(key, String(value));
  }
  if (filters.airing) params.set('airing', filters.airing);
  if (filters.season) params.set('season', filters.season);
  if (filters.source) params.set('source', filters.source);
  if (filters.rating) params.set('rating', filters.rating);
  if (filters.list) params.set('list', filters.list);
  if (filters.library) params.set('library', '1');
  if (!filters.hideDismissed) params.set('hideDismissed', '0');
  if (filters.sort !== def.sort) params.set('sort', filters.sort);
  return params.toString();
}

export function queryToFilters(query: string, year = new Date().getFullYear()): Filters | null {
  const params = new URLSearchParams(query.replace(/^\?/, ''));
  if (!QUERY_KEYS.some(key => params.has(key))) return null;
  const raw: Record<string, unknown> = {};
  const numeric = (key: string) => {
    const value = params.get(key);
    if (value === null || value.trim() === '') return undefined;
    const number = Number(value);
    return Number.isFinite(number) ? number : undefined;
  };
  const list = (key: string, mapper: (value: string) => number | string) => {
    const value = params.get(key);
    return value === null ? undefined : value.split(',').filter(item => item !== '').map(mapper);
  };
  raw['from'] = numeric('from');
  raw['to'] = numeric('to');
  raw['q'] = params.get('q') ?? undefined;
  raw['include'] = list('include', Number);
  raw['exclude'] = list('exclude', Number);
  raw['match'] = params.get('match');
  raw['formats'] = list('formats', value => value);
  raw['excludeFormats'] = list('excludeFormats', value => value);
  raw['studio'] = params.get('studio') ?? undefined;
  for (const key of ['minEpisodes', 'maxEpisodes', 'maxMinutes', 'minScore', 'maxScore', 'minMembers', 'maxMembers']) {
    raw[key] = numeric(key);
  }
  raw['airing'] = params.get('airing') ?? undefined;
  raw['season'] = params.get('season') ?? undefined;
  raw['source'] = params.get('source') ?? undefined;
  raw['rating'] = params.get('rating') ?? undefined;
  raw['list'] = params.get('list') ?? undefined;
  if (params.has('library')) raw['library'] = params.get('library') === '1' || params.get('library') === 'true';
  if (params.has('hideDismissed')) raw['hideDismissed'] = !['0', 'false'].includes(params.get('hideDismissed') ?? '');
  raw['sort'] = params.get('sort') ?? undefined;
  return normalizeFilters(raw, year);
}

export function presets(year = new Date().getFullYear()): Preset[] {
  const preset = (id: string, label: string, description: string, overrides: Partial<Filters>): Preset =>
    ({ id, label, description, filters: normalizeFilters({ ...defaultFilters(year), ...overrides }, year) });
  return [
    preset('gems', 'Joyas ocultas', 'Nota alta con pocos miembros en la última década',
      { from: year - 10, to: year - 1, minScore: 7.8, maxMembers: 100_000, airing: 'finished_airing', sort: 'score' }),
    preset('weekend', 'Maratón de fin de semana', 'Series cortas (hasta 12 episodios) y bien valoradas',
      { from: year - 9, to: year, maxEpisodes: 12, minScore: 7, airing: 'finished_airing', sort: 'score' }),
    preset('classics', 'Clásicos de los 90', 'Títulos valorados estrenados entre 1990 y 1999',
      { from: 1990, to: 1999, minScore: 7.5, sort: 'score' }),
    preset('shorts', 'Cortos', 'Títulos completos que se ven en una sesión (hasta 2 h)',
      { from: year - 9, to: year, maxMinutes: 120, minScore: 7, sort: 'score' }),
    preset('airing', 'En emisión', 'Títulos que se están emitiendo ahora mismo',
      { from: year - 1, to: year, airing: 'currently_airing', sort: 'popular' }),
    preset('original', 'Anime original', 'Historias originales, sin adaptación previa',
      { from: year - 9, to: year, source: 'original', sort: 'score' })
  ];
}

export function activeChips(filters: Filters, year: number, tagNames: ReadonlyMap<number, string>,
                             formatNames: ReadonlyMap<string, string>): FilterChip[] {
  const chips: FilterChip[] = [];
  const def = defaultFilters(year);
  const tagLabel = (id: number) => tagNames.get(id) ?? '#' + id;
  const formatLabel = (id: string) => formatNames.get(id) ?? id;
  if (filters.q.trim()) {
    chips.push({ key: 'q', label: 'Título: ' + filters.q.trim(), remove: f => { f.q = ''; } });
  }
  if (filters.from !== def.from || filters.to !== def.to) {
    chips.push({ key: 'years', label: 'Años ' + filters.from + '–' + filters.to,
      remove: f => { f.from = def.from; f.to = def.to; } });
  }
  if (filters.include.length) {
    chips.push({ key: 'include', label: 'Incluye: ' + filters.include.map(tagLabel).join(', '),
      remove: f => { f.include = []; f.match = 'all'; } });
  }
  if (filters.exclude.length) {
    chips.push({ key: 'exclude', label: 'Excluye: ' + filters.exclude.map(tagLabel).join(', '),
      remove: f => { f.exclude = []; } });
  }
  if (filters.match === 'any' && filters.include.length > 1) {
    chips.push({ key: 'match', label: 'Coincidencia: cualquiera', remove: f => { f.match = 'all'; } });
  }
  if (filters.formats.length) {
    chips.push({ key: 'formats', label: 'Formato: ' + filters.formats.map(formatLabel).join(', '),
      remove: f => { f.formats = []; } });
  }
  if (filters.excludeFormats.length) {
    chips.push({ key: 'excludeFormats', label: 'Sin formato: ' + filters.excludeFormats.map(formatLabel).join(', '),
      remove: f => { f.excludeFormats = []; } });
  }
  if (filters.studio.trim()) {
    chips.push({ key: 'studio', label: 'Estudio: ' + filters.studio.trim(), remove: f => { f.studio = ''; } });
  }
  if (filters.minEpisodes !== null) {
    chips.push({ key: 'minEpisodes', label: 'Mín. ' + filters.minEpisodes + ' episodios', remove: f => { f.minEpisodes = null; } });
  }
  if (filters.maxEpisodes !== null) {
    chips.push({ key: 'maxEpisodes', label: 'Máx. ' + filters.maxEpisodes + ' episodios', remove: f => { f.maxEpisodes = null; } });
  }
  if (filters.maxMinutes !== null) {
    chips.push({ key: 'maxMinutes', label: 'Hasta ' + filters.maxMinutes + ' min', remove: f => { f.maxMinutes = null; } });
  }
  if (filters.minScore !== null) {
    chips.push({ key: 'minScore', label: 'Nota mín. ' + filters.minScore, remove: f => { f.minScore = null; } });
  }
  if (filters.maxScore !== null) {
    chips.push({ key: 'maxScore', label: 'Nota máx. ' + filters.maxScore, remove: f => { f.maxScore = null; } });
  }
  if (filters.minMembers !== null) {
    chips.push({ key: 'minMembers', label: 'Mín. ' + filters.minMembers.toLocaleString('es') + ' miembros',
      remove: f => { f.minMembers = null; } });
  }
  if (filters.maxMembers !== null) {
    chips.push({ key: 'maxMembers', label: 'Máx. ' + filters.maxMembers.toLocaleString('es') + ' miembros',
      remove: f => { f.maxMembers = null; } });
  }
  if (filters.airing) {
    const label = AIRING_OPTIONS.find(option => option.id === filters.airing)?.name ?? filters.airing;
    chips.push({ key: 'airing', label: 'Emisión: ' + label, remove: f => { f.airing = ''; } });
  }
  if (filters.season) {
    const label = SEASON_OPTIONS.find(option => option.id === filters.season)?.name ?? filters.season;
    chips.push({ key: 'season', label: 'Temporada: ' + label, remove: f => { f.season = ''; } });
  }
  if (filters.source) {
    const label = SOURCE_OPTIONS.find(option => option.id === filters.source)?.name ?? filters.source;
    chips.push({ key: 'source', label: 'Fuente: ' + label, remove: f => { f.source = ''; } });
  }
  if (filters.rating) {
    const label = RATING_OPTIONS.find(option => option.id === filters.rating)?.name ?? filters.rating;
    chips.push({ key: 'rating', label: 'Clasificación: ' + label, remove: f => { f.rating = ''; } });
  }
  if (filters.list) {
    const label = LIST_OPTIONS.find(option => option.id === filters.list)?.name ?? filters.list;
    chips.push({ key: 'list', label: 'Mi lista MAL: ' + label, remove: f => { f.list = ''; } });
  }
  if (filters.library) {
    chips.push({ key: 'library', label: 'Solo disponible en Nehli', remove: f => { f.library = false; } });
  }
  if (!filters.hideDismissed) {
    chips.push({ key: 'hideDismissed', label: 'Mostrar descartados', remove: f => { f.hideDismissed = true; } });
  }
  return chips;
}
