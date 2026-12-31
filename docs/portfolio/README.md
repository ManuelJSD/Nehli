# Demo del portfolio

La demo sirve la interfaz compilada de Nehli con un catálogo ficticio, portadas SVG originales y respuestas de API simuladas. Funciona únicamente en la interfaz local. No necesita MySQL ni la biblioteca personal. La reproducción de audio y vídeo y las integraciones externas no están disponibles en esta demo.

## Iniciar

Se necesita Node.js 22 o posterior y npm. Desde la raíz del proyecto:

```bash
cd frontend
npm ci
npm run ng -- build --base-href /nehli/
cd ..
node docs/portfolio/demo.mjs
```

Abre http://127.0.0.1:4178/nehli/browser. Puedes navegar por Música, TV en directo, Explorar anime y Explorar cine y series. La sección de TV usa una lista de canales ficticia para mostrar la interfaz; no reproduce emisiones. Para detener la demo, pulsa Ctrl+C.

## Regenerar las capturas

Con la demo abierta, ejecuta en otra terminal desde la raíz:

```bash
node docs/portfolio/capturar.mjs
```

El script usa Microsoft Edge en su ubicación habitual de Windows. Si está instalado en otra ruta, configura la variable `NEHLI_BROWSER` con la ruta del ejecutable. En PowerShell, por ejemplo:

```powershell
$env:NEHLI_BROWSER = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
node docs/portfolio/capturar.mjs
```

Las imágenes se guardan en esta carpeta. El capturador regenera todas las capturas del README, incluida TV en directo. `NEHLI_DEMO_PORT` permite cambiar el puerto del servidor y `NEHLI_DEMO_URL` permite indicar su URL base al capturador.

## Contenido

Los títulos, sinopsis, artistas, puntuaciones y portadas se generan o definen en `demo.mjs`. El servidor de demostración está separado del backend de producción y escucha solo en 127.0.0.1. La sesión de ejemplo existe únicamente en el navegador de la demo.
