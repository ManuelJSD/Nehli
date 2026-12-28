import {
  Filters, MAX_YEARS, activeChips, defaultFilters, filterYearError, filtersToQuery, normalizeFilters, optionName,
  presets, queryToFilters, toApiFilters
} from './explorar-filters';

describe('explorar-filters', () => {
  const year = 2026;
  const tagNames = new Map<number, string>([[1, 'Acción'], [4, 'Comedia'], [999, 'Misterio']]);
  const formatNames = new Map<string, string>([['tv', 'Serie de TV'], ['movie', 'Película'], ['ova', 'OVA']]);

  it('crea filtros por defecto coherentes con el año actual', () => {
    const filters = defaultFilters(year);
    expect(filters.from).toBe(year);
    expect(filters.to).toBe(year);
    expect(filters.q).toBe('');
    expect(filters.hideDismissed).toBeTrue();
    expect(filters.sort).toBe('popular');
    expect(filters.include).toEqual([]);
    expect(filters.minScore).toBeNull();
    expect(filterYearError(filters, year)).toBe('');
  });

  it('normaliza vistas antiguas e incompletas sin romper el contrato', () => {
    const filters = normalizeFilters({ from: 2020, to: 2021, include: [1, 1, 4, -3, 'x'] }, year);
    expect(filters.from).toBe(2020);
    expect(filters.to).toBe(2021);
    expect(filters.include).toEqual([1, 4]);
    expect(filters.formats).toEqual([]);
    expect(filters.excludeFormats).toEqual([]);
    expect(filters.hideDismissed).toBeTrue();
    expect(filters.sort).toBe('popular');
    expect(filters.match).toBe('all');
    expect(filters.library).toBeFalse();
    expect(filters.q).toBe('');
  });

  it('normaliza la búsqueda por título con recorte y longitud máxima', () => {
    expect(normalizeFilters({ q: '  Frieren  ' }, year).q).toBe('Frieren');
    expect(normalizeFilters({ q: '  ' + 'a'.repeat(120) + '  ' }, year).q).toBe('a'.repeat(100));
    expect(normalizeFilters({ q: 42 }, year).q).toBe('');
    expect(normalizeFilters({ q: null }, year).q).toBe('');
  });

  it('acota años y descarta valores inválidos al normalizar', () => {
    const clamped = normalizeFilters({ from: 1990, to: year, sort: 'inventado' }, year);
    expect(clamped.from).toBe(1990);
    expect(clamped.to).toBe(1990 + MAX_YEARS - 1);
    expect(clamped.sort).toBe('popular');

    const outOfRange = normalizeFilters({ from: 1800, to: year + 5 }, year);
    expect(outOfRange.from).toBe(year);
    expect(outOfRange.to).toBe(year);

    const normalized = normalizeFilters({
      formats: ['tv', 'inventado', 'movie', 'tv'],
      excludeFormats: ['ova', 'nope'],
      match: 'any',
      studio: '  MAPPA  ',
      minEpisodes: 12.5,
      maxEpisodes: 24,
      maxMinutes: 60000,
      minScore: 7.456,
      maxScore: 9.1,
      minMembers: 500,
      maxMembers: 5000,
      airing: 'currently_airing',
      season: 'spring',
      source: 'manga',
      rating: 'pg_13',
      list: 'completed',
      library: true,
      hideDismissed: false
    }, year);
    expect(normalized.formats).toEqual(['tv', 'movie']);
    expect(normalized.excludeFormats).toEqual(['ova']);
    expect(normalized.match).toBe('any');
    expect(normalized.studio).toBe('MAPPA');
    expect(normalized.minEpisodes).toBeNull();
    expect(normalized.maxEpisodes).toBe(24);
    expect(normalized.maxMinutes).toBe(60000);
    expect(normalized.minScore).toBe(7.46);
    expect(normalized.maxScore).toBe(9.1);
    expect(normalized.minMembers).toBe(500);
    expect(normalized.maxMembers).toBe(5000);
    expect(normalized.airing).toBe('currently_airing');
    expect(normalized.season).toBe('spring');
    expect(normalized.source).toBe('manga');
    expect(normalized.rating).toBe('pg_13');
    expect(normalized.list).toBe('completed');
    expect(normalized.library).toBeTrue();
    expect(normalized.hideDismissed).toBeFalse();
  });

  it('descarta mínimos mayores que sus máximos y opciones desconocidas', () => {
    const filters = normalizeFilters({
      minEpisodes: 30, maxEpisodes: 12, minScore: 9, maxScore: 8, minMembers: 900, maxMembers: 100,
      airing: 'nope', season: 'verano', source: 'libro', rating: 'x', list: 'otra',
      formats: 'tv', library: 'true', hideDismissed: 'false'
    }, year);
    expect(filters.minEpisodes).toBeNull();
    expect(filters.minScore).toBeNull();
    expect(filters.minMembers).toBeNull();
    expect(filters.airing).toBe('');
    expect(filters.season).toBe('');
    expect(filters.source).toBe('');
    expect(filters.rating).toBe('');
    expect(filters.list).toBe('');
    expect(filters.formats).toEqual([]);
    expect(filters.library).toBeFalse();
    expect(filters.hideDismissed).toBeTrue();
  });

  it('limita la longitud del estudio y acepta solo números enteros positivos', () => {
    const filters = normalizeFilters({
      studio: 'a'.repeat(200),
      minEpisodes: 0, maxEpisodes: -5, maxMinutes: 1.5, minScore: 0, maxScore: '8',
      minMembers: 0, maxMembers: 10.2
    }, year);
    expect(filters.studio.length).toBe(100);
    expect(filters.minEpisodes).toBeNull();
    expect(filters.maxEpisodes).toBeNull();
    expect(filters.maxMinutes).toBeNull();
    expect(filters.minScore).toBeNull();
    expect(filters.maxScore).toBeNull();
    expect(filters.minMembers).toBeNull();
    expect(filters.maxMembers).toBeNull();
  });

  it('valida el intervalo de años', () => {
    expect(filterYearError({ from: 1917, to: 1926 }, year)).toBe('');
    expect(filterYearError({ from: 2017, to: 2026 }, year)).toBe('');
    expect(filterYearError({ from: 2016, to: 2026 }, year)).toContain(String(MAX_YEARS));
    expect(filterYearError({ from: 1916, to: 1920 }, year)).not.toBe('');
    expect(filterYearError({ from: 2020, to: year + 3 }, year)).not.toBe('');
    expect(filterYearError({ from: 2022, to: 2020 }, year)).not.toBe('');
    expect(filterYearError({ from: 2020.5, to: 2021 }, year)).not.toBe('');
  });

  it('convierte filtros al payload de la API con ceros para valores vacíos', () => {
    const filters = normalizeFilters({
      from: 2010, to: 2015, q: '  Frieren  ', include: [1], formats: ['tv'], excludeFormats: ['movie'],
      studio: '  Kyoto Animation ', minScore: 7, maxEpisodes: 24, library: true, sort: 'score'
    }, year);
    const payload = toApiFilters(filters);
    expect(payload['from']).toBe(2010);
    expect(payload['to']).toBe(2015);
    expect(payload['q']).toBe('Frieren');
    expect(payload['minEpisodes']).toBe(0);
    expect(payload['maxEpisodes']).toBe(24);
    expect(payload['maxMinutes']).toBe(0);
    expect(payload['minScore']).toBe(7);
    expect(payload['maxScore']).toBe(0);
    expect(payload['minMembers']).toBe(0);
    expect(payload['maxMembers']).toBe(0);
    expect(payload['studio']).toBe('Kyoto Animation');
    expect(payload['include']).toEqual([1]);
    expect(payload['formats']).toEqual(['tv']);
    expect(payload['excludeFormats']).toEqual(['movie']);
    expect(payload['hideDismissed']).toBeTrue();
    (payload['include'] as number[]).push(4);
    expect(filters.include).toEqual([1]);
  });

  it('serializa y recupera filtros desde la URL sin pérdidas', () => {
    const filters = normalizeFilters({
      from: 2018, to: 2024, q: 'Frieren & compañía', include: [1, 4], exclude: [999], match: 'any',
      formats: ['tv', 'movie'], excludeFormats: ['ova'], studio: 'MAPPA & Cía',
      minEpisodes: 12, maxEpisodes: 24, maxMinutes: 120, minScore: 7.5, maxScore: 9.25,
      minMembers: 5000, maxMembers: 250000, airing: 'finished_airing', season: 'fall',
      source: 'original', rating: 'r', list: 'plan_to_watch', library: true, hideDismissed: false,
      sort: 'episodes_asc'
    }, year);
    const query = filtersToQuery(filters, year);
    const restored = queryToFilters(query, year);
    expect(restored).not.toBeNull();
    expect(restored as Filters).toEqual(filters);
    expect(queryToFilters('?' + query, year) as Filters).toEqual(filters);
  });

  it('omite en la URL los valores por defecto', () => {
    const filters = defaultFilters(year);
    const query = filtersToQuery(filters, year);
    expect(query).toBe('from=' + year + '&to=' + year);
    expect(queryToFilters(query, year)).toEqual(filters);
    expect(queryToFilters('', year)).toBeNull();
    expect(queryToFilters('pagina=3&otro=1', year)).toBeNull();
  });

  it('tolera parámetros de URL parciales o inválidos', () => {
    const partial = queryToFilters('from=2020&q=Steins%3BGate&include=1,abc,4&minScore=7.5&library=1&hideDismissed=0&sort=score', year);
    expect(partial).not.toBeNull();
    expect(partial?.from).toBe(2020);
    expect(partial?.to).toBe(year);
    expect(partial?.q).toBe('Steins;Gate');
    expect(partial?.include).toEqual([1, 4]);
    expect(partial?.minScore).toBe(7.5);
    expect(partial?.library).toBeTrue();
    expect(partial?.hideDismissed).toBeFalse();
    expect(partial?.sort).toBe('score');

    const invalid = queryToFilters('from=abc&to=&maxEpisodes=x&source=nope&sort=nada', year);
    expect(invalid?.from).toBe(year);
    expect(invalid?.maxEpisodes).toBeNull();
    expect(invalid?.source).toBe('');
    expect(invalid?.sort).toBe('popular');
  });

  it('ofrece presets válidos y distintos entre sí', () => {
    const list = presets(year);
    expect(list.length).toBeGreaterThanOrEqual(6);
    expect(new Set(list.map(preset => preset.id)).size).toBe(list.length);
    for (const preset of list) {
      expect(filterYearError(preset.filters, year)).toBe('');
      expect(preset.label.length).toBeGreaterThan(0);
      expect(preset.description.length).toBeGreaterThan(0);
    }
    const byId = new Map(list.map(preset => [preset.id, preset.filters]));
    expect(byId.get('classics')?.from).toBe(1990);
    expect(byId.get('classics')?.to).toBe(1999);
    expect(byId.get('shorts')?.maxMinutes).toBe(120);
    expect(byId.get('gems')?.maxMembers).toBe(100_000);
    expect(byId.get('original')?.source).toBe('original');
    expect(byId.get('airing')?.airing).toBe('currently_airing');
    expect(byId.get('weekend')?.maxEpisodes).toBe(12);
  });

  it('genera chips de filtros activos y sus acciones de borrado', () => {
    expect(activeChips(defaultFilters(year), year, tagNames, formatNames)).toEqual([]);

    const filters = normalizeFilters({
      from: 2018, to: 2024, q: '  Frieren  ', include: [1, 4, 999], match: 'any', exclude: [77],
      formats: ['tv', 'ova'], excludeFormats: ['movie'], studio: 'MAPPA',
      minEpisodes: 12, maxEpisodes: 24, maxMinutes: 120, minScore: 7.5, maxScore: 9,
      minMembers: 1000, maxMembers: 100000, airing: 'finished_airing', season: 'winter',
      source: 'manga', rating: 'pg_13', list: 'watching', library: true, hideDismissed: false
    }, year);
    const chips = activeChips(filters, year, tagNames, formatNames);
    const keys = chips.map(chip => chip.key);
    expect(keys).toEqual([
      'q', 'years', 'include', 'exclude', 'match', 'formats', 'excludeFormats', 'studio', 'minEpisodes', 'maxEpisodes',
      'maxMinutes', 'minScore', 'maxScore', 'minMembers', 'maxMembers', 'airing', 'season', 'source', 'rating',
      'list', 'library', 'hideDismissed'
    ]);
    const labels = new Map(chips.map(chip => [chip.key, chip.label]));
    expect(labels.get('q')).toBe('Título: Frieren');
    expect(labels.get('library')).toBe('Solo disponible en Nehli');
    expect(labels.get('years')).toBe('Años 2018–2024');
    expect(labels.get('include')).toBe('Incluye: Acción, Comedia, Misterio');
    expect(labels.get('exclude')).toBe('Excluye: #77');
    expect(labels.get('formats')).toBe('Formato: Serie de TV, OVA');
    expect(labels.get('excludeFormats')).toBe('Sin formato: Película');
    expect(labels.get('minScore')).toBe('Nota mín. 7.5');
    expect(labels.get('minMembers')).toBe('Mín. ' + (1000).toLocaleString('es') + ' miembros');
    expect(labels.get('airing')).toBe('Emisión: Terminada');
    expect(labels.get('hideDismissed')).toBe('Mostrar descartados');

    const mutable = normalizeFilters(filters, year);
    for (const chip of activeChips(mutable, year, tagNames, formatNames)) chip.remove(mutable);
    // Quitar el chip de coincidencia vuelve a «all», pero no borra los incluidos.
    expect(mutable.from).toBe(year);
    expect(mutable.to).toBe(year);
    expect(mutable.q).toBe('');
    expect(mutable.include).toEqual([]);
    expect(mutable.exclude).toEqual([]);
    expect(mutable.match).toBe('all');
    expect(mutable.formats).toEqual([]);
    expect(mutable.excludeFormats).toEqual([]);
    expect(mutable.studio).toBe('');
    expect(mutable.minEpisodes).toBeNull();
    expect(mutable.maxEpisodes).toBeNull();
    expect(mutable.maxMinutes).toBeNull();
    expect(mutable.minScore).toBeNull();
    expect(mutable.maxScore).toBeNull();
    expect(mutable.minMembers).toBeNull();
    expect(mutable.maxMembers).toBeNull();
    expect(mutable.airing).toBe('');
    expect(mutable.season).toBe('');
    expect(mutable.source).toBe('');
    expect(mutable.rating).toBe('');
    expect(mutable.list).toBe('');
    expect(mutable.library).toBeFalse();
    expect(mutable.hideDismissed).toBeTrue();
  });

  it('solo muestra el chip de coincidencia cuando aporta información', () => {
    const single = normalizeFilters({ include: [1], match: 'any' }, year);
    expect(activeChips(single, year, tagNames, formatNames).map(chip => chip.key)).toEqual(['include']);
    const all = normalizeFilters({ include: [1, 4], match: 'all' }, year);
    expect(activeChips(all, year, tagNames, formatNames).map(chip => chip.key)).toEqual(['include']);
  });

  it('resuelve nombres de opciones con valor alternativo', () => {
    expect(optionName([{ id: 'tv', name: 'Serie de TV' }], 'tv')).toBe('Serie de TV');
    expect(optionName([{ id: 'tv', name: 'Serie de TV' }], 'movie', 'Sin datos')).toBe('Sin datos');
    expect(optionName([], 'x')).toBe('x');
  });
});
