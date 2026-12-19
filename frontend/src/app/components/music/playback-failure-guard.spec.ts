import { PlaybackFailureGuard } from './playback-failure-guard';

describe('PlaybackFailureGuard', () => {
  it('salta fallos únicos y se detiene al alcanzar el límite', () => {
    const guard = new PlaybackFailureGuard(3);
    expect(guard.fail(1)).toBe('skip');
    expect(guard.fail(1)).toBe('duplicate');
    expect(guard.fail(2)).toBe('skip');
    expect(guard.fail(3)).toBe('stop');
  });

  it('reinicia el contador tras reproducir una pista', () => {
    const guard = new PlaybackFailureGuard(2);
    expect(guard.fail(1)).toBe('skip');
    guard.reset();
    expect(guard.fail(2)).toBe('skip');
  });
});
