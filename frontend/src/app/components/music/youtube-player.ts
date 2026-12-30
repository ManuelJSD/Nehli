export interface YoutubePlayer {
  destroy(): void;
  playVideo(): void;
  pauseVideo(): void;
  loadVideoById?(videoId: string, startSeconds?: number): void;
  getPlayerState?(): number;
  getCurrentTime(): number;
  getVolume(): number;
  setVolume(volume: number): void;
  isMuted(): boolean;
  mute(): void;
  unMute(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
}

interface YoutubeApi {
  Player: new (iframe: HTMLIFrameElement, options: {
    events: {
      onAutoplayBlocked?: () => void;
      onError: (event: { data: number }) => void;
      onReady: () => void;
      onStateChange: (event: { data: number }) => void;
    };
  }) => YoutubePlayer;
}

type YoutubeWindow = Window & { YT?: YoutubeApi; onYouTubeIframeAPIReady?: () => void };
let pendingApi: Promise<YoutubeApi> | undefined;

export function loadYoutubePlayer(): Promise<YoutubeApi> {
  const page = window as YoutubeWindow;
  if (page.YT?.Player) return Promise.resolve(page.YT);
  if (!pendingApi) {
    pendingApi = new Promise((resolve, reject) => {
      const previous = page.onYouTubeIframeAPIReady;
      const script = document.createElement('script');
      const finish = (api?: YoutubeApi) => {
        window.clearTimeout(timeout);
        page.onYouTubeIframeAPIReady = previous;
        if (api) resolve(api);
        else {
          script.remove();
          reject(new Error('No se pudo cargar el reproductor de YouTube.'));
        }
      };
      const timeout = window.setTimeout(() => finish(), 8000);
      page.onYouTubeIframeAPIReady = () => {
        finish(page.YT);
        previous?.();
      };
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = () => finish();
      document.head.appendChild(script);
    });
    pendingApi.catch(() => { pendingApi = undefined; });
  }
  return pendingApi;
}
