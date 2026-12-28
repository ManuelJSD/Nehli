import {
  activeChips, defaultFilters, filterError, filtersToQuery, GENRE_NAMES, MAX_VIEWS, normalizeFilters,
  presets, queryToConfig, sanitizeView, sanitizeViewName, sanitizeViews, stateToQuery, toApiFilters
} from './trakt-discovery-filters';

describe('trakt-discovery-filters', () => {
  const year = 2026;

  it('crea filtros por defecto válidos y con descartados ocultos', () => {
    const filters = defaultFilters();
    expect(filters).toEqual({
      include: [], exclude: [], match: 'all', from: null, to: null,
      minScore: null, maxScore: null, minVotes: null, maxVotes: null,
      minRuntime: null, maxRuntime: null, status: '', certification: '',
      language: '', country: '', network: '', list: '', library: false,
      hideDismissed: true, sort: 'popular'
    });
    expect(filterError(filters, year)).toBe('');
  });

  it('normaliza filtros incompletos, inválidos y rangos cruzados', () => {
    const filters = normalizeFilters({
      include: ['drama', 'drama', 'inventado', 7], exclude: 'horror',
      match: 'any', from: 2020, to: 2018, minScore: 7.456, maxScore: 6,
      minVotes: 500, maxVotes: 200, minRuntime: 90, maxRuntime: 60,
      status: 'ended', certification: ' TV-MA<script> ', language: 'ES', country: 'us',
      network: '  HBO  ', list: 'watchlist', library: true, hideDismissed: false,
      sort: 'score'
    }, year);
    expect(filters.include).toEqual(['drama']);
    expect(filters.exclude).toEqual([]);
    expect(filters.match).toBe('any');
    expect(filters.from).toBe(2020);
    expect(filters.to).toBeNull();
    expect(filters.minScore).toBe(7.46);
    expect(filters.maxScore).toBeNull();
    expect(filters.minVotes).toBe(500);
    expect(filters.maxVotes).toBeNull();
    expect(filters.minRuntime).toBe(90);
    expect(filters.maxRuntime).toBeNull();
    expect(filters.status).toBe('ended');
    expect(filters.certification).toBe('TV-MAscript');
    expect(filters.language).toBe('es');
    expect(filters.country).toBe('us');
    expect(filters.network).toBe('HBO');
    expect(filters.list).toBe('watchlist');
    expect(filters.library).toBeTrue();
    expect(filters.hideDismissed).toBeFalse();
    expect(filters.sort).toBe('score');
    expect(filterError(filters, year)).toBe('');
  });

  it('descarta valores fuera de rango al normalizar', () => {
    const filters = normalizeFilters({
      from: 1800, to: year + 10, minScore: 0, maxScore: '8',
      minVotes: 1.5, maxVotes: -2, minRuntime: 0, maxRuntime: 20_000,
      status: 'inventado', list: 'favoritos', sort: 'nope', language: 'eng', country: 'españa'
    }, year);
    expect(filters.from).toBeNull();
    expect(filters.to).toBeNull();
    expect(filters.minScore).toBeNull();
    expect(filters.maxScore).toBeNull();
    expect(filters.minVotes).toBeNull();
    expect(filters.maxVotes).toBeNull();
    expect(filters.minRuntime).toBeNull();
    expect(filters.maxRuntime).toBeNull();
    expect(filters.status).toBe('');
    expect(filters.list).toBe('');
    expect(filters.sort).toBe('popular');
    expect(filters.language).toBe('');
    expect(filters.country).toBe('');
  });

  it('valida años, notas, votos, duración y textos antes de consultar', () => {
    expect(filterError({ ...defaultFilters(), from: 1800 }, year)).toContain('1870');
    expect(filterError({ ...defaultFilters(), from: year + 6 }, year)).toContain('1870');
    expect(filterError({ ...defaultFilters(), from: 2020, to: 2010 }, year)).toContain('anterior');
    expect(filterError({ ...defaultFilters(), minScore: 9, maxScore: 8 }, year)).toContain('nota');
    expect(filterError({ ...defaultFilters(), minVotes: 100, maxVotes: 50 }, year)).toContain('votos');
    expect(filterError({ ...defaultFilters(), minRuntime: 120, maxRuntime: 90 }, year)).toContain('duración');
    expect(filterError({ ...defaultFilters(), minRuntime: 1.5 }, year)).toContain('duración');
    expect(filterError({ ...defaultFilters(), certification: '<script>' }, year)).toContain('clasificación');
    expect(filterError({ ...defaultFilters(), language: 'esp' }, year)).toContain('idioma');
    expect(filterError({ ...defaultFilters(), country: 'españa' }, year)).toContain('país');
    expect(filterError({ ...defaultFilters(), network: 'x'.repeat(81) }, year)).toContain('80');
  });

  it('convierte filtros al contrato de la API con ceros para los vacíos', () => {
    const empty = toApiFilters(defaultFilters());
    expect(empty).toEqual({
      include: [], exclude: [], match: 'all', from: 0, to: 0, minScore: 0, maxScore: 0,
      minVotes: 0, maxVotes: 0, minRuntime: 0, maxRuntime: 0, status: '', certification: '',
      language: '', country: '', network: '', list: '', library: false, hideDismissed: true,
      sort: 'popular'
    });
    const full = toApiFilters(normalizeFilters({
      include: ['drama'], exclude: ['horror'], match: 'any', from: 2000, to: 2010,
      minScore: 7, maxScore: 9, minVotes: 100, maxVotes: 5000, minRuntime: 30, maxRuntime: 90,
      status: 'ended', certification: 'TV-MA', language: 'ES', country: 'MX', network: ' HBO ',
      list: 'watchlist', library: true, hideDismissed: false, sort: 'votes'
    }, year));
    expect(full).toEqual({
      include: ['drama'], exclude: ['horror'], match: 'any', from: 2000, to: 2010,
      minScore: 7, maxScore: 9, minVotes: 100, maxVotes: 5000, minRuntime: 30, maxRuntime: 90,
      status: 'ended', certification: 'TV-MA', language: 'es', country: 'mx', network: 'HBO',
      list: 'watchlist', library: true, hideDismissed: false, sort: 'votes'
    });
  });

  it('serializa y recupera el estado completo desde la URL', () => {
    const config = {
      kind: 'show' as const, chart: 'trending' as const, query: 'Lost',
      filters: normalizeFilters({
        include: ['drama', 'mystery'], exclude: ['horror'], match: 'any', from: 2000, to: 2010,
        minScore: 7.5, minVotes: 100, minRuntime: 30, maxRuntime: 90, status: 'ended',
        certification: 'TV-MA', language: 'en', country: 'us', network: 'HBO',
        list: 'watchlist', library: true, hideDismissed: false, sort: 'score'
      }, year)
    };
    const query = stateToQuery(config);
    expect(query).toContain('kind=show');
    expect(query).toContain('chart=trending');
    expect(query).toContain('q=Lost');
    expect(query).toContain('include=drama%2Cmystery');
    expect(query).toContain('hideDismissed=0');
    expect(queryToConfig('?' + query, year)).toEqual(config);
    expect(queryToConfig('', year)).toBeNull();
    expect(queryToConfig('?foo=bar', year)).toBeNull();
    expect(queryToConfig('?kind=book&chart=unknown&from=abc', year)).toEqual({
      kind: 'movie', chart: 'popular', query: '', filters: defaultFilters()
    });
    expect(filtersToQuery(defaultFilters())).toBe('');
  });

  it('construye chips resolubles para cada filtro activo', () => {
    const filters = normalizeFilters({
      include: ['drama', 'mystery'], exclude: ['horror'], match: 'any', from: 2000, to: 2010,
      minScore: 7, maxScore: 9, minVotes: 1000, maxVotes: 5000, minRuntime: 30, maxRuntime: 90,
      status: 'ended', certification: 'TV-MA', language: 'es', country: 'mx', network: 'HBO',
      list: 'watched', library: true, hideDismissed: false
    }, year);
    const chips = activeChips(filters);
    expect(chips.map(chip => chip.key)).toEqual([
      'years', 'include', 'exclude', 'match', 'minScore', 'maxScore', 'minVotes', 'maxVotes',
      'minRuntime', 'maxRuntime', 'status', 'certification', 'language', 'country', 'network',
      'list', 'library', 'hideDismissed'
    ]);
    expect(chips.find(chip => chip.key === 'include')?.label).toContain('Drama');
    for (const chip of chips) chip.remove(filters);
    expect(filters).toEqual(defaultFilters());
    expect(GENRE_NAMES['science-fiction']).toBe('Ciencia ficción');
  });

  it('define presets válidos y distintos con sus filtros normalizados', () => {
    const list = presets(year);
    expect(list.length).toBeGreaterThanOrEqual(6);
    expect(new Set(list.map(preset => preset.id)).size).toBe(list.length);
    for (const preset of list) {
      expect(['movie', 'show']).toContain(preset.kind);
      expect(['popular', 'trending']).toContain(preset.chart);
      expect(filterError(preset.filters, year)).toBe('');
    }
    const gems = list.find(preset => preset.id === 'gems');
    expect(gems?.filters.minVotes).toBeGreaterThan(0);
    expect(gems?.filters.maxVotes).toBeGreaterThan(0);
    expect(list.find(preset => preset.id === 'shows')?.filters.status).toBe('returning series');
  });

  it('normaliza nombres y configuración de vistas, incluidas las antiguas locales', () => {
    expect(sanitizeViewName('  Joyas ocultas  ')).toBe('Joyas ocultas');
    expect(sanitizeViewName('')).toBe('');
    expect(sanitizeViewName('a'.repeat(61))).toBe('');
    expect(sanitizeViewName('con/barras')).toBe('');
    expect(sanitizeViewName(42)).toBe('');

    const legacy = sanitizeView({
      name: 'Antigua', type: 'show', chart: 'trending', query: 'Dark',
      filters: { genre: 'mystery', status: 'ended', from: 2017, to: 2020, score: 8, minutes: 60, inLibrary: true, sort: 'recent' }
    }, year);
    expect(legacy).toEqual({
      name: 'Antigua', isDefault: false,
      config: {
        kind: 'show', chart: 'trending', query: 'Dark',
        filters: {
          ...defaultFilters(), include: ['mystery'], status: 'ended', from: 2017, to: 2020,
          minScore: 8, maxRuntime: 60, library: true, sort: 'newest'
        }
      }
    });

    const modern = sanitizeView({
      name: 'Moderna', isDefault: true,
      config: { kind: 'movie', chart: 'popular', query: 'Dune', filters: { include: ['science-fiction'], sort: 'votes' } }
    }, year);
    expect(modern?.config.filters.include).toEqual(['science-fiction']);
    expect(modern?.config.filters.sort).toBe('votes');
    expect(sanitizeView({ name: 'Mala', config: { kind: 'book', chart: 'popular' } }, year)).toBeNull();
    expect(sanitizeView({ name: 'Mala', type: 'book', chart: 'popular', filters: {} }, year)).toBeNull();
  });

  it('sanea listas de vistas, deduplica nombres y conserva una sola predeterminada', () => {
    const views = sanitizeViews([
      { name: 'Una', isDefault: true, config: { kind: 'movie', chart: 'popular', filters: {} } },
      { name: 'una', isDefault: true, config: { kind: 'movie', chart: 'popular', filters: {} } },
      { name: 'Dos', isDefault: true, config: { kind: 'show', chart: 'popular', filters: {} } },
      { name: 'Sin config' },
      ...Array.from({ length: MAX_VIEWS }, (_, index) => ({
        name: 'Extra ' + index, config: { kind: 'movie', chart: 'popular', filters: {} }
      }))
    ], year);
    expect(views.length).toBe(MAX_VIEWS);
    expect(views.map(view => view.name)).toEqual(['Una', 'Dos', ...Array.from({ length: MAX_VIEWS - 2 }, (_, index) => 'Extra ' + index)]);
    expect(views.filter(view => view.isDefault).map(view => view.name)).toEqual(['Una']);
    expect(sanitizeViews('nope', year)).toEqual([]);
  });
});
