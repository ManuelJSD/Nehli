const countdownSeconds = 8;

export class AutoplayCountdown {
  private timer?: ReturnType<typeof setInterval>;
  private seconds = 0;

  get remaining(): number { return this.seconds; }

  start(canContinue: () => boolean, onElapsed: () => void): void {
    if (this.timer !== undefined) return;
    this.seconds = countdownSeconds;
    this.timer = setInterval(() => {
      if (!canContinue()) {
        this.cancel();
        return;
      }

      this.seconds--;
      if (this.seconds === 0) {
        this.cancel();
        onElapsed();
      }
    }, 1000);
  }

  cancel(): void {
    clearInterval(this.timer);
    this.timer = undefined;
    this.seconds = 0;
  }
}
