<p align="center">
  <img src="frontend/src/assets/images/logo.webp" alt="Logotipo de Nehli" width="100">
</p>

<h1 align="center">Nehli</h1>

<p align="center"><strong>Tu espacio multimedia, en tu propio servidor.</strong><br>
Cine, series, anime y música desde una sola interfaz.</p>

<p align="center">
  <img src="https://img.shields.io/badge/Angular-TypeScript-DD0031?style=flat-square&logo=angular&logoColor=white" alt="Angular y TypeScript">
  <img src="https://img.shields.io/badge/Node.js-Express-43853D?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js y Express">
  <img src="https://img.shields.io/badge/MySQL-Base_de_datos-4479A1?style=flat-square&logo=mysql&logoColor=white" alt="MySQL">
  <img src="https://img.shields.io/badge/FFmpeg-Multimedia-007808?style=flat-square&logo=ffmpeg&logoColor=white" alt="FFmpeg">
  <img src="https://img.shields.io/badge/Raspberry_Pi-Servidor_Casero-A22846?style=flat-square&logo=raspberrypi&logoColor=white" alt="Raspberry Pi">
</p>

<p align="center">
  <img src="docs/portfolio/portada.svg" alt="Nehli, ilustración de vídeo y audio" width="100%">
</p>

<p align="center">
  <a href="#funcionalidades">Funcionalidades</a> ·
  <a href="#galería">Galería</a> ·
  <a href="#arquitectura">Arquitectura</a> ·
  <a href="#conversión-distribuida">Conversión distribuida</a> ·
  <a href="#instalación-rápida">Instalación</a> ·
  <a href="#documentación">Documentación</a>
</p>

## Qué es Nehli

Nehli es un servidor multimedia autohospedado para organizar y reproducir bibliotecas locales. Reúne vídeo y música en una aplicación web con cuentas individuales, seguimiento de contenido y herramientas de administración.

El proyecto está pensado para funcionar en una red doméstica, incluida una Raspberry Pi. Cuando una conversión requiere más recursos, otros equipos pueden colaborar como trabajadores de vídeo.

## Funcionalidades

| Área | Qué ofrece |
| --- | --- |
| **Cine y series** | Catálogo local, progreso de reproducción, episodios vistos, listas y siguiente episodio automático. |
| **Anime** | Exploración con filtros, sorteos, vistas guardadas y seguimiento mediante MyAnimeList. |
| **Descubrimiento** | Integración con Trakt para explorar cine y series, guardar vistas y gestionar descartes. |
| **Música** | Álbumes, carpetas, favoritos, listas y cola de reproducción. Integración con YouTube Music e importación musical. |
| **Reproducción** | Vídeo directo cuando es compatible, HLS cuando hace falta convertir y selección de audio y subtítulos. |
| **Administración** | Cuentas, permisos por categoría, escaneos, corrección de fichas, copias de seguridad y gestión de nodos. |

## Galería

Capturas de la interfaz de Nehli con una biblioteca ficticia y portadas gráficas originales. Los datos de MyAnimeList y Trakt se simulan para la demostración.

<table>
  <tr>
    <td width="50%"><img src="docs/portfolio/biblioteca.png" alt="Biblioteca de vídeo con título destacado y catálogo"><br><strong>Biblioteca de vídeo</strong></td>
    <td width="50%"><img src="docs/portfolio/musica.png" alt="Colección de álbumes con portadas originales"><br><strong>Álbumes y música</strong></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/portfolio/anime.png" alt="Explorador de anime con ideas de búsqueda"><br><strong>Explorar anime</strong></td>
    <td width="50%"><img src="docs/portfolio/cine.png" alt="Explorador de cine y series con filtros"><br><strong>Explorar cine y series</strong></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/portfolio/television.png" alt="Sección de TV en directo con una lista de canales"><br><strong>TV en directo</strong></td>
    <td width="50%"></td>
  </tr>
</table>

[Cómo reproducir la demo y las capturas](docs/portfolio/README.md)

## Arquitectura

```mermaid
flowchart LR
    Client["Navegador"] --> Web["Frontend Angular"]
    Web --> API["API Node.js / Express"]
    API --> DB[("MySQL")]
    API --> Files[("Bibliotecas locales")]
    API --> Media["FFmpeg / FFprobe"]
    API <--> Workers["Trabajadores de conversión"]
    Workers --> Convert["FFmpeg en el auxiliar"]
    API <--> Providers["MyAnimeList / Trakt"]
```

El backend administra el catálogo y sirve los medios. MySQL conserva cuentas, preferencias y progreso. FFmpeg y FFprobe inspeccionan y convierten los archivos según las necesidades de reproducción.

