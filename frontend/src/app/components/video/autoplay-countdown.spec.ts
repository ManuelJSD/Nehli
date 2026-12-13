import { fakeAsync, tick } from '@angular/core/testing';
import { AutoplayCountdown } from './autoplay-countdown';

describe('AutoplayCountdown', () => {
  it('starts the next episode once after eight seconds even if offered twice', fakeAsync(() => {
    const countdown = new AutoplayCountdown();
    const next = jasmine.createSpy('next');
    countdown.start(() => true, next);
    tick(3000);
    countdown.start(() => true, next);
    expect(countdown.remaining).toBe(5);
    tick(4999);
    expect(next).not.toHaveBeenCalled();
    tick(1001);
    expect(next).toHaveBeenCalledTimes(1);
    expect(countdown.remaining).toBe(0);
  }));

  it('stops when the episode is no longer ended or the user cancels', fakeAsync(() => {
    const countdown = new AutoplayCountdown();
    const next = jasmine.createSpy('next');
    let ended = true;
    countdown.start(() => ended, next);
    tick(2000);
    ended = false;
    tick(1000);
    expect(countdown.remaining).toBe(0);
    countdown.start(() => true, next);
    countdown.cancel();
    tick(8000);
    expect(next).not.toHaveBeenCalled();
  }));
});
