(() => {
  if (window.nehliTvMoveFocus) return;
  const style = document.createElement('style');
  style.textContent = '[data-nehli-tv-focus]:focus, :focus-visible { outline: 3px solid #a9cbff !important; outline-offset: -3px !important; }';
  document.head.append(style);

  const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  const interactive = 'a[href], button, input, select, textarea, summary, [tabindex]';
  let previousFocus;

  function toggleFullscreen(player) {
    if (player.isFullWindow) {
      player.exitFullWindow();
    } else {
      player.enterFullWindow();
      player.one('dispose', () => { if (player.isFullWindow) player.exitFullWindow(); });
    }
    player.trigger('fullscreenchange');
    player.userActive(true);
    player.reportUserActivity();
    const play = player.el().querySelector('.vjs-play-control');
    if (play?.getClientRects().length) focus(play);
  }

  document.addEventListener('click', event => {
    const button = event.target.closest('.player-hero .vjs-fullscreen-control');
    const player = button?.closest('.video-js')?.player;
    if (!player) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    toggleFullscreen(player);
  }, true);

  function playback(key, active) {
    const hero = document.querySelector('.player-hero');
    if (!hero) return false;
    const player = hero.querySelector('.video-js');
    if (!player) return false;
    const settings = hero.querySelector('#player-settings-menu');
    const playbackApi = player.player;
    const play = player.querySelector('.vjs-play-control');
    const bigPlay = player.querySelector('.vjs-big-play-button');
    const surface = active === document.body || active === document.documentElement || active === player ||
      active.matches('.vjs-tech, .vjs-play-control, .vjs-progress-holder, .vjs-big-play-button');
    const resume = hero.querySelector('.player-resume:not([hidden]) .resume-primary');
    const overlayChoice = resume || hero.querySelector('.player-next .player-next-play');
    const mediaKey = ['PlayPause', 'Play', 'Pause', 'Rewind', 'FastForward'].includes(key);

    if (key === 'Back' && settings) {
      settings.querySelector('button[aria-label="Cerrar ajustes"]')?.click();
      if (play?.getClientRects().length) focus(play);
      return true;
    }
    if (key === 'Back' && playbackApi?.isFullWindow) {
      toggleFullscreen(playbackApi);
      return true;
    }
    if (playbackApi?.isFullWindow) {
      playbackApi.userActive(true);
      playbackApi.reportUserActivity();
    }
    if (!settings && key === 'ArrowUp' && surface && !overlayChoice) {
      const button = hero.querySelector('.player-settings-button');
      if (button && button.getClientRects().length) {
        focus(button);
        return true;
      }
    }
    if (overlayChoice && ((key === 'Enter' && surface) || key === 'Play' || key === 'PlayPause')) {
      overlayChoice.click();
      if (play?.getClientRects().length) focus(play);
      return true;
    }
    if (mediaKey || (!settings && surface && !overlayChoice)) {
      if (['Enter', 'PlayPause', 'Play', 'Pause'].includes(key) && play) {
        const video = player.querySelector('video');
        if (key !== 'Play' && key !== 'Pause' || (video && video.paused === (key === 'Play'))) {
          if (video?.paused && bigPlay?.getClientRects().length && !player.classList.contains('vjs-has-started')) bigPlay.click();
          else play.click();
          if (play.getClientRects().length) focus(play);
        }
        return true;
      }
      if (['ArrowLeft', 'ArrowRight', 'Rewind', 'FastForward'].includes(key) && !settings) {
        const backwards = key === 'ArrowLeft' || key === 'Rewind';
        const duration = playbackApi?.duration();
        if (Number.isFinite(duration) && duration > 0) {
          playbackApi.currentTime(Math.max(0, Math.min(duration, playbackApi.currentTime() + (backwards ? -10 : 10))));
          playbackApi.reportUserActivity();
        }
        return true;
      }
    }
    return false;
  }

  function focus(element) {
    previousFocus?.removeAttribute('data-nehli-tv-focus');
    element.setAttribute('data-nehli-tv-focus', '');
    element.focus({ preventScroll: true });
    element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    previousFocus = element;
  }

  function move(key) {
    const active = document.activeElement;
    const dialog = Array.from(document.querySelectorAll('dialog[open]')).pop();
    if (!dialog && playback(key, active)) return true;
    const settings = document.querySelector('#player-settings-menu');
    const scope = dialog || settings || document.querySelector('.player-hero .video-js.vjs-fullscreen') || document;
    if (key === 'Back') {
      if (!dialog) return false;
      dialog.close();
      return true;
    }
    if (key === 'Enter' && scope.contains(active) && active.matches('button, a[href], summary, input[type=checkbox]')) {
      if (active.matches(':disabled')) return false;
      active.click();
      if (active.matches('.player-settings-button')) {
        requestAnimationFrame(() => {
          const menu = document.getElementById('player-settings-menu');
          const first = menu?.querySelector('#audioSelect') || menu?.querySelector('#subtitleSelect') || menu?.querySelector('select');
          if (first) focus(first);
        });
      }
      return true;
    }
    const direction = directions[key];
    if (!direction) return false;
    const [dx, dy] = direction;
    if (settings && ((dx > 0 && active.id === 'audioSelect') || (dx < 0 && active.id === 'subtitleSelect'))) {
      const track = settings.querySelector(dx > 0 ? '#subtitleSelect' : '#audioSelect');
      if (track) { focus(track); return true; }
    }
    if (active.matches('textarea, [contenteditable=true], .video-js, input[type=range], input[type=number]')) return false;
    if (dx && active.matches('input:not([type=button]):not([type=submit]):not([type=checkbox])')) return false;

    const origin = active.getBoundingClientRect();
    const hasFocus = active !== document.body && active !== document.documentElement &&
      scope.contains(active) && origin.width > 0 && origin.height > 0;
    let next;
    let shortest = Infinity;
    for (const element of scope.querySelectorAll(interactive)) {
      if (element === active || (element.tabIndex < 0 && !element.matches('summary:not([tabindex])')) ||
          element.matches(':disabled') || element.closest('[inert], [aria-hidden=true]')) continue;
      const box = element.getBoundingClientRect();
      if (!box.width || !box.height || getComputedStyle(element).visibility !== 'visible') continue;

      if (!hasFocus) {
        if (box.bottom <= 0 || box.top >= innerHeight || box.right <= 0 || box.left >= innerWidth) continue;
        next = element;
        break;
      }
      const x = box.left + box.width / 2 - origin.left - origin.width / 2;
      const y = box.top + box.height / 2 - origin.top - origin.height / 2;
      const forward = x * dx + y * dy;
      if (forward <= 1) continue;
      const lateral = dx ? Math.max(origin.top - box.bottom, box.top - origin.bottom, 0)
        : Math.max(origin.left - box.right, box.left - origin.right, 0);
      const distance = forward + 5 * lateral + 0.25 * Math.abs(x * dy - y * dx);
      if (distance < shortest) { shortest = distance; next = element; }
    }
    if (!next) return false;
    focus(next);
    return document.activeElement === next;
  }

  window.nehliTvMoveFocus = move;
  document.addEventListener('keydown', event => {
    if (!event.defaultPrevented && !event.altKey && !event.ctrlKey && directions[event.key] && move(event.key)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
})();
