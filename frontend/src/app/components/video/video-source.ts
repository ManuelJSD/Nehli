import { environments } from 'src/environments/environments';
import type { VideoMetadata, VideoQuality, VideoTrack } from '../../interfaces/video.interface';

interface VideoSourceOptions {
  path: string;
  metadata?: Pick<VideoMetadata, 'duration' | 'directPlay'>;
  audio?: number;
  subtitle?: Pick<VideoTrack, 'index' | 'image'>;
  quality: 'automatic' | VideoQuality;
  diagnostic?: string;
}

export function streamUrl(endpoint: 'play' | 'playlist' | 'subtitle', query: URLSearchParams): string {
  return environments.baseURL + '/api/stream/' + endpoint + '?' + query;
}

export function videoSource({ path, metadata, audio, subtitle, quality, diagnostic }: VideoSourceOptions) {
  const useHls = metadata?.duration && (!metadata.directPlay || subtitle?.image || quality !== 'automatic');
  const query = new URLSearchParams({ path });
  if (audio !== undefined) query.set('audio', String(audio));
  if (subtitle?.image) query.set('subtitle', String(subtitle.index));
  if (quality !== 'automatic') query.set('quality', quality);
  if (diagnostic) query.set('diagnostic', diagnostic);

  return {
    src: streamUrl(useHls ? 'playlist' : 'play', query),
    type: useHls ? 'application/x-mpegURL' : 'video/mp4',
    withCredentials: true
  };
}
