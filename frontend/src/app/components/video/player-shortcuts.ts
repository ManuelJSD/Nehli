type PlayerShortcut = -10 | 10 | 'toggle-subtitle' | 'close-settings';

const interactiveControl = 'input, select, textarea, button, a, summary, [contenteditable], [role="slider"]';

export function playerShortcut(
  event: KeyboardEvent,
  player: Element,
  settingsOpen: boolean,
  subtitlesAvailable: boolean
): PlayerShortcut | undefined {
  if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return undefined;
  if (event.key === 'Escape' && settingsOpen) return 'close-settings';

  const target = event.target instanceof Element ? event.target : null;
  if (settingsOpen || target?.closest(interactiveControl)) return undefined;
  if (target !== player.ownerDocument.body && !player.contains(target)) return undefined;

  switch (event.key.toLowerCase()) {
    case 'arrowleft':
    case 'j':
      return -10;
    case 'arrowright':
    case 'l':
      return 10;
    case 'c':
      return subtitlesAvailable ? 'toggle-subtitle' : undefined;
    default:
      return undefined;
  }
}
