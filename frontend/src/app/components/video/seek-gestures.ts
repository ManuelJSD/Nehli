export class SeekGestures {
  feedback = '';
  private feedbackTimer?: ReturnType<typeof setTimeout>;
  private lastTap?: { side: -1 | 1; time: number };

  tap(side: -1 | 1): number | undefined {
    const time = performance.now();
    if (this.lastTap?.side === side && time - this.lastTap.time < 360) {
      this.lastTap = undefined;
      return side * 10;
    }
    this.lastTap = { side, time };
    return undefined;
  }

  showFeedback(seconds: number): void {
    this.feedback = (seconds > 0 ? '+' : '−') + Math.abs(seconds) + ' s';
    clearTimeout(this.feedbackTimer);
    this.feedbackTimer = setTimeout(() => { this.feedback = ''; }, 800);
  }

  reset(): void {
    clearTimeout(this.feedbackTimer);
    this.feedbackTimer = undefined;
    this.lastTap = undefined;
    this.feedback = '';
  }
}
