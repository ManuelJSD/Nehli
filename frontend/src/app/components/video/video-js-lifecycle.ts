import videojs from 'video.js';
import { bindPlayerPointerControls } from './player-pointer-controls';

export type VideoJsPlayer = ReturnType<typeof videojs>;

const playerSpanish = {
  'Play': 'Reproducir',
  'Pause': 'Pausar',
  'Play Video': 'Reproducir vídeo',
  'Mute': 'Silenciar',
  'Unmute': 'Activar sonido',
  'Volume Level': 'Volumen',
  'Progress Bar': 'Progreso',
  'Playback Rate': 'Velocidad de reproducción',
  'Fullscreen': 'Pantalla completa',
  'Exit Fullscreen': 'Salir de pantalla completa',
  'Picture-in-Picture': 'Imagen en imagen',
  'Exit Picture-in-Picture': 'Salir de imagen en imagen',
  'Skip backward {1} seconds': 'Retroceder {1} segundos',
  'Skip forward {1} seconds': 'Adelantar {1} segundos',
  'Current Time': 'Tiempo transcurrido',
  'Duration': 'Duración'
};

const playerControls = {
  skipButtons: { backward: 10, forward: 10 },
  volumePanel: { inline: false },
  remainingTimeDisplay: false,
  subsCapsButton: false,
  playbackRateMenuButton: false
};

export class VideoJsLifecycle {
  private instance?: VideoJsPlayer;
  private pointerControls?: AbortController;

  get player(): VideoJsPlayer | undefined { return this.instance; }

  ensure(
    element: string | Element,
    overlay: HTMLElement,
    speeds: number[],
    pointer: Parameters<typeof bindPlayerPointerControls>[1],
    onCreate: (player: VideoJsPlayer) => void
  ): VideoJsPlayer {
    if (this.instance) return this.instance;

    // VHS otherwise starts at a 30-second goal and ramps up to its default 60-second cap.
    const { Vhs } = videojs as typeof videojs & { Vhs?: { GOAL_BUFFER_LENGTH: number } };
    if (Vhs) Vhs.GOAL_BUFFER_LENGTH = 60;
    const player = videojs(element, {
      controls: true,
      preload: 'auto',
      preferFullWindow: true,
      poster: 'assets/images/logo.webp',
      aspectRatio: '16:9',
      language: 'es',
      languages: { es: playerSpanish },
      playbackRates: speeds,
      controlBar: playerControls
    });
    this.instance = player;
    player.el().append(overlay);
    // Keep the inactivity timeout active when the pointer leaves the controls.
    player.getChild('controlBar')?.on('mouseleave', (event: Event) => player.reportUserActivity(event));
    this.pointerControls = bindPlayerPointerControls(player.el(), pointer);
    onCreate(player);
    return player;
  }

  dispose(): void {
    this.pointerControls?.abort();
    this.pointerControls = undefined;
    this.instance?.dispose();
    this.instance = undefined;
  }
}
