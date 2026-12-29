const LOCAL_REF = /^[a-f0-9]{64}$/;
const YOUTUBE_ID = /^[\w-]{11}$/;

export function isLocalRef(ref: string): boolean {
  return LOCAL_REF.test(ref);
}

export function isYoutubeRef(ref: string): boolean {
  return typeof ref === 'string' && ref.startsWith('youtube:') && YOUTUBE_ID.test(ref.slice(8));
}

export function youtubeIdFromRef(ref: string): string | undefined {
  return isYoutubeRef(ref) ? ref.slice(8) : undefined;
}

export function trackRef(track: { id: string; source?: string }): string {
  return track.source === 'youtube' ? 'youtube:' + track.id : track.id;
}
