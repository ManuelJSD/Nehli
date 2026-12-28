# Plan de mejora de «Explorar anime»

Alcance: mejoras propuestas para la página `frontend/src/app/components/myanime/pages/explorar/`, su componente de presentación `anime-discovery`, las tarjetas y la ficha (`tarjetas`, `anime-detail`), y el endpoint `POST /api/mal/explore` con sus rutas auxiliares en `backend/src/routes/mal.js`.

## Fases

### Fase 1. Núcleo de filtros y backend

- [x] Crear `backend/src/utils/animeExplore.js` con:
  - validación y normalización de filtros (`parseExploreFilters`) reutilizable por Explorar y por las vistas guardadas;
  - filtrado en memoria (`matchesFilters`) con los filtros nuevos;
  - ordenación (`sortItems`) con todos los órdenes nuevos y semilla para «Aleatorio»;
  - paginación (`paginate`), sorteo ponderado (`pickWeighted`) y limitador de concurrencia (`createLimiter`).
- [x] Ampliar `backend/src/utils/mal.js`:
  - pedir `source`, `rating` y `broadcast` en las consultas de temporada y lista del usuario;
  - mapear en `animeResults` los campos `source`, `rating`, `season`, `members` y `broadcast` (manteniendo `popularity`).
- [x] Reescribir `POST /api/mal/explore`:
  - filtros nuevos: episodios mínimos, nota máxima, temporada, fuente, clasificación, miembros mín./máx., formatos excluidos y ocultar descartados;
  - resultados parciales si falla alguna temporada (`Promise.allSettled`) con aviso;
  - ordenación y paginación en servidor (`limit`, `offset`, `total`, `more`);
  - sorteo con más orígenes (`allListed`), historial (`excludeIds`), reinicio (`reset`) y ponderación (`weighted`);
  - caché de temporadas en dos niveles: memoria + disco con `metadataCache`, TTL 15 min y limitador de peticiones concurrentes a MAL.
- [x] Modelo `backend/src/models/animeView.js` y rutas `/api/mal/views`:
  - `GET /views`, `PUT /views/:name`, `DELETE /views/:name`, `POST /views/:name/rename`, `PUT /views/:name/default`;
  - máximo 30 vistas, validación de nombre y de filtros, una única vista predeterminada.
- [x] Tests backend:
  - `test_anime_explore.js` para normalización, filtros, ordenaciones, paginación y sorteo;
  - actualizar `test_mal.js` (sorteo con descartados) y `package.json`.

### Fase 2. Frontend de Explorar

- [x] Crear `explorar-filters.ts` (lógica pura y testeable):
  - interfaz `Filters`, valores por defecto, normalización/versionado de vistas antiguas y validación de años;
  - serialización a payload de API y a parámetros de URL;
  - presets de descubrimiento («Joyas ocultas», «Maratón de fin de semana», «Clásicos de los 90», «Cortos», «En emisión», «Anime original»);
  - chips de filtros activos.
- [x] `explorar.component.ts` / `.html`:
  - filtros nuevos en «Más filtros», `datalist` de estudios, chips activos con borrado y estado vacío con acciones para relajar filtros;
  - URL sincronizada (enlaces compartibles), última búsqueda en `localStorage` y botón de restaurar;
  - paginación real contra el servidor («Ver más títulos»), orden en servidor, cancelación de peticiones y aviso de resultados parciales;
  - vistas guardadas sincronizadas con el backend (con caché/fallback local y migración de las existentes): abrir, actualizar, duplicar, renombrar, eliminar, predeterminada, exportar/importar JSON;
  - comparador ampliado: más filas, resaltado del mejor valor, resumen, vaciar, persistencia y añadir desde la ficha;
  - sorteo: más orígenes, historial sin repetición, «Me lo apunto», ponderado e indicaciones;
  - acciones rápidas en tarjetas: «No me interesa», «Pendiente» y «Más como este»;
  - sección «Recomendado para ti» con `/api/mal/for-you` y descartes.
- [x] `anime-discovery`:
  - carga con esqueletos, aviso de resultados parciales y hueco para estado vacío personalizado;
  - pasar `compare`, selección y «Más como este» a la ficha.
