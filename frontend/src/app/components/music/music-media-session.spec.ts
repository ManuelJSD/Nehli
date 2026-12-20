import { MusicMediaSession } from './music-media-session';

describe('MusicMediaSession', () => {
  it('conecta los controles del dispositivo y los libera al cerrar', () => {
    const handlers = new Map<MediaSessionAction, MediaSessionActionHandler | null>();
    const session = { setActionHandler: (action: MediaSessionAction, handler: MediaSessionActionHandler | null) =>
      handlers.set(action, handler), metadata: null, playbackState: 'none' } as unknown as MediaSession;
    const actions = { play: jasmine.createSpy(), pause: jasmine.createSpy(), next: jasmine.createSpy(),
      previous: jasmine.createSpy(), seek: jasmine.createSpy() };
    const controller = new MusicMediaSession(session);
    controller.bind(actions);
    handlers.get('nexttrack')?.({ action: 'nexttrack' });
    handlers.get('seekto')?.({ action: 'seekto', seekTime: 42 });
    expect(actions.next).toHaveBeenCalled();
    expect(actions.seek).toHaveBeenCalledWith(42);
    controller.dispose();
    expect(handlers.get('nexttrack')).toBeNull();
    expect(session.playbackState).toBe('none');
  });

  it('admite navegadores sin Media Session', () => {
    const controller = new MusicMediaSession();
    expect(() => controller.dispose()).not.toThrow();
  });
});
