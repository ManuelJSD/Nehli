import type { MusicLyricsLine } from '../../services/music.service';

/** Returns the index of the last timed line that has already started, or -1. */
export function activeLyricIndex(lines: MusicLyricsLine[], elapsed: number): number {
  if (!Number.isFinite(elapsed)) return -1;
  let active = -1;
  for (let index = 0; index < lines.length; index++) {
    const time = lines[index].time;
    if (time === null) continue;
    if (time <= elapsed + 0.05) active = index;
    else break;
  }
  return active;
}

export function normalizeLyricsLines(lines: unknown): MusicLyricsLine[] {
  if (!Array.isArray(lines)) return [];
  return lines
    .filter((line): line is { time?: unknown; text?: unknown } => !!line && typeof line === 'object')
    .map(line => ({
      time: typeof line.time === 'number' && Number.isFinite(line.time) ? line.time : null,
      text: typeof line.text === 'string' ? line.text : ''
    }))
    .filter(line => line.text.length > 0);
}
