# Plan de mejora de Música

Alcance: `frontend/src/app/components/music/`, `frontend/src/app/services/music.service.ts`, `frontend/src/app/services/music-player.service.ts`, `backend/src/routes/musica.js` y los controladores/utilitarios de música. El objetivo es completar la gestión de listas, añadir navegación profunda por la biblioteca, recuperar el historial de escucha y dejar preparadas las siguientes fases de descubrimiento y reproducción.

Verificación: `node --test src/tests/test_music_collections.js src/tests/test_music_recommendations.js src/tests/test_music_utils.js src/tests/test_youtube_metadata.js` en `backend`; `npm run test:ci` y `npm run build:local` en `frontend`.

## Fases

### Fase 1. Listas, historial, artistas y URL (completada)

- [x] Backend `routes/musica.js`:
  - `DELETE /api/musica/playlists/:id` con validación de id, comprobación de propiedad y 404 si no existe.
  - `PUT /api/musica/playlists/new` permite crear listas vacías desde la interfaz.
  - `GET /api/musica/history` devuelve las reproducciones locales y de YouTube del usuario con `plays` y `lastPlayed`.
- [x] `MusicService`: métodos `history()` y `deletePlaylist(id)`, tipos de historial y evento `playlistsChanged$` para refrescar «Mis listas».
- [x] `MusicPlayerComponent`: al guardar la cola como lista notifica a la vista de Música para que aparezca sin recargar.
- [x] Lógica pura y pruebas:
  - `music-url.ts` y `music-url.spec.ts`: parseo/construcción del estado de la vista en la URL (vista, álbum, pista, artista, carpeta, lista, búsqueda y filtro de artista) y claves estables.
  - `music-library.ts` y `music-library.spec.ts`: agrupación de álbumes y pistas por artista normalizando mayúsculas y acentos, portada representativa y orden alfabético.
  - `backend/src/tests/test_music_collections.js`: creación vacía, actualización, validación y borrado de listas por cuenta, y respuesta de historial.
- [x] «Mis listas»:
  - crear listas vacías, renombrar, eliminar con confirmación y reproducir desde cualquier pista de la lista;
  - contador de pistas y duración total estimada;
  - refresco automático de listas cuando se guarda una cola desde el reproductor;
  - estado seleccionado accesible (`aria-pressed`) y favoritos con «Reproducir favoritos».
- [x] «Recientes»: vista con escuchas locales (resueltas contra el catálogo) y de YouTube Music, contador de reproducciones, reproducción desde una entrada y botón para reproducir las recientes.
- [x] «Artistas»: cuadrícula de artistas con búsqueda, ficha con álbumes y canciones, acciones «Reproducir», «Aleatorio» y «Radio», y enlace desde la ficha de un álbum.
- [x] Estado en la URL:
  - vistas y selecciones sincronizadas con los parámetros (`view`, `album`, `track`, `artist`, `folder`, `list`, `q`, `filterArtist`, `youtubeQuery`, `exclude`);
  - navegación atrás/adelante y enlaces compartibles;
  - búsqueda con retardo de 250 ms y reemplazo de historial para no llenar el historial del navegador.
- [x] Verificación: `node --test src/tests/test_music_collections.js src/tests/test_music_recommendations.js`, `npm run test:ci` y `npm run build:local` en frontend.

### Fase 2. Descubrimiento y radio (completada)

- [x] Llevar los votos «Me gusta / No me interesa» de la radio al servidor y reutilizarlos en «Para ti».
- [x] Enriquecer las recomendaciones locales (álbumes relacionados, décadas, variedad de artistas, decaimiento de recencia en playlists).
- [x] Mostrar esqueletos de carga y evitar repeticiones entre actualizaciones de «Para ti».
- [x] Añadir menú de acciones a las filas de YouTube recomendadas (cola, radio, importar para admin).
- [x] Agrupar metadatos de YouTube en una petición por lotes.

### Fase 3. Reproductor y cola (completada)

- [x] Panel de cola con pista actual, historial, salto directo, vaciar cola y duración total.
- [x] Mini-reproductor móvil y vista ampliada «Ahora suena».
- [x] Atajos de teclado y temporizador de apagado.
- [x] Letras locales `.lrc` o integración con LRCLIB.
- [x] Sincronizar Media Session y controles del sistema cuando YouTube se reproduce incrustado.
- [x] Soportar pistas de YouTube en favoritos y listas (ampliar modelo con origen y migración).

### Fase 4. Rendimiento, robustez y acabado (completada)

- [x] Separar estado del catálogo y carga de pistas; paginación o carga diferida y pausa del sondeo con pestaña oculta.
- [x] Enriquecimiento de portadas en paralelo con progreso visible y reintentos persistentes.
- [x] Recuperar trabajos de importación de YouTube al volver a la página y mensajes de error accionables (`yt-dlp` ausente, etc.).
- [x] Usar los tokens de diseño globales en lugar de colores duplicados, esqueletos, resaltado de la pista actual y estados vacíos con acción.
- [x] Pruebas de componente del flujo de listas y del reproductor.

## Diferido

- Títulos de las escuchas de YouTube: el modelo `music_youtube_listening` solo guarda artista e id, así que el historial de YouTube muestra el artista y la miniatura del vídeo.
