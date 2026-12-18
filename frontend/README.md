# Frontend de Nehli

Interfaz Angular 22 con controles nativos del navegador, PrimeIcons, Video.js y RxJS. Consume la API del backend para el catálogo, la sesión, los reproductores y la administración.

[Volver al inicio](../README.md) · [Guía del backend](../backend/README.md)

## Desarrollo

Para compilar con la misma rama que el backend de la Raspberry Pi, usa Node.js 22 LTS (22.22.3 o posterior). Angular también admite Node.js 24.15.0 o posterior en la rama 24, o Node.js 26 o posterior.

Ejecuta estos comandos desde `frontend/`.

```bash
npm ci
npm start
```

Abre [http://localhost:4200](http://localhost:4200). `src/environments/environments.ts` define la API de desarrollo. Si cambias el puerto de la interfaz o la abres con otro host, añade ese origen a `CORS_ORIGIN` en el backend.

| Comando | Uso |
| --- | --- |
| `npm start` | Desarrollo con recarga al guardar. |
| `npm run build` | Compilación en `dist/nehli/`. |
| `npm run watch` | Recompilación en modo desarrollo. |
| `npm test` | Ejecución de Karma y Jasmine. Requiere Chrome o Chromium disponible para el lanzador. |

## Compilación y publicación

1. Ajusta `src/environments/environments.prod.ts`. `baseURL` debe ser la URL base de la API accesible **desde el navegador**, sin `/api` y sin barra final. Si la interfaz y la API están en el mismo origen, usa `baseURL: window.location.origin`.
2. Configura `CORS_ORIGIN` y `PUBLIC_APP_URL` en el backend si corresponde. Para una interfaz en `https://nehli.example.net/nehli/`, el origen es `https://nehli.example.net` y la URL pública incluye `/nehli/`.
3. Compila con el prefijo de publicación correcto.

```bash
npm run build -- --base-href /nehli/
```

Usa `--base-href /` si publicas en la raíz del dominio. Copia el contenido de `dist/nehli/` al directorio web. Configura el servidor para devolver `index.html` al abrir directamente rutas de Angular, como `/nehli/musica`. Si el proxy comparte el origen, dirige `/api/` al backend y deja `/nehli/` para Angular.

Si publicas la interfaz por HTTPS, configura también el acceso a la API por HTTPS para evitar bloqueos del navegador. Mantén el prefijo `/api` al pasar las peticiones al backend, incluida la reproducción y la descarga por cookie de sesión.

## Estructura

| Directorio | Contenido |
| --- | --- |
| `src/app/components/` | Biblioteca, reproductores, música, autenticación, navegación y administración. |
| `src/app/services/` | Acceso a la API, sesión, catálogo y control de reproducción. |
| `src/app/interceptors/` | Autenticación y gestión de peticiones HTTP. |
| `src/environments/` | Configuración de la URL de la API. |
| `src/assets/` | Recursos visuales y estáticos. |

## Comprobación después de publicar

- Abre la portada y recarga una ruta interna directamente.
- En una ficha de serie, despliega una temporada, marca un episodio y comprueba que el estado se conserva al reabrirla.
- Reproduce un vídeo con varias pistas y cambia audio y subtítulos. Prueba reanudarlo.
- En Música, abre una carpeta, comprueba las miniaturas y descarga una pista. En Administración puedes probar una pequeña importación en una carpeta de destino.
- Si solo falla la reproducción o descarga, comprueba que el catálogo y las rutas multimedia se solicitan desde el mismo host de API y que la cookie de sesión se envía.
