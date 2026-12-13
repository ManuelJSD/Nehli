import { fakeAsync, tick } from '@angular/core/testing';
import { PlaybackActivity } from './playback-activity';

describe('PlaybackActivity', () => {
  it('reports once per interval and clears the heartbeat when playback stops', fakeAsync(() => {
    const reportPlayback = jasmine.createSpy('reportPlayback');
    const activity = new PlaybackActivity({ reportPlayback });

    activity.start();
    activity.start();
    const id = reportPlayback.calls.first().args[0];
    tick(4999);
    activity.refresh();
    tick(1);
    activity.refresh();
    activity.stop();
    activity.stop();
    tick(5000);
    activity.start();
    activity.stop();

    expect(reportPlayback.calls.allArgs()).toEqual([
      [id, true, 1],
      [id, true, 2],
      [id, false, 3],
      [id, true, 4],
      [id, false, 5]
    ]);
  }));
});
