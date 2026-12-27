<p align="center">
  <img src="frontend/src/assets/images/logo.webp" alt="Nehli" width="180">
</p>

# Nehli

**Tu biblioteca de cine, series, anime y música, desde tu propio servidor.**

Nehli organiza archivos multimedia locales y los reproduce desde el navegador. Puedes alojarlo en una Raspberry Pi o en otro equipo de tu red, con cuentas y permisos independientes para cada persona.

[Instalación](#instalación-rápida) · [Bibliotecas](#organiza-tus-bibliotecas) · [Publicación](#publicar-en-tu-red) · [Backend](backend/README.md) · [Frontend](frontend/README.md)

## Qué puedes hacer

| Sección | Funciones |
| --- | --- |
| **Biblioteca** | Buscar películas, series, episodios y música. Explorar categorías, títulos recientes y contenido en curso. Consultar fichas con portadas y sinopsis. |
| **Vídeo** | Continuar donde lo dejaste, guardar títulos para más tarde, filtrar por estado y marcar episodios vistos. Activar el siguiente episodio automático con cuenta atrás y personalizar audio y subtítulos. |
| **Música** | Explorar por álbumes o por las carpetas originales, escuchar con cola de reproducción, guardar favoritos, crear listas y descargar pistas en su formato original. |
| **Administración** | Invitar y aprobar cuentas, gestionar roles y permisos por categoría y para Música, corregir fichas, revisar escaneos y exportar o restaurar copias. |
| **Importación musical** | Subir archivos, importar enlaces directos o descargar vídeos y listas de YouTube como MP3 con título y portada. Elegir carpeta y mover, renombrar o enviar archivos a la papelera. |

## Cómo funciona

El **frontend Angular** muestra el catálogo y los reproductores. El **backend Express** lee los discos multimedia, controla los permisos y sirve los archivos. **MySQL** guarda cuentas, preferencias, progreso y colecciones. **FFmpeg y FFprobe** inspeccionan y convierten los medios cuando hace falta.

Los MP4 compatibles se sirven directamente. Para otros vídeos o combinaciones de pistas, Nehli puede generar HLS. La reproducción depende de los códecs disponibles en FFmpeg y de los recursos del servidor.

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
