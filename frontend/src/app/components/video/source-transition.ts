export interface PlaybackSnapshot {
  time: number;
  paused: boolean;
}

interface MetadataEvents {
  one(event: 'loadedmetadata', handler: () => void): void;
  off(event: 'loadedmetadata', handler: () => void): void;
}

export class SourceTransition {
  private transition?: { player: MetadataEvents; snapshot: PlaybackSnapshot; handler: () => void };

  get pending(): PlaybackSnapshot | undefined { return this.transition?.snapshot; }

  wait(player: MetadataEvents, snapshot: PlaybackSnapshot, onReady: () => void): void {
    this.cancel();
    const handler = () => {
      if (this.transition?.handler !== handler) return;
      this.transition = undefined;
      onReady();
    };
    this.transition = { player, snapshot, handler };
    player.one('loadedmetadata', handler);
  }

  cancel(): void {
    const transition = this.transition;
    this.transition = undefined;
    if (transition) transition.player.off('loadedmetadata', transition.handler);
  }
}
