import type { TraktChart, TraktKind } from '../../services/trakt.service';

export interface TraktFilters {
  include: string[];
  exclude: string[];
  match: 'all' | 'any';
  from: number | null;
  to: number | null;
  minScore: number | null;
  maxScore: number | null;
  minVotes: number | null;
  maxVotes: number | null;
  minRuntime: number | null;
  maxRuntime: number | null;
  status: string;
  certification: string;
  language: string;
  country: string;
  network: string;
  list: string;
  library: boolean;
  hideDismissed: boolean;
  sort: string;
}

export interface ExploreViewConfig {
  kind: TraktKind;
  chart: TraktChart;
  query: string;
  filters: TraktFilters;
}

export interface SavedView {
  name: string;
  config: ExploreViewConfig;
  isDefault: boolean;
}

export interface TraktPreset extends ExploreViewConfig {
  id: string;
  label: string;
  description: string;
}

export interface FilterChip {
  key: string;
  label: string;
  remove: (filters: TraktFilters) => void;
}

export interface Option {
  id: string;
  name: string;
}

export const MAX_VIEWS = 30;
export const MAX_QUERY = 120;

export const GENRES = [
  'action', 'adventure', 'animation', 'biography', 'comedy', 'crime', 'documentary', 'drama',
  'family', 'fantasy', 'film-noir', 'game-show', 'history', 'home-and-garden', 'horror', 'music',
  'musical', 'mystery', 'news', 'reality', 'romance', 'science-fiction', 'short', 'sport',
  'talk-show', 'thriller', 'war', 'western'
] as const;

export const GENRE_NAMES: Readonly<Record<string, string>> = {
  action: 'Acción', adventure: 'Aventuras', animation: 'Animación', biography: 'Biografía',
  comedy: 'Comedia', crime: 'Crimen', documentary: 'Documental', drama: 'Drama',
  family: 'Familiar', fantasy: 'Fantasía', 'film-noir': 'Cine negro', 'game-show': 'Concurso',
  history: 'Historia', 'home-and-garden': 'Hogar y jardín', horror: 'Terror', music: 'Música',
  musical: 'Musical', mystery: 'Misterio', news: 'Noticias', reality: 'Telerrealidad',
  romance: 'Romance', 'science-fiction': 'Ciencia ficción', short: 'Cortometraje', sport: 'Deporte',
  'talk-show': 'Talk show', thriller: 'Suspense', war: 'Bélico', western: 'Wéstern'
};

export const STATUS_OPTIONS: readonly Option[] = [
  { id: '', name: 'Cualquiera' },
  { id: 'returning series', name: 'En emisión' },
  { id: 'planned', name: 'Prevista' },
  { id: 'in production', name: 'En producción' },
  { id: 'ended', name: 'Terminada' },
  { id: 'canceled', name: 'Cancelada' },
  { id: 'upcoming', name: 'Próximamente' }
];

export const SORT_OPTIONS: readonly Option[] = [
  { id: 'popular', name: 'Orden de Trakt' },
  { id: 'score', name: 'Mejor puntuación' },
  { id: 'score_asc', name: 'Peor puntuación' },
  { id: 'newest', name: 'Más recientes' },
  { id: 'oldest', name: 'Más antiguos' },
  { id: 'runtime', name: 'Más largos primero' },
  { id: 'runtime_asc', name: 'Más cortos primero' },
  { id: 'votes', name: 'Más votados' },
  { id: 'title', name: 'Título (A–Z)' },
  { id: 'random', name: 'Aleatorio' }
];

export const LIST_OPTIONS: readonly Option[] = [
  { id: '', name: 'Todos' },
  { id: 'watchlist', name: 'En mi watchlist' },
  { id: 'watched', name: 'Ya vistos' },
  { id: 'unwatched', name: 'Sin ver' }
];

