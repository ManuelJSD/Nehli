export function youtubeVideoIdFromUrl(url: string): string | undefined {
  if (typeof url !== 'string') return undefined;
  const value = url.trim();
  const patterns = [
    /[?&]v=([\w-]{11})(?:[&#]|$)/,
    /youtu\.be\/([\w-]{11})(?:[?&#/]|$)/,
    /\/shorts\/([\w-]{11})(?:[?&#/]|$)/,
    /\/embed\/([\w-]{11})(?:[?&#/]|$)/,
    /\/live\/([\w-]{11})(?:[?&#/]|$)/
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(value);
    if (match) return match[1];
  }
  return /^[\w-]{11}$/.test(value) ? value : undefined;
}

/** Turns backend import failures into a concrete next step for the reader. */
export function youtubeImportHint(message?: string): string {
  const text = (message || '').toLocaleLowerCase('es');
  if (!text) return '';
  if (/yt-dlp/.test(text) && /(instalad|no est|enoent|encontr)/.test(text)) {
    return 'Instala yt-dlp en el servidor (o define YT_DLP_PATH) y vuelve a intentarlo.';
  }
  if (/15 minutos|tiempo|límite|limite|timeout/.test(text)) return 'Prueba con un vídeo más corto o revisa la conexión del servidor.';
  if (/directo|emitido/.test(text)) return 'Elige un vídeo ya publicado.';
  if (/100 mib|archivo de audio/.test(text)) return 'Prueba con una versión más corta o de menor calidad.';
  if (/espacio/.test(text)) return 'Libera espacio en el disco del servidor.';
  if (/ya está en la carpeta|ya existe/.test(text)) return 'La pista ya está disponible en esa carpeta de Música.';
  if (/iniciar sesión|verificar/.test(text)) return 'Prueba con otro vídeo o configura las cookies de YouTube en el servidor.';
  if (/ffmpeg/.test(text)) return 'Revisa la instalación de FFmpeg en el servidor.';
  if (/conexión|red|429|403/.test(text)) return 'Espera unos minutos y vuelve a intentarlo.';
  return 'Vuelve a intentarlo o revisa el estado en Administración.';
}
