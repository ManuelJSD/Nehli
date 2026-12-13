import { bindPlayerPointerControls } from './player-pointer-controls';

describe('bindPlayerPointerControls', () => {
  it('clears the touch preview before processing the tap and removes all handlers when aborted', () => {
    const player = document.createElement('div');
    const progress = document.createElement('div');
    progress.className = 'vjs-progress-control';
    player.append(progress);
    const calls: string[] = [];
    const controller = bindPlayerPointerControls(player, {
      tap: () => calls.push('tap'),
      preview: () => calls.push('preview'),
      hidePreview: () => calls.push('hide')
    });

    progress.dispatchEvent(new PointerEvent('pointermove'));
    progress.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'touch' }));
    progress.dispatchEvent(new PointerEvent('pointercancel'));
    expect(calls).toEqual(['preview', 'hide', 'tap', 'hide']);

    controller.abort();
    progress.dispatchEvent(new PointerEvent('pointerdown'));
    progress.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'touch' }));
    progress.dispatchEvent(new PointerEvent('pointerleave'));
    expect(calls).toEqual(['preview', 'hide', 'tap', 'hide']);
  });
});
