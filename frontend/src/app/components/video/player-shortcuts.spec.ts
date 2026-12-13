import { playerShortcut } from './player-shortcuts';

describe('playerShortcut', () => {
  const player = document.createElement('div');
  const input = document.createElement('input');
  const button = document.createElement('button');
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  button.append(icon);
  player.append(input, button);

  function key(target: Element, value: string, settingsOpen = false, init: KeyboardEventInit = {}, subtitles = true) {
    const event = new KeyboardEvent('keydown', { key: value, ...init });
    Object.defineProperty(event, 'target', { value: target });
    return playerShortcut(event, player, settingsOpen, subtitles);
  }

  it('handles seek and subtitle shortcuts on the player or the page body', () => {
    expect(key(player, 'ArrowLeft')).toBe(-10);
    expect(key(document.body, 'L')).toBe(10);
    expect(key(player, 'c')).toBe('toggle-subtitle');
    expect(key(player, 'c', false, {}, false)).toBeUndefined();
  });

  it('leaves focused controls, text composition and modified keys alone', () => {
    expect(key(input, 'j')).toBeUndefined();
    expect(key(icon, 'ArrowLeft')).toBeUndefined();
    expect(key(player, 'j', false, { isComposing: true })).toBeUndefined();
    expect(key(player, 'ArrowRight', false, { altKey: true })).toBeUndefined();
    expect(key(document.createElement('div'), 'j')).toBeUndefined();
  });

  it('lets Escape close settings while suppressing playback shortcuts', () => {
    expect(key(input, 'Escape', true)).toBe('close-settings');
    expect(key(player, 'ArrowRight', true)).toBeUndefined();
  });
});
