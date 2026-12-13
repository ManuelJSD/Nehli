import { videoSource } from './video-source';

describe('videoSource', () => {
  const path = 'Anime/Título #1.mkv';
  const metadata = { duration: 1200, directPlay: true };

  it('uses direct playback with text subtitles and preserves audio index zero', () => {
    const source = videoSource({ path, metadata, audio: 0, subtitle: { index: 3, image: false }, quality: 'automatic' });
    expect(source.type).toBe('video/mp4');
    expect(source.withCredentials).toBeTrue();
    expect(source.src.split('?')[0]).toMatch(/\/api\/stream\/play$/);
    const query = new URLSearchParams(source.src.split('?')[1]);
    expect(query.get('path')).toBe(path);
    expect(query.get('audio')).toBe('0');
    expect(query.has('subtitle')).toBeFalse();
  });

  it('uses HLS for unsupported video, image subtitles or a fixed resolution', () => {
    const defaults = { path, metadata, quality: 'automatic' as const };
    const imageSubtitle = videoSource({ ...defaults, subtitle: { index: 2, image: true } });
    const unsupported = videoSource({ ...defaults, metadata: { ...metadata, directPlay: false } });
    const fixedQuality = videoSource({ ...defaults, quality: '480p', diagnostic: 'sample' });
    for (const source of [imageSubtitle, unsupported, fixedQuality]) {
      expect(source.type).toBe('application/x-mpegURL');
      expect(source.src.split('?')[0]).toMatch(/\/api\/stream\/playlist$/);
    }
    expect(new URLSearchParams(imageSubtitle.src.split('?')[1]).get('subtitle')).toBe('2');
    const query = new URLSearchParams(fixedQuality.src.split('?')[1]);
    expect(query.get('quality')).toBe('480p');
    expect(query.get('diagnostic')).toBe('sample');
  });
});
