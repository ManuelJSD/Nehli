# Trabajadores de vídeo de Nehli

La administración está en Sistema → Nodos de conversión. Los auxiliares se anuncian al servidor al arrancar y dejan de estar disponibles si dejan de responder. El servidor no busca equipos sin el programa instalado.

## Primer uso

1. Instala Node.js 20 o posterior y FFmpeg, incluido ffprobe, en el equipo auxiliar.
2. En Nehli, abre Sistema → Nodos de conversión → Configurar un equipo auxiliar y descarga el programa.
3. En una terminal de la carpeta de descarga ejecuta `node video-worker.js`.
4. Acepta o cambia la dirección del servidor y usa una cuenta administradora de Nehli. El identificador se genera a partir del nombre del equipo.

El programa permanece abierto mientras aporta recursos. Al recuperar la conexión vuelve a anunciarse automáticamente. Puede ejecutarse en Windows o Linux, incluida una Raspberry Pi. No se instala ni arranca automáticamente con el sistema operativo.

Para una ejecución sin preguntas se pueden proporcionar las variables de entorno NEHLI_URL, NEHLI_NODE_ID, NEHLI_USERNAME y NEHLI_PASSWORD al proceso. FFMPEG_PATH y FFPROBE_PATH permiten indicar las rutas de los programas cuando no están disponibles en la ruta habitual. NEHLI_WORK_DIR selecciona la carpeta temporal y NEHLI_THREADS establece el valor local de hilos en modo automático.

## Distribución

El servidor mantiene la cola y guarda las copias finales en su disco. Cada auxiliar procesa un vídeo a la vez. Descarga el original a su carpeta temporal y devuelve la copia en fragmentos. El servidor comprueba el vídeo y su duración antes de publicar la copia. Los originales se conservan.

Los nodos informan de su codificador, carga, memoria y espacio temporal. La asignación automática combina la capacidad inicial con la velocidad de conversión observada. Un nodo sin espacio suficiente o con carga alta deja de aceptar trabajos nuevos. Si un nodo desaparece, su trabajo vuelve a la cola al expirar la asignación.

En modo automático, un nodo NVENC cede tras tres muestras consecutivas de carga elevada de GPU. Los nodos de CPU terminan el trabajo actual para evitar interrupciones provocadas por su propia conversión. Se puede elegir terminar siempre o interrumpir por carga de CPU o GPU. Una interrupción reinicia la conversión desde el principio. La pausa manual interrumpe el trabajo en curso.

La principal conserva la pausa de preparación local durante la reproducción. Los auxiliares siguen funcionando. Los límites de prioridad, codificador, hilos y calidad son opcionales. Un valor de prioridad o hilos igual a cero utiliza el modo automático. La calidad menor implica más calidad y normalmente más tamaño en libx264 y NVENC.