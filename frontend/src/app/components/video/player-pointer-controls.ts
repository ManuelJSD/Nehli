interface PointerControls {
  tap(event: PointerEvent): void;
  preview(event: PointerEvent): void;
  hidePreview(): void;
}

export function bindPlayerPointerControls(player: Element, controls: PointerControls): AbortController {
  const controller = new AbortController();
  const options = { signal: controller.signal };
  const capture = { ...options, capture: true };
  const progress = player.querySelector<HTMLElement>('.vjs-progress-control');

  player.addEventListener('pointerup', event => controls.tap(event as PointerEvent), options);
  player.addEventListener('pointerup', event => {
    if ((event as PointerEvent).pointerType === 'touch') controls.hidePreview();
  }, capture);
  progress?.addEventListener('pointerdown', event => controls.preview(event), capture);
  progress?.addEventListener('pointermove', event => controls.preview(event), capture);
  progress?.addEventListener('pointerleave', () => controls.hidePreview(), options);
  progress?.addEventListener('pointercancel', () => controls.hidePreview(), options);
  return controller;
}
