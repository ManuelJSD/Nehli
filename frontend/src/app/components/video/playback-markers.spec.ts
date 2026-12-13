import { PlaybackMarkers } from './playback-markers';

describe('PlaybackMarkers', () => {
  it('keeps marks scoped to each account and episode and rejects inverted marks', () => {
    const saved = new Map<string, string>();
    spyOn(localStorage, 'getItem').and.callFake(key => saved.get(key) ?? null);
    spyOn(localStorage, 'setItem').and.callFake((key, value) => { saved.set(key, value); });

    const markers = new PlaybackMarkers();
    markers.load(1, 'episode-1');
    expect(markers.set('intro', 'start', 10)).toBeTrue();
    expect(markers.set('intro', 'end', 5)).toBeFalse();
    expect(markers.set('intro', 'end', 25)).toBeTrue();

    markers.load(2, 'episode-1');
    expect(markers.markers).toEqual({});
    markers.load(1, 'episode-2');
    expect(markers.markers).toEqual({});
    markers.load(1, 'episode-1');
    expect(markers.markers.intro).toEqual({ start: 10, end: 25 });
    markers.clear('intro');
    markers.load(1, 'episode-1');
    expect(markers.markers).toEqual({});
  });
});
