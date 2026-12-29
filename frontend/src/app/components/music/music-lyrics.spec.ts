import { activeLyricIndex, normalizeLyricsLines } from './music-lyrics';

describe('music lyrics helpers', () => {
  it('finds the last lyric line that has already started', () => {
    const lines = [
      { time: 0, text: 'Primera' },
      { time: 4.5, text: 'Segunda' },
      { time: 9, text: 'Tercera' }
    ];
    expect(activeLyricIndex(lines, -1)).toBe(-1);
    expect(activeLyricIndex(lines, 0)).toBe(0);
    expect(activeLyricIndex(lines, 4.55)).toBe(1);
    expect(activeLyricIndex(lines, 20)).toBe(2);
    expect(activeLyricIndex(lines, Number.NaN)).toBe(-1);
  });

  it('ignores untimed lines when looking for the active line', () => {
    const lines = [
      { time: null, text: 'Sin tiempo' },
      { time: 3, text: 'Tres' },
      { time: null, text: 'Otra sin tiempo' },
      { time: 8, text: 'Ocho' }
    ];
    expect(activeLyricIndex(lines, 5)).toBe(1);
    expect(activeLyricIndex(lines, 10)).toBe(3);
  });

  it('normalizes untrusted line payloads and drops empty lines', () => {
    expect(normalizeLyricsLines([
      { time: 1, text: 'Hola' },
      { time: '2', text: 'Ignorada' },
      { time: 3, text: '' },
      null,
      { time: Number.POSITIVE_INFINITY, text: 'Sin tiempo' }
    ])).toEqual([
      { time: 1, text: 'Hola' },
      { time: null, text: 'Ignorada' },
      { time: null, text: 'Sin tiempo' }
    ]);
    expect(normalizeLyricsLines('nope')).toEqual([]);
  });
});
