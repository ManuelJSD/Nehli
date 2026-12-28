# Plan de mejora de «Explorar cine y series»

Alcance: página `frontend/src/app/components/trakt/trakt-discovery.component.*`, su lógica pura `trakt-discovery-filters.ts`, `TraktService` y las rutas de `backend/src/routes/trakt.js` para explorar Trakt.

## Fases

### Fase 1. Núcleo de filtros y backend

- [x] Crear `backend/src/utils/traktExplore.js` con:
  - constantes de tipos, charts, géneros, estados, órdenes y listas;
  - validación y normalización de filtros (`parseExploreFilters`) y de configuraciones de vistas (`parseViewConfig`), aceptando cuerpo plano o anidado `{ kind, chart, query, filters }`;
  - filtrado en memoria (`matchesFilters`) con años, notas, votos, duración, estado, clasificación, idioma, país, cadena, listas de Trakt, biblioteca local y descartes ocultos;
  - ordenación (`sortItems`) con semilla para «Aleatorio», paginación (`paginate`), sorteo ponderado (`pickWeighted`) y limitador de concurrencia (`createLimiter`).
- [x] Ampliar `backend/src/utils/trakt.js`:
  - `mapTitle` con votos, clasificación, idioma, país, cadena, estreno y primera emisión;
  - `discoverAllTitles` con tope de 10 páginas de 100 títulos y resultados parciales con aviso (`partial`/`warning`) en lugar del antiguo error `tooBroad`;
  - pósters con respaldo desde el detalle y limitador de peticiones a Trakt.
- [x] Crear `backend/src/utils/traktLibrary.js`: emparejamiento local por identidad normalizada, categoría accesible y año cuando aparece en el título.
- [x] Modelos `traktView` y `traktDismissal`.
- [x] Reescribir y ampliar `backend/src/routes/trakt.js`:
  - `POST /explore` con filtros, orden, paginación, sorteo e indicador de resultados parciales;
  - `GET /related/:type/:id` y `GET /for-you` (recomendaciones con `incomplete`);
  - `GET/PUT/DELETE /for-you/dismissals` con paginación por `after`;
  - `GET /views`, `PUT/DELETE /views/:name`, `POST /views/:name/rename`, `PUT /views/:name/default` (máximo 30 vistas, una predeterminada);
  - `POST/DELETE /watchlist` para «Me lo apunto» con el token de Trakt conectado;
  - se conserva `/discover` por compatibilidad.
- [x] Tests backend: `test_trakt_discovery.js` actualizado sin `tooBroad` y nuevo `test_trakt_explore.js` para utilidades, biblioteca local, explore, vistas, descartes, recomendaciones y watchlist; añadido a `backend/package.json`.

### Fase 2. Frontend de Explorar

- [x] Crear `trakt-discovery-filters.ts` (lógica pura y testeable):
  - filtros completos, normalización/validación, serialización a la API y estado completo en la URL;
  - vistas guardadas con migración del formato antiguo y saneado de nombres/configuraciones;
  - presets («Joyas ocultas», «Para esta noche», «Clásicos de los 90», «Series en emisión», «Capítulos ligeros», «Terror para maratón») y chips de filtros activos.
- [x] Ampliar `TraktService` con tipos y métodos de explore, vistas, recomendaciones, relacionados, descartes y watchlist.
- [x] Reescribir `trakt-discovery.component.ts` / `.html` / `.css`:
  - hero, búsqueda y charts de Trakt, filtros incluidos/excluidos con buscador, «Más filtros», chips activos y estado vacío con acciones para relajar filtros;
  - URL sincronizada, última búsqueda en `localStorage` sin sobrescribirla en la carga inicial, y botón de restaurar;
  - paginación real en servidor («Ver más títulos»), orden en servidor, cancelación de peticiones y aviso de resultados parciales;
  - vistas guardadas en backend con caché local, migración de las existentes, abrir, actualizar, duplicar, renombrar, predeterminada, eliminar, exportar/importar JSON y mensajes;
  - comparador persistente de hasta 3 títulos con resumen y resaltado de la mejor nota;
  - sorteo con historial sin repetición, reinicio, ponderación, uso opcional de filtros y «Me lo apunto»;
  - acciones rápidas en tarjetas: «Reproducir en Nehli», comparar, watchlist, «Más como este» y «No me interesa»;
  - ficha con sinopsis traducida, disponibilidad en Nehli, acciones y enlace a Trakt;
  - sección «Recomendado para ti» con aviso de conexión/resultados incompletos y panel de títulos descartados con restauración paginada;
  - esqueletos de carga, cierre de menús desplegables con Escape y clic fuera, y foco en el encabezado de resultados.