- [x] `tarjetas`: insignia «En Nehli», formato/duración/estudios, acciones rápidas opcionales.
- [x] `anime-detail`: botones «Comparar» y «Más como este» cuando la página los habilita.
- [x] Estilos en `explorar.component.css`, `tarjetas.component.css`, `anime-discovery.component.css` y `anime-detail.component.css`.
- [x] Test frontend `explorar-filters.spec.ts`.

### Fase 3. Rendimiento, accesibilidad y verificación

- [x] Cerrar menús desplegables con Escape y clic fuera; enfocar el encabezado de resultados al buscar; anunciar recuento.
- [x] `MalService`: métodos tipados para vistas y filtros, y ampliación de `AnimeCard`.
- [x] Ejecutar `npm test` en backend, `npm run test:ci` y `npm run build` en frontend.
- [x] Repasar el plan marcando lo completado y anotar lo diferido.

### Fase 4. Paridad funcional, acciones y UX

- [x] Backend:
  - `POST /api/mal/explore` acepta `q` (búsqueda por título en MyAnimeList con campos detallados, hasta 4 páginas, reintento sin token ante 401 y aviso de resultados parciales) y la combina con filtros, descartes y disponibilidad local; con `q` se ignora el intervalo de años.
  - Nueva ruta `GET /api/mal/related/:id` con `MalService.related`/`mal.relatedAnime` (recomendaciones y relaciones de MAL deduplicadas, sin el propio título, hasta 18, con descartes filtrados y enriquecimiento de lista/biblioteca).
- [x] Acciones completas en tarjetas, ficha, sorteo y recomendaciones: reproducir episodio local, «Me lo apunto», comparar, «Más como este» y «No me interesa»; la ficha muestra disponibilidad, episodios locales, fuente, clasificación, temporada, miembros y enlace a MAL, y se cierra al pulsar fuera.
- [x] Sección «Más como este» con estados de carga/error, «Usar como filtros», «Reintentar» y «Cerrar»; panel de títulos descartados paginado con «Restaurar» y «Ver más»; recomendaciones con caché local de 6 h invalidada al descartar/restaurar y acciones completas.
- [x] Filtros y UX: campo «Buscar por título» con chip propio, etiqueta «Solo disponible en Nehli», chips activos con borrado, «Mostrar descartados» en el estado vacío, «Copiar enlace», persistencia local de paneles desplegables y barra de acciones fija en la ficha en móvil.
- [x] Tests: backend con búsqueda por título (detalles, reintento 401, filtros, parciales) y ruta de relacionados; frontend con normalización/serialización/chips de `q` y etiqueta de filtro de biblioteca.
- [x] Verificación: backend `npm.cmd test` (110 pruebas), frontend `npm.cmd run test:ci` (108 pruebas) y `npm.cmd run build` correctos.

## Decisiones y límites

- **«Me gusta»**: se materializa con «Más como este» (búsqueda positiva inmediata) y «No me interesa» (descarte persistente reutilizando `anime_dismissals`), más el panel «Recomendado para ti». No se añade un modelo opaco de puntuaciones implícitas.
- **Alertas de búsquedas guardadas**: se posponen. Nehli no tiene infraestructura de notificaciones ni planificador de tareas en segundo plano para avisar cuando entren títulos nuevos; las vistas guardadas y la sincronización con la cuenta sí entran en este plan.
- **Carga progresiva**: se implementa paginación real en servidor y esqueleto de carga; no se hace streaming por temporadas para no complicar el contrato HTTP.
- **Datos de próximo episodio**: se muestra el horario semanal de emisión (`broadcast`) cuando MyAnimeList lo proporciona; no se consulta el calendario completo por cada resultado.

## Estado

- Fases 1 a 4 implementadas. El sorteo, las vistas guardadas, los filtros nuevos, la búsqueda por título y los relacionados están cubiertos por pruebas de backend; la lógica de filtros, URLs, presets, chips y formato de horario está cubierta por pruebas de frontend.
- Verificación final: backend `npm.cmd test` (110 pruebas), frontend `npm.cmd run test:ci` (108 pruebas) y `npm.cmd run build` correctos.
- Las alertas de búsquedas guardadas quedan pospuestas según la decisión anterior. Los enlaces con slug de título no se añaden porque la ficha es un diálogo sin ruta propia y los filtros ya viajan en la URL. El resto del plan está completado.
