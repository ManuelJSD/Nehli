# Backend de Nehli

La API de Express conecta el catálogo local, la reproducción y la administración con MySQL. Las rutas públicas de la aplicación se montan bajo `/api`.

[Volver al inicio](../README.md) · [Guía del frontend](../frontend/README.md)

## Configuración

Ejecuta `npm ci` desde `backend/` y copia [`.env.example`](.env.example) a `.env`. El proceso carga ese archivo desde su directorio de trabajo. Arranca con `npm start`, o con `npm run dev` para usar Nodemon.

| Variable | Función |
| --- | --- |
| `HOST`, `PORT`, `NODE_ENV` | El backend escucha en `localhost:3000` y usa `production` por defecto. En desarrollo puedes usar `NODE_ENV=development`. Si los clientes acceden al puerto por LAN, configura `HOST` con la IP de la interfaz de la Raspberry. |
| `MYSQL_HOST`, `MYSQL_DATABASE`, `MYSQL_USER`, `MYSQL_PASSWORD` | Conexión MySQL. Crea la base antes de arrancar. Sequelize crea las tablas que faltan y usa `alter: false` al sincronizar. |
| `JWT_SECRET` | Secreto aleatorio para firmar sesiones. Cambiarlo invalida las sesiones existentes. |
| `CORS_ORIGIN` | Orígenes exactos permitidos, separados por comas. Son esquema, host y puerto, sin el prefijo `/nehli/`. |
| `PUBLIC_APP_URL` | URL completa de la interfaz para los enlaces de invitación y recuperación. Incluye `/nehli/` si corresponde. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Servidor y credenciales de correo. Para recuperación de contraseña, configura SMTP y comprueba que se entreguen los mensajes. |
| `VIDEO_FOLDER`, `MUSIC_FOLDER` | Rutas de las bibliotecas. Las relativas se resuelven desde el directorio de trabajo del backend. |
| `FFMPEG_PATH`, `FFPROBE_PATH`, `YT_DLP_PATH` | Rutas opcionales a ejecutables disponibles en el servidor. Por defecto se buscan `ffmpeg`, `ffprobe` y `yt-dlp` en el `PATH`. |
| `VIDEO_ENCODER`, `VAAPI_DEVICE` | Codificador de vídeo para preparaciones y transcodificación en directo. `auto` (por defecto) localiza y prueba `h264_v4l2m2m`, `h264_vaapi`, `h264_qsv` y `h264_nvenc`, y usa `libx264` por CPU si ninguno funciona. Puedes fijar `cpu` o un encoder concreto. `VAAPI_DEVICE` cambia el nodo VAAPI, por defecto `/dev/dri/renderD128`. `VIDEO_PREPARATION_ENCODER=cpu` se sigue respetando como alias heredado. |
| `CATALOG_INDEX_FOLDER` | Índices persistentes de vídeo y música. Por defecto, `~/.cache/nehli-index`. |
| `METADATA_CACHE_FOLDER`, `SEGMENT_CACHE_FOLDER` | Cachés de fichas, imágenes y segmentos HLS. Por defecto, `~/.cache/nehli-metadata` y `~/.cache/nehli-segments`. |
| `METADATA_OVERRIDE_FOLDER` | Fichas y portadas editadas desde Administración. Por defecto, `~/.local/share/nehli/metadata`. Conserva este directorio entre versiones. |
| `VIDEO_PREPARATION_FOLDER` | Directorio de las copias de vídeo preparadas y su cola. Por defecto, `~/.local/share/nehli/prepared-video`. Si lo cambias, detén el backend y mueve el contenido completo, incluido `queue.json`, antes de arrancarlo. |
| `LOCAL_MODEL_SETTINGS_FOLDER` | Configuración cifrada del modelo local. Por defecto, `~/.local/share/nehli/local-model`. Conserva `settings.enc` y `key` al trasladar la instalación. |
| `YOUTUBE_QUEUE_FILE` | Estado e historial de la cola de YouTube. Por defecto, `~/.local/share/nehli/youtube-jobs.json`. El usuario de PM2 necesita escribir en su directorio. |

