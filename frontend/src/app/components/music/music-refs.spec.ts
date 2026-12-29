import { isLocalRef, isYoutubeRef, trackRef, youtubeIdFromRef } from './music-refs';

describe('music collection refs', () => {
  const localId = 'a'.repeat(64);
  const youtubeId = 'dQw4w9WgXcQ';

  it('recognizes local and YouTube refs', () => {
    expect(isLocalRef(localId)).toBeTrue();
    expect(isLocalRef('a'.repeat(63))).toBeFalse();
    expect(isLocalRef('youtube:' + youtubeId)).toBeFalse();
    expect(isYoutubeRef('youtube:' + youtubeId)).toBeTrue();
    expect(isYoutubeRef('youtube:short')).toBeFalse();
    expect(isYoutubeRef('youtube:dQw4w9WgXcQextra')).toBeFalse();
  });

  it('extracts YouTube ids and builds refs from tracks', () => {
    expect(youtubeIdFromRef('youtube:' + youtubeId)).toBe(youtubeId);
    expect(youtubeIdFromRef(localId)).toBeUndefined();
    expect(trackRef({ id: youtubeId, source: 'youtube' })).toBe('youtube:' + youtubeId);
    expect(trackRef({ id: localId })).toBe(localId);
  });
});