const STATUS_IDS = new Set(STATUS_OPTIONS.map(option => option.id));
const SORT_IDS = new Set(SORT_OPTIONS.map(option => option.id));
const LIST_IDS = new Set(LIST_OPTIONS.map(option => option.id));
const GENRE_IDS = new Set<string>(GENRES);
const KINDS: readonly TraktKind[] = ['movie', 'show'];
const CHARTS: readonly TraktChart[] = ['popular', 'trending'];

const QUERY_KEYS = [
  'kind', 'chart', 'q', 'from', 'to', 'include', 'exclude', 'match', 'minScore', 'maxScore',
  'minVotes', 'maxVotes', 'minRuntime', 'maxRuntime', 'status', 'certification', 'language',
  'country', 'network', 'list', 'library', 'hideDismissed', 'sort'
];

export function defaultFilters(): TraktFilters {
  return {
    include: [], exclude: [], match: 'all', from: null, to: null,
    minScore: null, maxScore: null, minVotes: null, maxVotes: null,
    minRuntime: null, maxRuntime: null, status: '', certification: '',
    language: '', country: '', network: '', list: '', library: false,
    hideDismissed: true, sort: 'popular'
  };
}

export function genreName(genre: string): string {
  return GENRE_NAMES[genre] ?? genre.replaceAll('-', ' ');
}

export function optionName(options: readonly Option[], id: string, fallback = ''): string {
  return options.find(option => option.id === id)?.name ?? (fallback || id);
}

function finite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function whole(value: unknown, min: number, max: number): number | null {
  const number = finite(value);
  return number !== null && Number.isInteger(number) && number >= min && number <= max ? number : null;
}

function score(value: unknown): number | null {
  const number = finite(value);
  return number !== null && number > 0 && number <= 10 ? Math.round(number * 100) / 100 : null;
}

function stringList(value: unknown, allowed: Set<string>): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((item): item is string => typeof item === 'string' && allowed.has(item)))];
}

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

export function normalizeFilters(raw: unknown, year = new Date().getFullYear()): TraktFilters {
  const base = defaultFilters();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  const data = raw as Record<string, unknown>;
  let from = whole(data['from'], 1870, year + 5);
  let to = whole(data['to'], 1870, year + 5);
  if (from !== null && to !== null && from > to) to = null;
  const minScore = score(data['minScore']);
  let maxScore = score(data['maxScore']);
  if (minScore !== null && maxScore !== null && minScore > maxScore) maxScore = null;
  const minVotes = whole(data['minVotes'], 1, 100_000_000);
  let maxVotes = whole(data['maxVotes'], 1, 100_000_000);
  if (minVotes !== null && maxVotes !== null && minVotes > maxVotes) maxVotes = null;
  const minRuntime = whole(data['minRuntime'], 1, 10_000);
  let maxRuntime = whole(data['maxRuntime'], 1, 10_000);
  if (minRuntime !== null && maxRuntime !== null && minRuntime > maxRuntime) maxRuntime = null;
  const certification = text(data['certification'], 20).replace(/[^A-Za-z0-9 +/.-]/g, '');
  const language = (typeof data['language'] === 'string' ? data['language'].trim() : '').toLowerCase();
  const country = (typeof data['country'] === 'string' ? data['country'].trim() : '').toLowerCase();
  const status = typeof data['status'] === 'string' && STATUS_IDS.has(data['status']) ? data['status'] : '';
  const list = typeof data['list'] === 'string' && LIST_IDS.has(data['list']) ? data['list'] : '';
  const sort = typeof data['sort'] === 'string' && SORT_IDS.has(data['sort']) ? data['sort'] : base.sort;
  return {
    include: stringList(data['include'], GENRE_IDS),
    exclude: stringList(data['exclude'], GENRE_IDS),
    match: data['match'] === 'any' ? 'any' : 'all',
    from, to, minScore, maxScore, minVotes, maxVotes, minRuntime, maxRuntime,
    status, certification,
    language: /^[a-z]{2}$/.test(language) ? language : '',
    country: /^[a-z]{2}$/.test(country) ? country : '',
    network: text(data['network'], 80),
    list, library: data['library'] === true, hideDismissed: data['hideDismissed'] !== false, sort
  };
}

