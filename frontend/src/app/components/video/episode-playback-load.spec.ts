import { fakeAsync, tick } from '@angular/core/testing';
import { NEVER, of, Subject } from 'rxjs';
import type { VideoMetadata } from '../../interfaces/video.interface';
import { EpisodePlaybackLoad } from './episode-playback-load';

describe('EpisodePlaybackLoad', () => {
  it('cancels the old episode and continues without saved progress after a timeout', fakeAsync(() => {
    const oldMetadata = new Subject<VideoMetadata>();
    const metadata = { duration: 1200 } as VideoMetadata;
    const getVideoMetadata = jasmine.createSpy('getVideoMetadata').and.returnValues(oldMetadata, of(metadata));
    const get = jasmine.createSpy('get').and.returnValues(of(null), NEVER);
    const load = jasmine.createSpy('load').and.returnValue(of({}));
    const loader = new EpisodePlaybackLoad({ getVideoMetadata }, { get }, { load });
    const first = { next: jasmine.createSpy('first next'), error: jasmine.createSpy('first error') };
    const second = { next: jasmine.createSpy('second next'), error: jasmine.createSpy('second error') };

    loader.start('first', first);
    loader.start('second', second);
    oldMetadata.next(metadata);
    oldMetadata.complete();
    tick(2499);
    expect(first.next).not.toHaveBeenCalled();
    expect(second.next).not.toHaveBeenCalled();
    tick(1);
    expect(second.next).toHaveBeenCalledOnceWith({ metadata, progress: null, preferences: {} });
    expect(second.error).not.toHaveBeenCalled();
  }));
});
