export class PlaybackFailureGuard {
  private lastFailedId?: number;
  private consecutive = 0;

  constructor(private readonly limit = 5) {}

  fail(id: number): 'duplicate' | 'skip' | 'stop' {
    if (this.lastFailedId === id) return 'duplicate';
    this.lastFailedId = id;
    return ++this.consecutive >= this.limit ? 'stop' : 'skip';
  }

  reset(): void {
    this.lastFailedId = undefined;
    this.consecutive = 0;
  }
}