## Conversión distribuida

Nehli permite sumar una Raspberry auxiliar o un PC a la preparación de vídeo. El servidor principal mantiene la cola y asigna trabajos según disponibilidad, capacidad y velocidad observada.

- **Recursos compartidos** — Los auxiliares pueden seguir convirtiendo mientras se reproduce contenido en la principal.
- **Codificación adaptable** — Se detectan codificadores compatibles y existe un reintento por CPU cuando falla el hardware.
- **Control desde la administración** — Consulta el estado de los nodos, sus recursos y trabajos, ajusta límites o pausa un trabajador.
- **Publicación validada** — El servidor comprueba la copia devuelta antes de incorporarla y conserva el original.

## Tecnologías

| Capa | Herramientas |
| --- | --- |
| Interfaz | Angular, TypeScript, RxJS |
| API | Node.js, Express |
| Persistencia | MySQL, Sequelize |
| Multimedia | FFmpeg, FFprobe, HLS |
| Entorno | Raspberry Pi, Linux, PM2 |
| Integraciones | MyAnimeList, Trakt, YouTube Music, yt-dlp |

## Instalación rápida


### 1. Prepara el equipo

- Node.js 22 LTS (22.22.3 o posterior dentro de la rama 22) y npm para ejecutar el backend y compilar el frontend.
- Un servidor MySQL y una base de datos vacía para Nehli.
- FFmpeg y FFprobe accesibles desde la cuenta que ejecutará el backend.
- Un directorio de vídeo y otro de música. El backend necesita permiso de escritura en Música para importar y gestionar archivos.
- Opcionalmente, `yt-dlp` con soporte de YouTube y el entorno JavaScript que requiera su versión. Se usa para importar vídeos o listas de YouTube y para reproducir YouTube Music cuando la interfaz se abre mediante una dirección IP.

### 2. Arranca la API

Desde la raíz del repositorio, en Bash.

```bash
cd backend
npm ci
cp .env.example .env
node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"
```

En `backend/.env`, pon el valor generado en `JWT_SECRET` y configura MySQL, `VIDEO_FOLDER` y `MUSIC_FOLDER`. En PowerShell puedes copiar la plantilla con `Copy-Item .env.example .env`. El archivo `.env` es local a cada instalación.

```bash
npm start
```

La API local escucha por defecto en `http://localhost:3000`. Consulta cómo crear la primera cuenta y configurar el correo en la [guía del backend](backend/README.md).

### 3. Arranca la interfaz

Abre otra terminal desde la raíz del repositorio.

```bash
cd frontend
npm ci
npm start
```

Abre [http://localhost:4200](http://localhost:4200). El entorno de desarrollo apunta por defecto a la API local.

## Organiza tus bibliotecas

```text
videos/
├── Peliculas/
│   └── Una película (2024).mkv
└── Series/
    └── Mi serie/
        ├── Mi serie S01E01.mkv
        └── Mi serie S01E02.mkv

musica/
├── Artista/
│   └── Álbum/
│       ├── cover.webp
│       └── 01 Canción.flac
└── Importaciones/
```

El primer nivel de Vídeo define las categorías. En series, los patrones como `S01E02` o `1x02` ayudan a agrupar episodios. Música recorre subcarpetas y usa las etiquetas del archivo para mostrar álbum, artista y pista. La vista **Carpetas** conserva la organización del disco.

Puedes corregir fichas en **Administración** o con archivos [de metadatos locales](backend/README.md#fichas-y-portadas). Las nuevas importaciones de YouTube guardan el título y la miniatura en el MP3 cuando están disponibles.

## Publicar en tu red

En Raspberry Pi, usa Node.js 22 tanto para el backend como para PM2, incluido su arranque con systemd. El frontend se compila y se sirve como archivos estáticos, por ejemplo, bajo `/nehli/`. Configura la URL de la API que verán los navegadores, el origen permitido y la URL pública usada en los correos antes de compilar. Una configuración con proxy inverso permite servir la interfaz y `/api` desde el mismo origen.

- [Guía de despliegue en Raspberry Pi](docs/despliegue.md)
- [Backend en Raspberry Pi con PM2](backend/README.md#despliegue-con-pm2)
- [Compilación y publicación del frontend](frontend/README.md#compilación-y-publicación)

## Documentación

| Guía | Contenido |
| --- | --- |
| [Backend](backend/README.md) | Variables, primer administrador, FFmpeg, importación musical, cachés, API y copias. |
| [Frontend](frontend/README.md) | Desarrollo, configuración de la API, publicación y comprobaciones desde el navegador. |

La [licencia MIT incluida en el backend](backend/LICENSE) contiene los términos de licencia del código.
