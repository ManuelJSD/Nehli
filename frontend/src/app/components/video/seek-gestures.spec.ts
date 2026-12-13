import { fakeAsync, tick } from '@angular/core/testing';
import { SeekGestures } from './seek-gestures';

describe('SeekGestures', () => {
  it('only skips after two taps on the same side within the gesture window', () => {
    const clock = spyOn(performance, 'now').and.returnValue(0);
    const gestures = new SeekGestures();
    expect(gestures.tap(-1)).toBeUndefined();
    clock.and.returnValue(50);
    expect(gestures.tap(1)).toBeUndefined();
    clock.and.returnValue(410);
    expect(gestures.tap(1)).toBeUndefined();
    clock.and.returnValue(450);
    expect(gestures.tap(1)).toBe(10);
    expect(gestures.tap(-1)).toBeUndefined();
    expect(gestures.tap(-1)).toBe(-10);
  });

  it('clears feedback and a pending tap when a new episode is selected', fakeAsync(() => {
    const gestures = new SeekGestures();
    gestures.tap(1);
    gestures.showFeedback(-10);
    expect(gestures.feedback).toBe('−10 s');
    gestures.reset();
    expect(gestures.feedback).toBe('');
    expect(gestures.tap(1)).toBeUndefined();
    gestures.showFeedback(10);
    tick(799);
    expect(gestures.feedback).toBe('+10 s');
    tick(1);
    expect(gestures.feedback).toBe('');
  }));
});
