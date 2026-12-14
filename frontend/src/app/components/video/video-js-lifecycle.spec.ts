import { VideoJsLifecycle } from './video-js-lifecycle';

describe('VideoJsLifecycle', () => {
  it('initializes once and detaches the pointer handlers when disposed', () => {
    const host = document.createElement('div');
    const video = document.createElement('video');
    const overlay = document.createElement('div');
    host.append(video);
    document.body.append(host);

    const lifecycle = new VideoJsLifecycle();
    const tap = jasmine.createSpy('tap');
    const pointers = { tap, preview: jasmine.createSpy('preview'), hidePreview: jasmine.createSpy('hidePreview') };
    const onCreate = jasmine.createSpy('onCreate');
    try {
      const first = lifecycle.ensure(video, overlay, [1], pointers, onCreate);
      const root = first.el();
      expect(lifecycle.ensure(video, overlay, [1], pointers, onCreate)).toBe(first);
      expect(onCreate).toHaveBeenCalledOnceWith(first);
      expect(overlay.parentElement === root).toBeTrue();
      root.dispatchEvent(new PointerEvent('pointerup'));
      expect(tap).toHaveBeenCalledTimes(1);

      lifecycle.dispose();
      lifecycle.dispose();
      expect(first.isDisposed()).toBeTrue();
      expect(lifecycle.player).toBeUndefined();
      root.dispatchEvent(new PointerEvent('pointerup'));
      expect(tap).toHaveBeenCalledTimes(1);
    } finally {
      lifecycle.dispose();
      host.remove();
    }
  });
});
