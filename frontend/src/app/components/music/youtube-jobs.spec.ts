import { youtubeImportHint, youtubeVideoIdFromUrl } from './youtube-jobs';

describe('YouTube import helpers', () => {
  it('extracts video ids from common YouTube URLs', () => {
    expect(youtubeVideoIdFromUrl('https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=abc')).toBe('dQw4w9WgXcQ');
    expect(youtubeVideoIdFromUrl('https://youtu.be/dQw4w9WgXcQ?t=10')).toBe('dQw4w9WgXcQ');
    expect(youtubeVideoIdFromUrl('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(youtubeVideoIdFromUrl('https://www.youtube.com/embed/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(youtubeVideoIdFromUrl('https://www.youtube.com/live/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(youtubeVideoIdFromUrl('dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(youtubeVideoIdFromUrl('https://example.com/watch?v=bad')).toBeUndefined();
  });

  it('turns import failures into actionable hints', () => {
    expect(youtubeImportHint('yt-dlp no está instalado en el servidor.')).toContain('Instala yt-dlp');
    expect(youtubeImportHint('La descarga superó el límite de 15 minutos.')).toContain('vídeo más corto');
    expect(youtubeImportHint('El vídeo está en directo o aún no se ha emitido.')).toContain('ya publicado');
    expect(youtubeImportHint('El archivo de audio de YouTube supera 100 MiB.')).toContain('versión más corta');
    expect(youtubeImportHint('No hay espacio libre para guardar la pista.')).toContain('Libera espacio');
    expect(youtubeImportHint('La pista ya está en la carpeta.')).toContain('ya está disponible');
    expect(youtubeImportHint('No se pudo verificar la sesión.')).toContain('cookies');
    expect(youtubeImportHint('ffmpeg no está instalado.')).toContain('FFmpeg');
    expect(youtubeImportHint('Error de red 429')).toContain('Espera unos minutos');
    expect(youtubeImportHint('Fallo desconocido')).toContain('Administración');
    expect(youtubeImportHint('')).toBe('');
  });
});
