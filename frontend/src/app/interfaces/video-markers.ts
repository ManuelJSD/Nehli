import type { VideoChapter } from './video.interface';

export type SkipKind = 'intro' | 'credits';
export interface SkipSegment { start: number; end: number; }
export type VideoMarkers = Partial<Record<SkipKind, Partial<SkipSegment>>>;

const chapterNames: Record<SkipKind, RegExp> = {
  intro: /(?:^|\b)(?:intro(?:duccion)?|opening|op)(?:\b|\d)|オープニング/i,
  credits: /(?:^|\b)(?:creditos|credits?|ending|ed)(?:\b|\d)|エンディング/i
};

function isSegment(segment: Partial<SkipSegment> | undefined, duration: number): segment is SkipSegment {
  return typeof segment?.start === 'number' && typeof segment.end === 'number' &&
    Number.isFinite(segment.start) && Number.isFinite(segment.end) &&
    segment.start >= 0 && segment.end > segment.start + .25 && segment.end <= duration;
}

export function skipSegments(chapters: VideoChapter[], manual: VideoMarkers, duration: number): Partial<Record<SkipKind, SkipSegment>> {
  const found: Partial<Record<SkipKind, SkipSegment>> = {};
  if (!Number.isFinite(duration) || duration <= 0) return found;
  for (const kind of ['intro', 'credits'] as const) {
    const stored = manual[kind];
    if (isSegment(stored, duration)) {
      found[kind] = stored;
      continue;
    }
    const index = chapters.findIndex(chapter =>
      chapterNames[kind].test(chapter.title.normalize('NFD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC')));
    if (index < 0) continue;
    const { start, end } = chapters[index];
    const boundary = end ?? chapters[index + 1]?.start ?? (kind === 'credits' ? duration : undefined);
    if (boundary === undefined) continue;
    const segment = { start, end: Math.min(duration, boundary) };
    if (isSegment(segment, duration)) found[kind] = segment;
  }
  return found;
}