export function yearError(filters: Pick<TraktFilters, 'from' | 'to'>, year = new Date().getFullYear()): string {
  const invalid = (value: unknown) => value !== null && value !== undefined &&
    (typeof value !== 'number' || !Number.isInteger(value) || value < 1870 || value > year + 5);
  if (invalid(filters.from) || invalid(filters.to)) {
    return 'Introduce años entre 1870 y ' + (year + 5) + ', o deja el campo vacío.';
  }
  return filters.from !== null && filters.to !== null && filters.from > filters.to
    ? 'El año inicial debe ser anterior o igual al final.' : '';
}

export function rangeError(filters: TraktFilters): string {
  const badInteger = (value: unknown, max: number) => value !== null && value !== undefined &&
    (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > max);
  const badScore = (value: unknown) => value !== null && value !== undefined &&
    (typeof value !== 'number' || !Number.isFinite(value) || value < 1 || value > 10);
  if (badScore(filters.minScore) || badScore(filters.maxScore)) return 'Las notas deben estar entre 1 y 10.';
  if (filters.minScore !== null && filters.maxScore !== null && filters.minScore > filters.maxScore) {
    return 'La nota mínima no puede superar la máxima.';
  }
  if (badInteger(filters.minVotes, 100_000_000) || badInteger(filters.maxVotes, 100_000_000)) {
    return 'Los votos deben ser números enteros positivos.';
  }
  if (filters.minVotes !== null && filters.maxVotes !== null && filters.minVotes > filters.maxVotes) {
    return 'El mínimo de votos no puede superar el máximo.';
  }
  if (badInteger(filters.minRuntime, 10_000) || badInteger(filters.maxRuntime, 10_000)) {
    return 'La duración debe ser un número entero de minutos mayor que cero.';
  }
  if (filters.minRuntime !== null && filters.maxRuntime !== null && filters.minRuntime > filters.maxRuntime) {
    return 'La duración mínima no puede superar la máxima.';
  }
  if (filters.certification.length > 20 || !/^[A-Za-z0-9 +/.-]*$/.test(filters.certification)) {
    return 'La clasificación solo puede tener letras, números, espacios y + / . - (máximo 20).';
  }
  if (filters.language && !/^[a-z]{2}$/i.test(filters.language)) return 'El idioma debe ser un código de dos letras (por ejemplo, es).';
  if (filters.country && !/^[a-z]{2}$/i.test(filters.country)) return 'El país debe ser un código de dos letras (por ejemplo, mx).';
  if (filters.network.length > 80) return 'La cadena o plataforma debe tener como máximo 80 caracteres.';
  return '';
}

export function filterError(filters: TraktFilters, year = new Date().getFullYear()): string {
  return yearError(filters, year) || rangeError(filters);
}

export function toApiFilters(filters: TraktFilters): Record<string, unknown> {
  return {
    include: [...filters.include], exclude: [...filters.exclude], match: filters.match,
    from: filters.from ?? 0, to: filters.to ?? 0,
    minScore: filters.minScore ?? 0, maxScore: filters.maxScore ?? 0,
    minVotes: filters.minVotes ?? 0, maxVotes: filters.maxVotes ?? 0,
    minRuntime: filters.minRuntime ?? 0, maxRuntime: filters.maxRuntime ?? 0,
    status: filters.status, certification: filters.certification.trim(),
    language: filters.language.trim().toLowerCase(), country: filters.country.trim().toLowerCase(),
    network: filters.network.trim(), list: filters.list, library: filters.library,
    hideDismissed: filters.hideDismissed, sort: filters.sort
  };
}

