import type videojs from 'video.js';
import { shiftWebVtt } from '../../interfaces/subtitle-timing';
import { findPreferredTrack, SubtitlePreference } from '../../interfaces/track-preferences';
import { VideoTrack } from '../../interfaces/video.interface';

export type SubtitleStyle = {
  size: 'small' | 'normal' | 'large';
  color: string;
  background: 'transparent' | 'rgba(0, 0, 0, 0.6)' | '#000000';
  outline: boolean;
  outlineColor: string;
  outlineWidth: number;
  shadow: boolean;
};

const subtitleStyleKey = 'nehli.subtitleStyle';
const defaultSubtitleStyle: SubtitleStyle = {
  size: 'normal',
  color: '#ffffff',
  background: 'transparent',
  outline: true, outlineColor: '#000000', outlineWidth: 1, shadow: false
};

function readSubtitleStyle(): SubtitleStyle {
  try {
    const saved = JSON.parse(localStorage.getItem(subtitleStyleKey) || '{}') as Partial<SubtitleStyle> | null;
    return {
      size: saved?.size === 'small' || saved?.size === 'large' ? saved.size : 'normal',
      color: typeof saved?.color === 'string' && /^#[0-9a-f]{6}$/i.test(saved.color) ? saved.color : '#ffffff',
      background: saved?.background === '#000000' || saved?.background === 'rgba(0, 0, 0, 0.6)'
        ? saved.background
        : 'transparent',
      outline: saved?.outline !== false,
      outlineColor: saved?.outlineColor && /^#[0-9a-f]{6}$/i.test(saved.outlineColor) ? saved.outlineColor : '#000000',
      outlineWidth: saved?.outlineWidth && [1, 2, 3, 4].includes(saved.outlineWidth) ? saved.outlineWidth : 1,
      shadow: saved?.shadow === true
    };
  } catch {
    return { ...defaultSubtitleStyle };
  }
}

export function subtitleToRestore(tracks: VideoTrack[], previous?: number): VideoTrack | undefined {
  return tracks.find(track => track.index === previous) ?? tracks.find(track => track.default) ?? tracks[0];
}

export function initialSubtitleIndex(tracks: VideoTrack[], preference?: SubtitlePreference): number {
  if (!preference) return subtitleToRestore(tracks)?.index ?? -1;
  return 'off' in preference ? -1 : findPreferredTrack(tracks, preference)?.index ?? -1;
}

interface SubtitleContext {
  selected: () => VideoTrack | undefined;
  episodePath: () => string;
  player: () => ReturnType<typeof videojs> | undefined;
  url: (query: URLSearchParams) => string;
}