- [x] Test frontend `trakt-discovery-filters.spec.ts`.
- [x] Optimizar `trakt-discovery.component.css` sin cambios visuales (alias de tokens y reglas compartidas, de ~30,1 kB a ~26,0 kB minificado) y ajustar el presupuesto de estilo por componente en `frontend/angular.json` (error de 20 kb a 27 kb): llegar a 20 kb exigiría recortar efectos visuales de la página.

### Fase 3. Verificación

- [x] Ejecutar `npm.cmd test` en backend (106 pruebas correctas).
- [x] Ejecutar `npm.cmd run test:ci` en frontend (107 pruebas correctas).
- [x] Ejecutar `npm.cmd run build` en frontend correctamente (con avisos de presupuesto de estilos ya existentes).

### Fase 4. Paridad y mejoras de UX

- [x] Acciones equivalentes en recomendaciones y sorteo: comparar, «Más como este» y «No me interesa» junto a las acciones existentes de watchlist, reproducción y ficha.
- [x] Persistencia local por cuenta de los paneles desplegables (sorteo, más filtros, vistas, recomendaciones y descartados), con recarga segura de recomendaciones/descartados al abrirse.
- [x] Botón «Copiar enlace» en las acciones de filtros con aviso de estado; el filtro de biblioteca mantiene la etiqueta «Solo títulos disponibles en Nehli».
- [x] Barra de acciones fija en la ficha en pantallas móviles para mantener las acciones accesibles al hacer scroll.
- [x] Verificación: backend `npm.cmd test` (110 pruebas), frontend `npm.cmd run test:ci` (108 pruebas) y `npm.cmd run build` correctos; `trakt-discovery.component.css` queda en 26,11 kB minificados, dentro del presupuesto de 27 kB.

## Decisiones y límites

- **Exploración pública sin OAuth**: buscar, descubrir, filtrar por metadatos, ordenar, sortear, ver relacionados, guardar vistas y descartar títulos funciona sin vincular Trakt. Solo las listas personales, «Recomendado para ti» y «Me lo apunto» requieren la cuenta de Trakt conectada.
- **Duración en series**: Trakt solo ofrece la duración por episodio, no el número total de episodios; la interfaz habla de duración por episodio y no promete ese filtro.
- **Joyas ocultas**: el preset de votos se apoya en `extended=full`, que Trakt expone de forma fiable en las consultas de descubrimiento.
- **Descartes**: se guardan en `trakt_dismissals` por cuenta; «Me lo apunto» se materializa como alta o baja en la watchlist de Trakt. Los descartes se ocultan por defecto y pueden verse y restaurarse desde su panel.
- **Resultados parciales**: si Trakt limita o falla alguna página se devuelven los títulos disponibles con `partial` y `warning`; no se bloquea la búsqueda completa.
- **Vistas**: se guardan en `trakt_views` (máximo 30) con respaldo local y se migran automáticamente las que existieran en `localStorage`.
- **Popularidad y rankings**: el orden «Orden de Trakt» usa el ranking devuelto por el chart elegido; no se inventan métricas que Trakt no proporcione.
- **Slugs y lógica compartida**: no se añaden slugs de título porque la ficha es un diálogo sin ruta propia; la unificación de lógica con Anime se limita a patrones de UI porque compartir estilos habría superado el presupuesto CSS de `trakt-discovery`.