export function filtersToQuery(filters: TraktFilters): string {
  const params = new URLSearchParams();
  if (filters.include.length) params.set('include', filters.include.join(','));
  if (filters.exclude.length) params.set('exclude', filters.exclude.join(','));
  if (filters.match !== 'all') params.set('match', filters.match);
  if (filters.from !== null) params.set('from', String(filters.from));
  if (filters.to !== null) params.set('to', String(filters.to));
  for (const key of ['minScore', 'maxScore', 'minVotes', 'maxVotes', 'minRuntime', 'maxRuntime'] as const) {
    const value = filters[key];
    if (value !== null) params.set(key, String(value));
  }
  if (filters.status) params.set('status', filters.status);
  if (filters.certification.trim()) params.set('certification', filters.certification.trim());
  if (filters.language.trim()) params.set('language', filters.language.trim().toLowerCase());
  if (filters.country.trim()) params.set('country', filters.country.trim().toLowerCase());
  if (filters.network.trim()) params.set('network', filters.network.trim());
  if (filters.list) params.set('list', filters.list);
  if (filters.library) params.set('library', '1');
  if (!filters.hideDismissed) params.set('hideDismissed', '0');
  if (filters.sort !== 'popular') params.set('sort', filters.sort);
  return params.toString();
}

export function stateToQuery(config: ExploreViewConfig): string {
  const params = new URLSearchParams(filtersToQuery(config.filters));
  params.set('kind', config.kind);
  params.set('chart', config.chart);
  if (config.query.trim()) params.set('q', config.query.trim());
  return params.toString();
}

export function queryToConfig(query: string, year = new Date().getFullYear()): ExploreViewConfig | null {
  const params = new URLSearchParams(query.replace(/^\?/, ''));
  if (!QUERY_KEYS.some(key => params.has(key))) return null;
  const raw: Record<string, unknown> = {};
  const numeric = (key: string) => {
    const value = params.get(key);
    if (value === null || value.trim() === '') return undefined;
    const number = Number(value);
    return Number.isFinite(number) ? number : undefined;
  };
  const list = (key: string) => {
    const value = params.get(key);
    return value === null ? undefined : value.split(',').filter(Boolean);
  };
  raw['include'] = list('include');
  raw['exclude'] = list('exclude');
  raw['match'] = params.get('match') ?? undefined;
  for (const key of ['from', 'to', 'minScore', 'maxScore', 'minVotes', 'maxVotes', 'minRuntime', 'maxRuntime']) {
    raw[key] = numeric(key);
  }
  for (const key of ['status', 'certification', 'language', 'country', 'network', 'list', 'sort']) {
    raw[key] = params.get(key) ?? undefined;
  }
  if (params.has('library')) raw['library'] = ['1', 'true'].includes(params.get('library') ?? '');
  if (params.has('hideDismissed')) raw['hideDismissed'] = !['0', 'false'].includes(params.get('hideDismissed') ?? '');
  const kind = params.get('kind');
  const chart = params.get('chart');
  return {
    kind: KINDS.includes(kind as TraktKind) ? kind as TraktKind : 'movie',
    chart: CHARTS.includes(chart as TraktChart) ? chart as TraktChart : 'popular',
    query: (params.get('q') ?? '').trim().slice(0, MAX_QUERY),
    filters: normalizeFilters(raw, year)
  };
}

export function sanitizeViewName(value: unknown): string {
  if (typeof value !== 'string') return '';
  const name = value.trim();
  return name.length > 0 && name.length <= 60 && !/[\\/\u0000-\u001f]/.test(name) ? name : '';
}

export function sanitizeViewConfig(raw: unknown, year = new Date().getFullYear()): ExploreViewConfig | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const data = raw as Record<string, unknown>;
  const kind = data['kind'];
  const chart = data['chart'];
  if (!KINDS.includes(kind as TraktKind) || !CHARTS.includes(chart as TraktChart)) return null;
  const source = data['filters'];
  return {
    kind: kind as TraktKind,
    chart: chart as TraktChart,
    query: typeof data['query'] === 'string' ? data['query'].trim().slice(0, MAX_QUERY) : '',
    filters: normalizeFilters(source && typeof source === 'object' && !Array.isArray(source) ? source : data, year)
  };
}