El usuario del servicio necesita permiso para leer los medios y escribir en las cachés y en el directorio de ediciones. Dale escritura en Música si va a importar o gestionar archivos.

## Primer administrador

El registro web utiliza invitaciones. Tras iniciar la API por primera vez y comprobar que se crearon las tablas, puedes crear el primer administrador desde la consola del servidor. Ejecuta este bloque en **Bash**, desde `backend/`, con la misma configuración que usa la API. Sustituye el usuario y el correo por los tuyos.

```bash
read -rsp 'Contraseña del administrador: ' NEHLI_ADMIN_PASSWORD
printf '\n'
printf '%s' "$NEHLI_ADMIN_PASSWORD" | node -r dotenv/config -e '
  const fs = require("node:fs");
  const bcrypt = require("bcryptjs");
  const { cuentasModel } = require("./src/models");
  const { sequelize } = require("./src/config/mysql");
  const [username, email] = process.argv.slice(1);
  const password = fs.readFileSync(0, "utf8");
  async function create() {
    if (username.length < 4 || username.length > 24 || password.length < 4 || password.length > 24) {
      throw new Error("Usuario y contraseña deben tener entre 4 y 24 caracteres.");
    }
    const hash = await bcrypt.hash(password, 10);
    await cuentasModel.create({ username, email, password: hash, role: "admin" });
  }
  create().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  }).finally(() => sequelize.close());
' primer-admin admin@example.net
unset NEHLI_ADMIN_PASSWORD
```

A partir de ahí, usa **Administración** para generar invitaciones, aprobar usuarios si está activada esa opción y asignar roles y permisos.

## Vídeo y subtítulos

- Instala FFmpeg y FFprobe con los demultiplexores y decodificadores que necesites, además de `libx264` y `aac`. Verifica ambos ejecutables desde la cuenta del servicio.
- Nehli sirve MP4 compatibles directamente y puede generar HLS con vídeo H.264 hasta 1080p y audio AAC cuando es necesario. Puede copiar vídeo H.264 compatible al preparar HLS si los fotogramas clave permiten segmentarlo.
- Antes de transcodificar, Nehli prueba el encoder de hardware disponible (`h264_v4l2m2m`, `h264_vaapi`, `h264_qsv` o `h264_nvenc`) con una codificación corta y lo usa tanto en la cola de preparación como en la reproducción en vivo. Si el encoder falla durante un segmento, se reintenta con `libx264` y se vuelve a CPU durante unos minutos. El encoder activo aparece en **Administración → Estado del servidor**.
- Las pistas de texto se sirven como WebVTT. Las pistas de imagen se integran en el vídeo cuando se seleccionan. La transcodificación consume CPU, especialmente en equipos pequeños.
- Los índices persistentes permiten cargar el último catálogo al iniciar. **Administración** muestra el estado de los escaneos y permite volver a escanear.

La preparación comprueba el espacio del volumen de destino y exige una reserva de 5 GiB más una estimación del tamaño de la copia basada en el original. Si queda poco espacio, la cola conserva sus trabajos y se reanuda automáticamente cuando vuelve a haber espacio suficiente. Administración → Biblioteca → Preparar vídeos muestra el aviso y el total de las copias disponibles en disco.

## Fichas y portadas

Las fuentes incluyen MyAnimeList para anime, TVmaze para series y otras búsquedas de fichas y sinopsis según el tipo de contenido. Si no se encuentra una portada válida, Nehli puede generar una captura. Las correcciones del administrador se conservan en el directorio de ediciones.

También puedes guardar metadatos junto al medio. Usa `metadata.json` en la carpeta del título, o `Una película (2024).metadata.json` junto a `Una película (2024).mkv` si es un archivo suelto.

```json
{
  "title": "Una película",
  "year": 2024,
  "synopsis": "La sinopsis que quieres mostrar.",
  "genres": ["Drama"],
  "cover": "portada.webp"
}
```

