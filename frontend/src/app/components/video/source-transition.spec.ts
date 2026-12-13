import { SourceTransition } from './source-transition';

describe('SourceTransition', () => {
  it('carries the playback snapshot across rapid source changes and ignores obsolete callbacks', () => {
    const player = { one: jasmine.createSpy('one'), off: jasmine.createSpy('off') };
    const transition = new SourceTransition();
    const ready = jasmine.createSpy('ready');
    const snapshot = { time: 47, paused: true };
    transition.wait(player, snapshot, ready);
    const first = player.one.calls.mostRecent().args[1];

    transition.wait(player, transition.pending!, ready);
    expect(player.off).toHaveBeenCalledOnceWith('loadedmetadata', first);
    first();
    expect(ready).not.toHaveBeenCalled();
    expect(transition.pending).toEqual(snapshot);

    const latest = player.one.calls.mostRecent().args[1];
    latest();
    latest();
    expect(transition.pending).toBeUndefined();
    expect(ready).toHaveBeenCalledTimes(1);

    transition.wait(player, snapshot, ready);
    const cancelled = player.one.calls.mostRecent().args[1];
    transition.cancel();
    cancelled();
    expect(ready).toHaveBeenCalledTimes(1);
    expect(transition.pending).toBeUndefined();
  });
});
