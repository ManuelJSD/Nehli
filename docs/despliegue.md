# Desplegar Nehli en Raspberry Pi

Nehli ejecuta la API con PM2 y sirve la interfaz Angular desde un servidor web. Esta guía cubre la instalación inicial y las actualizaciones desde un commit. Los ejemplos publican la interfaz bajo `/nehli/`.

## 1. Preparar la Raspberry

- Usa Node.js 22 LTS y npm. Si también compilas el frontend con esa rama, usa Node.js 22.22.3 o posterior.
- Prepara MySQL, una base de datos para Nehli y un usuario con permisos sobre ella. Instala FFmpeg y FFprobe. Añade yt-dlp si vas a importar música desde YouTube o reproducir YouTube Music abriendo la interfaz mediante una dirección IP.
- Monta los volúmenes de vídeo y música en las rutas que vas a configurar. Comprueba que el usuario de PM2 puede leerlos y escribir donde corresponda.
- Para actualizar con el instalador, comprueba que el usuario de despliegue puede escribir en el backend y en el directorio padre del frontend. La carpeta de versiones debe estar en el mismo volumen que el backend.

Desde la cuenta de servicio, comprueba qué ejecutables encuentra tu sesión.

```bash
node -v
npm -v
command -v pm2 ffmpeg ffprobe
df -h
```

Si PM2 arranca con systemd, comprueba que su servicio también usa Node.js 22. Consulta los [pasos para actualizar y verificar Node.js](../backend/README.md#actualizar-nodejs-en-raspberry-pi).

## 2. Primera instalación

1. Coloca el contenido de `backend/` del repositorio en el directorio que usará PM2. Usa una ruta propia, por ejemplo `/srv/nehli/backend`.
2. En ese directorio, copia `.env.example` a `.env` y configura la base de datos, `JWT_SECRET`, las bibliotecas, `CORS_ORIGIN` y `PUBLIC_APP_URL`. Usa un secreto aleatorio y conserva el archivo fuera de Git. La [referencia del backend](../backend/README.md#configuración) describe cada variable.
3. En la copia del repositorio que vas a compilar, revisa `frontend/src/environments/environments.prod.ts`. Para servir interfaz y API en el mismo origen, usa `baseURL: window.location.origin` y dirige `/api/` al backend en el servidor web. Si la API tiene un origen distinto, indica su URL completa sin el sufijo `/api` y permite el origen del frontend en `CORS_ORIGIN`.
4. Instala y registra el backend en PM2. Ejecuta los comandos desde el directorio del backend con el usuario del servicio.

```bash
npm ci --omit=dev
pm2 start src/app.js --name Nehli-backend
pm2 startup
# Ejecuta el comando que indique PM2 para configurar systemd.
pm2 save
```

Compila desde `frontend/` en el equipo de compilación.

```bash
npm ci
npm run build -- --base-href /nehli/
```

Publica el **contenido** de `frontend/dist/nehli/` en el directorio web, por ejemplo `/srv/www/nehli`. El servidor web debe servir los archivos estáticos y devolver `index.html` para las rutas internas de Angular. Consulta la [guía del frontend](../frontend/README.md#compilación-y-publicación) para configurar el prefijo y el proxy. Tras confirmar que la API responde, crea el [primer administrador](../backend/README.md#primer-administrador).

## 3. Actualizar una instalación existente

Haz un respaldo de MySQL y de los datos de Nehli antes de actualizar. Conserva el `.env` de la Raspberry y revisa que los archivos multimedia siguen montados. Programa la actualización cuando no haya reproducciones ni trabajos que quieras mantener en curso, ya que el instalador reinicia el backend.

### Obtener el paquete

En GitHub Actions, descarga el artefacto `nehli-<SHA>` de una ejecución con éxito en `master`. Dentro encontrarás un `.tar.gz` y su correspondiente `.sha256`.

También puedes generarlo desde la raíz de tu copia del repositorio. Usa un commit que ya contenga la configuración de producción del frontend. La compilación lee la versión guardada en Git.

```bash
node scripts/build-release.mjs HEAD release
```

Copia el paquete y el archivo de suma a una carpeta de trabajo de la Raspberry, por ejemplo mediante SCP. Conserva el paquete de la versión anterior si quieres poder volver a desplegarla.

### Verificar y activar

En la Raspberry, desde la carpeta que contiene los dos archivos, ajusta las rutas a tu instalación y sustituye `revision` por el SHA completo del paquete.

```bash
export NEHLI_BACKEND_DIR='/srv/nehli/backend'
export NEHLI_WEB_ROOT='/srv/www/nehli'
revision='<SHA completo de 40 caracteres>'
archivo="nehli-${revision}.tar.gz"
sha256sum -c "$archivo.sha256" &&
  tar -xOf "$archivo" deploy-pi.sh > deploy-pi.sh &&
  bash deploy-pi.sh "$archivo" "$revision"
```

Puedes pasar `--stage-only` antes del nombre del paquete para validar y preparar la versión sin activarla. Esta prueba instala sus dependencias en una carpeta temporal de versiones y ocupa espacio adicional.

Si el nombre del proceso, la carpeta de versiones o las URLs difieren de estos ejemplos, exporta las variables correspondientes antes de ejecutar el instalador.

| Variable | Ejemplo |
| --- | --- |
| `NEHLI_BACKEND_DIR` | `/srv/nehli/backend` |
| `NEHLI_WEB_ROOT` | `/srv/www/nehli` |
| `NEHLI_RELEASE_ROOT` | `.releases` dentro del backend |
| `NEHLI_PM2_NAME` | `Nehli-backend` |
| `NEHLI_HEALTH_URL` | `http://127.0.0.1:3000/api/health/ready` |
| `NEHLI_WEB_URL` | `http://127.0.0.1/nehli/` |

El instalador conserva la configuración y los datos de la instalación, guarda un respaldo de los archivos que sustituye y comprueba la revisión y MySQL antes de publicar la interfaz.

## 4. Comprobar y recuperar

```bash
pm2 status
curl -fsS http://127.0.0.1:3000/api/health/ready
curl -fsS -o /dev/null http://127.0.0.1/nehli/
```

Usa las URLs de tu instalación si las has cambiado. Tras una actualización desde Git, la respuesta de salud debe mostrar `status: ready`, `mysql: up` y el SHA de la versión esperada. Abre Nehli desde otro equipo de la red, inicia sesión y verifica que puedes abrir una ficha y reproducir un vídeo. El [frontend tiene una lista de pruebas adicionales](../frontend/README.md#comprobación-después-de-publicar).

Si falla el arranque o la comprobación del frontend durante la activación, el instalador intenta restaurar los archivos anteriores. Revisa la salida del script y ejecuta `pm2 logs Nehli-backend --lines 50 --nostream` para diagnosticar el fallo. Si detectas el problema después de publicar, vuelve a ejecutar el instalador con el paquete y el SHA de la versión anterior. Los respaldos que imprime el instalador contienen los archivos sustituidos. El respaldo de MySQL se gestiona aparte.