Los campos son opcionales. Guarda la imagen junto al JSON. También se detectan imágenes JPG, PNG, WebP o GIF llamadas `poster`, `cover` o `portada` dentro de una carpeta de título, o con el mismo nombre base que un vídeo suelto.

## Música

- El catálogo recorre `MUSIC_FOLDER` y admite MP3, FLAC, WAV, M4A, Ogg, Opus, AAC, AIFF y WMA. Usa etiquetas de artista, álbum y pista. Admite carátulas incrustadas y archivos `cover`, `folder`, `front` o `portada` en JPG, PNG o WebP.
- El permiso de Música se aplica al catálogo, las carátulas, la reproducción y la descarga. La descarga entrega el archivo original.
- **Importar música** admite subida de archivos y enlaces directos HTTPS que el navegador puede leer. El límite de importación es de 100 MiB por archivo. El destino predeterminado es `Importaciones`.
- Para YouTube, instala [yt-dlp](https://github.com/yt-dlp/yt-dlp) y configura los [requisitos de extracción de YouTube](https://github.com/yt-dlp/yt-dlp/wiki/EJS) que apliquen a esa instalación. FFmpeg debe incluir un codificador MP3. Cada vídeo admite hasta 120 minutos de duración, 100 MiB por archivo y 15 minutos para descargarlo y convertirlo. Solo importa contenido para el que tengas autorización.
- YouTube Music usa el reproductor incrustado de YouTube cuando la interfaz se abre con un nombre de host (por ejemplo `http://servidor.local`). Si se abre mediante una dirección IP, YouTube rechaza la inserción y Nehli reproduce el audio a través del backend con `yt-dlp`; en ese caso debe estar instalado y accesible.
- La cola de YouTube procesa las listas pista por pista en el servidor. Conserva el avance al cerrar la página o reiniciar el backend. Puedes cancelar un trabajo y reintentar las pistas fallidas desde Administración.
- Si activas **Crear también en Mis listas**, la lista queda en tu cuenta, con el orden de YouTube. Nehli reutiliza pistas que reconoce por su identificador de YouTube en cualquier carpeta de Música.
- **Estado del servidor** muestra a los administradores el espacio libre, el tamaño de las cachés, las conversiones en curso y los fallos recientes de importación.
- **Archivos de Música** permite mover y renombrar pistas y carpetas. Las referencias en favoritos y listas se actualizan al moverlas o renombrarlas. Los elementos eliminados van a `.nehli-trash` dentro de la biblioteca. Para recuperarlos desde el sistema de archivos, consulta `.original.json` en el directorio correspondiente y devuelve el elemento a su ruta original.

## Copias y restauración

El panel exporta cuentas, permisos, progreso, preferencias, títulos guardados para más tarde, colecciones musicales y fichas editadas. La vista previa de restauración comprueba el archivo y detecta conflictos. Para exportar o ejecutar una restauración se pide la contraseña del administrador.

**Exportar base de datos (SQL)** descarga un volcado completo de las tablas de MySQL con su estructura y sus datos, listo para importar con el cliente de MySQL. Se genera en streaming y también requiere la contraseña del administrador.

Guarda el JSON y el volcado SQL en un lugar privado porque contienen datos de cuentas y hashes de contraseñas. Conserva por separado los medios, el archivo `.env` y una copia de MySQL según tu instalación.

## API

Swagger UI está disponible en `/documentation`. Este mapa resume las rutas por función. Los endpoints autenticados utilizan `Authorization: Bearer <token>`, y las rutas multimedia compatibles admiten también la cookie de sesión que establece el catálogo.

| Rutas bajo `/api` | Uso |
| --- | --- |
| `/auth`, `/account-access` | Inicio de sesión, registro con invitación y reto visual, perfil, invitaciones y recuperación. |
| `/access` | Permisos, aprobación de cuentas, configuración y escaneos. |
| `/video`, `/stream` | Fichas, portadas, editor y reproducción directa o HLS, pistas y diagnósticos. |
| `/progress`, `/preferences` | Progreso, episodios vistos y selección de pistas. |
| `/musica` | Catálogo, carátulas, audio, descarga, favoritos y listas. |
| `/music-import` | Carga de audio, destinos, gestión de archivos e importación de vídeos y listas de YouTube. |
| `/backups` | Exportación, vista previa y restauración de copias. |

## Despliegue con PM2

Usa Node.js 22 LTS. Si también vas a compilar el frontend en el equipo, usa 22.22.3 o posterior dentro de la rama 22. Desde el directorio de backend, instala las dependencias con `npm ci --omit=dev`. Configura `NODE_ENV=production` y los orígenes exactos de `CORS_ORIGIN`. Comprueba que el usuario del servicio puede ejecutar FFmpeg, FFprobe y, si corresponde, `yt-dlp`.

```bash
pm2 start src/app.js --name Nehli-backend
pm2 save
pm2 logs Nehli-backend --lines 30
```

En actualizaciones, ejecuta `pm2 restart Nehli-backend` desde el entorno donde está disponible PM2. Comprueba el catálogo y la reproducción con una cuenta real después de actualizar. Si usas proxy inverso para importar desde YouTube, configura su tiempo de espera para permitir una petición de hasta 15 minutos por pista.


### Actualizar Node.js en Raspberry Pi

1. Ejecuta `uname -m`. Para `armv7l`, descarga el binario oficial `linux-armv7l`. Para `aarch64`, usa `linux-arm64` si el sistema operativo es de 64 bits. Comprueba el archivo con `SHASUMS256.txt` de la misma versión y extrae el binario en una carpeta versionada.
2. Guarda la lista actual con `pm2 save` y conserva una copia de `~/.pm2/dump.pm2` y de la configuración de systemd. Comprueba con `systemctl cat pm2-<usuario>` qué instalación de PM2 y qué `PATH` usa el servicio al arrancar.
3. Pon el directorio `bin` de Node.js 22 al principio del `PATH` del servicio de PM2 y del entorno de despliegue. Si usas un override de systemd, conserva también los directorios que necesitan las demás aplicaciones. El `PATH` de tu sesión SSH y el del servicio se configuran por separado.
4. Recarga systemd con `sudo systemctl daemon-reload` y reinicia `pm2-<usuario>`. El reinicio afecta a todas las aplicaciones de esa instancia. Comprueba que `pm2 ls` las muestra en línea y revisa el binario real de Nehli con `readlink -f /proc/$(pm2 pid Nehli-backend)/exe`. Guarda la lista verificada con `pm2 save`.
5. Verifica que `curl -fsS http://127.0.0.1:3000/api/health/ready` devuelve `status: ready` y `mysql: up`, y abre el frontend. Si falla el arranque, recupera el override y el volcado anteriores, recarga systemd y reinicia PM2 con su configuración anterior.
### Versiones reproducibles desde Git

El despliegue reproducible usa un paquete local con el frontend compilado, el backend y una suma SHA-256. Si tienes las herramientas privadas de despliegue, puedes generar el paquete desde un commit o una etiqueta con `node scripts/build-release.mjs <referencia> release`.

En la Raspberry, conserva el `.env` y los directorios de datos del backend. Usa la instalación ya registrada en PM2. El usuario que despliega necesita escribir en el backend y en el directorio padre de la carpeta web. Si tus rutas difieren, configura `NEHLI_BACKEND_DIR`, `NEHLI_WEB_ROOT`, `NEHLI_PM2_NAME`, `NEHLI_HEALTH_URL` y `NEHLI_WEB_URL` para ese comando.

```bash
revision='<SHA completo de Git>'
archivo="nehli-${revision}.tar.gz"
sha256sum -c "$archivo.sha256"
tar -xOf "$archivo" deploy-pi.sh > deploy-pi.sh
bash deploy-pi.sh --stage-only "$archivo" "$revision"
bash deploy-pi.sh "$archivo" "$revision"
```

`--stage-only` comprueba el SHA del archivo, prepara las dependencias de producción y valida el código sin cambiar los archivos activos ni reiniciar PM2. Para preparar una prueba en otro volumen, usa `NEHLI_RELEASE_ROOT`. La activación requiere que la carpeta de versiones y el backend estén en el mismo volumen. Conserva respaldos de ambas partes del despliegue.

PM2 inicia la versión del backend y el instalador espera a que `GET /api/health/ready` responda con la revisión esperada y MySQL operativo. Si MySQL falla, el endpoint devuelve 503. Una vez confirmada la salud, el instalador publica el frontend y verifica su página de inicio. Si alguna comprobación falla, restaura la versión anterior.

### Trakt

Configura `TRAKT_CLIENT_ID` en el entorno del backend con el Client ID de una
[aplicación de Trakt](https://app.trakt.tv/oauth/applications). Con una sesión de Nehli,
`GET /api/trakt/status` indica si la vinculación está habilitada y
`GET /api/trakt/search?type=movie&query=Alien` devuelve coincidencias con ID de Trakt.
Usa `type=show` para series. La búsqueda no requiere vincular una cuenta de Trakt.

Para vincular cuentas con un código de dispositivo:

1. Genera `TRAKT_TOKEN_KEY` con `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`.
   Guarda esta clave en el entorno privado del backend y consérvala entre reinicios.
2. En el menú de cuenta de Nehli, abre **Trakt** y pulsa **Vincular cuenta**.
   Abre Trakt, introduce el código y vuelve a Nehli para comprobar la vinculación.
   Los tokens se guardan cifrados por usuario en MySQL. **Desvincular cuenta** elimina
   los tokens locales. El flujo no necesita una URL de retorno.
3. Abre una película o serie en Biblioteca y despliega **Trakt**. Busca y elige la
   coincidencia antes de enviar una puntuación o marcar la película como vista.
   Para marcar un episodio, indica su temporada y número según Trakt.

Los envíos son manuales y van de Nehli a Trakt. La actividad de Trakt no se importa
a Nehli.

### Seguimiento de anime con MyAnimeList

1. Registra una aplicación en [MyAnimeList API](https://myanimelist.net/apiconfig).
   La URL de retorno es la dirección exacta de **Anime → Seguimiento**. En una
   instalación bajo `/nehli/`, termina en `/nehli/anime/seguimiento`.
2. En **Administración → MyAnimeList**, introduce el Client ID, el Client Secret
   si MAL lo proporciona y la URL registrada. Puedes comprobar el Client ID antes
   de guardar. La configuración se aplica sin reiniciar.
3. Entra por el origen registrado y vincula tu cuenta desde **Anime → Seguimiento**.
   Los cambios de estado, episodios y puntuación se guardan en la lista de MAL.
   Al alcanzar el total conocido, **+ Episodio** marca el anime como completado.

Las credenciales del panel se guardan cifradas en `~/.local/share/nehli/mal/`
(o en `MAL_SETTINGS_FOLDER`). La clave se genera en ese directorio si no se
especifica `MAL_TOKEN_KEY`. Conserva el directorio y la clave al migrar el servidor.
Nehli almacena en MySQL los tokens cifrados de cada usuario. Cambiar el Client ID
requiere vincular de nuevo las cuentas. **Desvincular** elimina la conexión local.

Si no se ha guardado configuración desde el panel, se pueden usar las variables
`MAL_CLIENT_ID`, `MAL_CLIENT_SECRET`, `MAL_REDIRECT_URI` y `MAL_TOKEN_KEY` en el backend.
En ese caso, genera una clave de 32 bytes en hexadecimal y reinicia el backend.

El seguimiento de MyAnimeList es independiente del progreso de reproducción local.
MyAnimeList es la fuente externa de Anime en Nehli, incluidas las fichas y portadas
de Biblioteca. La sección de géneros filtra los 500 títulos más populares de
MyAnimeList. Las correcciones locales se conservan. Las coincidencias de la fuente
anterior se vuelven a buscar por título y año, sin reutilizar sus identificadores;
puedes confirmar o corregir una coincidencia desde **Editar ficha**.