function legacyViewConfig(raw: Record<string, unknown>, year: number): ExploreViewConfig | null {
  const type = raw['type'];
  const chart = raw['chart'];
  if (!KINDS.includes(type as TraktKind) || !CHARTS.includes(chart as TraktChart)) return null;
  const old = raw['filters'];
  if (!old || typeof old !== 'object' || Array.isArray(old)) return null;
  const data = old as Record<string, unknown>;
  const sortMap: Record<string, string> = {
    ranking: 'popular', score: 'score', recent: 'newest', runtime: 'runtime_asc', title: 'title'
  };
  const genre = typeof data['genre'] === 'string' && GENRE_IDS.has(data['genre']) ? [data['genre']] : [];
  return {
    kind: type as TraktKind,
    chart: chart as TraktChart,
    query: typeof raw['query'] === 'string' ? raw['query'].trim().slice(0, MAX_QUERY) : '',
    filters: normalizeFilters({
      include: genre,
      status: data['status'],
      from: data['from'],
      to: data['to'],
      minScore: data['score'],
      maxRuntime: data['minutes'],
      library: data['inLibrary'] === true,
      sort: sortMap[String(data['sort'])] ?? 'popular'
    }, year)
  };
}

export function sanitizeView(raw: unknown, year = new Date().getFullYear()): SavedView | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const data = raw as Record<string, unknown>;
  const name = sanitizeViewName(data['name']);
  if (!name) return null;
  const config = sanitizeViewConfig(data['config'], year) ?? legacyViewConfig(data, year);
  if (!config) return null;
  return { name, config, isDefault: data['isDefault'] === true };
}

export function sanitizeViews(raw: unknown, year = new Date().getFullYear(), limit = MAX_VIEWS): SavedView[] {
  if (!Array.isArray(raw)) return [];
  const used = new Set<string>();
  const views: SavedView[] = [];
  let hasDefault = false;
  for (const entry of raw) {
    if (views.length >= limit) break;
    const view = sanitizeView(entry, year);
    if (!view || used.has(view.name.toLowerCase())) continue;
    const isDefault = view.isDefault && !hasDefault;
    if (isDefault) hasDefault = true;
    used.add(view.name.toLowerCase());
    views.push({ ...view, isDefault });
  }
  return views;
}

function preset(year: number, id: string, label: string, description: string, kind: TraktKind,
                 chart: TraktChart, overrides: Partial<TraktFilters>): TraktPreset {
  return {
    id, label, description, kind, chart, query: '',
    filters: normalizeFilters({ ...defaultFilters(), ...overrides }, year)
  };
}

export function presets(year = new Date().getFullYear()): TraktPreset[] {
  return [
    preset(year, 'gems', 'Joyas ocultas', 'Películas recientes muy valoradas y con menos de 20.000 votos',
      'movie', 'popular', { from: year - 10, to: year - 1, minScore: 7.5, minVotes: 300, maxVotes: 20_000, sort: 'score' }),
    preset(year, 'tonight', 'Para esta noche', 'Películas de hasta dos horas, bien valoradas y recientes',
      'movie', 'popular', { from: year - 10, to: year, minScore: 7, maxRuntime: 120, sort: 'score' }),
    preset(year, 'classics', 'Clásicos de los 90', 'Películas valoradas estrenadas entre 1990 y 1999',
      'movie', 'popular', { from: 1990, to: 1999, minScore: 7.5, sort: 'score' }),
    preset(year, 'shows', 'Series en emisión', 'Series que se están emitiendo y gustan a la crítica',
      'show', 'popular', { from: year - 10, to: year, status: 'returning series', minScore: 7, sort: 'score' }),
    preset(year, 'short-shows', 'Capítulos ligeros', 'Series con episodios de 45 minutos o menos',
      'show', 'popular', { from: year - 15, to: year, maxRuntime: 45, minScore: 7, sort: 'score' }),
    preset(year, 'horror', 'Terror para maratón', 'Películas de terror mejor valoradas de las últimas dos décadas',
      'movie', 'popular', { from: year - 20, to: year, include: ['horror'], minScore: 6.5, sort: 'score' })
  ];
}