export class SubtitlePlayback {
  subtitleStatus = '';
  subtitleOffset = 0;
  subtitleStyle = readSubtitleStyle();
  get textShadow(): string {
    const { outline, outlineColor, outlineWidth, shadow } = this.subtitleStyle;
    const offsets = outline ? [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]]
      .map(([x, y]) => x * outlineWidth + 'px ' + y * outlineWidth + 'px 1px ' + outlineColor) : [];
    if (shadow) offsets.push('0 2px 4px #000');
    return offsets.join(', ') || 'none';
  }
  private removeSubtitle?: () => void;
  private loadedSubtitleIndex?: number;
  private originalSubtitle?: string;

  constructor(private readonly context: SubtitleContext) {}

  private subtitleTimingKey(index: number): string {
    return 'nehli:subtitle-offset:' + this.context.episodePath() + ':' + index;
  }

  adjustSubtitle(offset: number): void {
    const track = this.context.selected();
    if (!track || track.image || this.loadedSubtitleIndex !== track.index) return;
    this.subtitleOffset = Math.max(-30000, Math.min(30000, offset));
    try {
      const key = this.subtitleTimingKey(track.index);
      if (this.subtitleOffset) localStorage.setItem(key, String(this.subtitleOffset));
      else localStorage.removeItem(key);
    } catch {}
    if (this.originalSubtitle) this.setSubtitleText(this.originalSubtitle);
  }
  private subtitleRequest?: AbortController;
  private subtitleUrl?: string;
  updateSubtitleStyle(changes: Partial<SubtitleStyle>): void {
    this.subtitleStyle = { ...this.subtitleStyle, ...changes };
    try {
      localStorage.setItem(subtitleStyleKey, JSON.stringify(this.subtitleStyle));
    } catch {
      // Keep the preferences for this playback when browser storage is unavailable.
    }
  }

  resetSubtitleStyle(): void {
    this.updateSubtitleStyle(defaultSubtitleStyle);
  }

  detachSubtitle(): void {
    this.removeSubtitle?.();
    this.removeSubtitle = undefined;
  }

  clearSubtitle(): void {
    this.detachSubtitle();
    this.subtitleRequest?.abort();
    this.subtitleRequest = undefined;
    if (this.subtitleUrl) URL.revokeObjectURL(this.subtitleUrl);
    this.subtitleUrl = undefined;
    this.loadedSubtitleIndex = undefined;
    this.originalSubtitle = undefined;
    this.subtitleOffset = 0;
    this.subtitleStatus = '';
  }

  async loadSubtitle(): Promise<void> {
    const subtitle = this.context.selected();
    if (subtitle?.index === this.loadedSubtitleIndex) return;
    this.clearSubtitle();
    if (!subtitle || subtitle.image) return;

    this.loadedSubtitleIndex = subtitle.index;
    try {
      const stored = Number(localStorage.getItem(this.subtitleTimingKey(subtitle.index)));
      if (Number.isInteger(stored) && Math.abs(stored) <= 30000) this.subtitleOffset = stored;
    } catch {}
    this.subtitleStatus = 'Cargando subtítulos…';
    const request = new AbortController();
    this.subtitleRequest = request;
    const query = new URLSearchParams({ path: this.context.episodePath(), trackIndex: String(subtitle.index) });

    try {
      const url = this.context.url(query);
      // Show the start of the track without waiting for the entire video to be read.
      const preview = await fetch(url + '&preview=1', { signal: request.signal, credentials: 'include' })
        .then(response => response.ok ? response.text() : '')
        .catch(() => '');
      if (request.signal.aborted) return;
      if (preview.includes(' --> ')) this.setSubtitleText(preview);

      const response = await fetch(url, { signal: request.signal, credentials: 'include' });
      if (!response.ok) {
        const failure = await response.json().catch(() => undefined);
        throw new Error(failure?.error === 'La pista no contiene subtítulos de texto'
          ? failure.error
          : 'No se pudo cargar la pista de subtítulos.');
      }
      const text = await response.text();
      if (request.signal.aborted) return;
      if (text !== preview) this.setSubtitleText(text);
    } catch (error) {
      if (request.signal.aborted) return;
      this.subtitleStatus = error instanceof Error && error.message !== 'Failed to fetch'
        ? error.message
        : 'No se pudo cargar la pista de subtítulos.';
      this.loadedSubtitleIndex = undefined;
    } finally {
      if (this.subtitleRequest === request) this.subtitleRequest = undefined;
    }
  }

  private setSubtitleText(text: string): void {
    this.originalSubtitle = text;
    this.detachSubtitle();
    if (this.subtitleUrl) URL.revokeObjectURL(this.subtitleUrl);
    this.subtitleUrl = URL.createObjectURL(new Blob([shiftWebVtt(text, this.subtitleOffset)], { type: 'text/vtt' }));
    this.attachSubtitle();
  }

  attachSubtitle(): void {
    const subtitle = this.context.selected();
    const player = this.context.player();
    if (!player || !subtitle || !this.subtitleUrl || this.removeSubtitle) return;

    const track = player.addRemoteTextTrack({
      kind: 'subtitles',
      label: subtitle.title,
      language: subtitle.language,
      srclang: subtitle.language,
      src: this.subtitleUrl
    }, true) as unknown as HTMLTrackElement;
    const remove = () => player.removeRemoteTextTrack(track as unknown as ReturnType<typeof player.addRemoteTextTrack>);
    this.removeSubtitle = remove;
    track.addEventListener('load', () => {
      if (this.removeSubtitle === remove) this.subtitleStatus = '';
    }, { once: true });
    track.addEventListener('error', () => {
      if (this.removeSubtitle === remove) this.subtitleStatus = 'El navegador no pudo leer la pista de subtítulos.';
    }, { once: true });
    track.track.mode = 'showing';
  }
}
