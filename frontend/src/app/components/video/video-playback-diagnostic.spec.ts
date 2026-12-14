import { Subject } from 'rxjs';
import type { PlaybackDiagnostic } from '../../services/video.service';
import { VideoPlaybackDiagnostic } from './video-playback-diagnostic';

describe('VideoPlaybackDiagnostic', () => {
  it('cancels the previous source request and measures startup only for the current source', () => {
    const oldRequest = new Subject<PlaybackDiagnostic>();
    const currentRequest = new Subject<PlaybackDiagnostic>();
    const fetch = jasmine.createSpy('fetch').and.returnValues(oldRequest, currentRequest);
    const diagnostic = new VideoPlaybackDiagnostic(fetch);
    const now = spyOn(performance, 'now').and.returnValue(100);
    const first = diagnostic.begin(true);
    diagnostic.toggle();
    expect(fetch).toHaveBeenCalledOnceWith(first);

    const second = diagnostic.begin(true);
    expect(second).not.toBe(first);
    oldRequest.next({ mode: 'direct', counters: {}, milliseconds: 10 });
    expect(diagnostic.data).toBeUndefined();

    now.and.returnValue(135);
    diagnostic.recordStart();
    now.and.returnValue(200);
    diagnostic.recordStart();
    expect(diagnostic.startupMs).toBe(35);
    expect(fetch.calls.allArgs()).toEqual([[first], [second]]);
    currentRequest.next({ mode: 'direct', counters: {}, milliseconds: 12 });
    expect(diagnostic.modeLabel).toBe('Reproducción directa');

    expect(diagnostic.begin(false)).toBeUndefined();
    diagnostic.refresh();
    diagnostic.recordStart();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(diagnostic.startupMs).toBeUndefined();
  });

  it('starts the measurement when a paused source is played and discards a cancelled attempt', () => {
    const diagnostic = new VideoPlaybackDiagnostic(jasmine.createSpy('fetch'));
    const now = spyOn(performance, 'now').and.returnValue(100);
    diagnostic.begin(true, true);
    now.and.returnValue(20000);
    diagnostic.recordStart();
    expect(diagnostic.startupMs).toBeUndefined();

    diagnostic.requestPlayback();
    now.and.returnValue(21000);
    diagnostic.pausePlayback();
    now.and.returnValue(30000);
    diagnostic.requestPlayback();
    now.and.returnValue(30150);
    diagnostic.recordStart();
    expect(diagnostic.startupMs).toBe(150);
  });
});
