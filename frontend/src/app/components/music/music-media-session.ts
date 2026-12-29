export interface MusicSessionActions {
  play(): void;
  pause(): void;
  next(): void;
  previous(): void;
  seek(time: number): void;
}

export class MusicMediaSession {
  private readonly actions: MediaSessionAction[] = ['play', 'pause', 'nexttrack', 'previoustrack', 'seekto'];

  constructor(private readonly session?: MediaSession) {}

  bind(actions: MusicSessionActions): void {
    if (!this.session) return;
    const handlers: Partial<Record<MediaSessionAction, MediaSessionActionHandler>> = {
      play: () => actions.play(), pause: () => actions.pause(),
      nexttrack: () => actions.next(), previoustrack: () => actions.previous(),
      seekto: details => { if (details.seekTime !== undefined) actions.seek(details.seekTime); }
    };
    for (const action of this.actions) {
      try { this.session.setActionHandler(action, handlers[action] ?? null); } catch { /* Unsupported action. */ }
    }
  }

  update(track: { title: string; artist: string; artwork?: string } | undefined, playing: boolean): void {
    if (!this.session) return;
    if (!track) { this.clear(); return; }
    if (typeof MediaMetadata !== 'undefined') {
      this.session.metadata = new MediaMetadata({ title: track.title, artist: track.artist,
        artwork: track.artwork ? [{ src: track.artwork }] : [] });
    }
    this.session.playbackState = playing ? 'playing' : 'paused';
  }

  updatePosition(duration: number, position: number): void {
    if (!this.session || typeof this.session.setPositionState !== 'function') return;
    if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(position)) return;
    try {
      this.session.setPositionState({
        duration,
        playbackRate: 1,
        position: Math.max(0, Math.min(position, duration))
      });
    } catch { /* Some browsers reject position updates for streams. */ }
  }

  clear(): void {
    if (!this.session) return;
    this.session.metadata = null;
    this.session.playbackState = 'none';
  }

  dispose(): void {
    this.clear();
    if (!this.session) return;
    for (const action of this.actions) {
      try { this.session.setActionHandler(action, null); } catch { /* Unsupported action. */ }
    }
  }
}