export function activeChips(filters: TraktFilters): FilterChip[] {
  const chips: FilterChip[] = [];
  const label = (options: readonly Option[], id: string) => optionName(options, id, id);
  if (filters.from !== null || filters.to !== null) {
    const from = filters.from ?? 1870;
    const to = filters.to ?? new Date().getFullYear() + 5;
    chips.push({
      key: 'years', label: 'Años ' + from + '–' + to,
      remove: f => { f.from = null; f.to = null; }
    });
  }
  if (filters.include.length) {
    chips.push({
      key: 'include', label: 'Incluye: ' + filters.include.map(genreName).join(', '),
      remove: f => { f.include = []; f.match = 'all'; }
    });
  }
  if (filters.exclude.length) {
    chips.push({
      key: 'exclude', label: 'Excluye: ' + filters.exclude.map(genreName).join(', '),
      remove: f => { f.exclude = []; }
    });
  }
  if (filters.match === 'any' && filters.include.length > 1) {
    chips.push({ key: 'match', label: 'Coincidencia: cualquiera', remove: f => { f.match = 'all'; } });
  }
  if (filters.minScore !== null) {
    chips.push({ key: 'minScore', label: 'Nota mín. ' + filters.minScore, remove: f => { f.minScore = null; } });
  }
  if (filters.maxScore !== null) {
    chips.push({ key: 'maxScore', label: 'Nota máx. ' + filters.maxScore, remove: f => { f.maxScore = null; } });
  }
  if (filters.minVotes !== null) {
    chips.push({ key: 'minVotes', label: 'Mín. ' + filters.minVotes.toLocaleString('es') + ' votos', remove: f => { f.minVotes = null; } });
  }
  if (filters.maxVotes !== null) {
    chips.push({ key: 'maxVotes', label: 'Máx. ' + filters.maxVotes.toLocaleString('es') + ' votos', remove: f => { f.maxVotes = null; } });
  }
  if (filters.minRuntime !== null) {
    chips.push({ key: 'minRuntime', label: 'Mín. ' + filters.minRuntime + ' min', remove: f => { f.minRuntime = null; } });
  }
  if (filters.maxRuntime !== null) {
    chips.push({ key: 'maxRuntime', label: 'Hasta ' + filters.maxRuntime + ' min', remove: f => { f.maxRuntime = null; } });
  }
  if (filters.status) {
    chips.push({ key: 'status', label: 'Estado: ' + label(STATUS_OPTIONS, filters.status), remove: f => { f.status = ''; } });
  }
  if (filters.certification.trim()) {
    chips.push({ key: 'certification', label: 'Clasificación: ' + filters.certification.trim(), remove: f => { f.certification = ''; } });
  }
  if (filters.language.trim()) {
    chips.push({ key: 'language', label: 'Idioma: ' + filters.language.trim().toUpperCase(), remove: f => { f.language = ''; } });
  }
  if (filters.country.trim()) {
    chips.push({ key: 'country', label: 'País: ' + filters.country.trim().toUpperCase(), remove: f => { f.country = ''; } });
  }
  if (filters.network.trim()) {
    chips.push({ key: 'network', label: 'Cadena: ' + filters.network.trim(), remove: f => { f.network = ''; } });
  }
  if (filters.list) {
    chips.push({ key: 'list', label: 'Mi Trakt: ' + label(LIST_OPTIONS, filters.list), remove: f => { f.list = ''; } });
  }
  if (filters.library) {
    chips.push({ key: 'library', label: 'En mi biblioteca', remove: f => { f.library = false; } });
  }
  if (!filters.hideDismissed) {
    chips.push({ key: 'hideDismissed', label: 'Mostrar descartados', remove: f => { f.hideDismissed = true; } });
  }
  return chips;
}
