import { of, Subject } from 'rxjs';
import { PlayerPreparedCopy } from './player-prepared-copy';

describe('PlayerPreparedCopy', () => {
  it('ignores a previous lookup and applies the removal result only to its episode', () => {
    const oldLookup = new Subject<{ available: boolean; id?: string }>();
    const deletion = new Subject<void>();
    const currentCopy = jasmine.createSpy('currentCopy').and.returnValues(
      oldLookup, of({ available: true, id: 'b' }), of({ available: true, id: 'c' })
    );
    const removeCopy = jasmine.createSpy('removeCopy').and.returnValue(deletion);
    const copy = new PlayerPreparedCopy({ currentCopy, removeCopy });
    copy.load('first');
    copy.load('second');
    oldLookup.next({ available: true, id: 'a' });
    expect(copy.id).toBe('b');

    copy.remove(false);
    copy.confirmRemoval = true;
    copy.remove(true);
    expect(removeCopy).not.toHaveBeenCalled();
    copy.remove(false);
    expect(removeCopy).toHaveBeenCalledOnceWith('b');

    copy.load('third');
    deletion.next();
    expect(copy.id).toBe('c');
    expect(copy.busy).toBeFalse();
    expect(copy.message).toBe('');
    expect(copy.status).toBe('available');
  });

  it('reports whether the copy is being checked, unavailable or failed', () => {
    const lookup = new Subject<{ available: boolean; id?: string }>();
    const currentCopy = jasmine.createSpy('currentCopy').and.returnValue(lookup);
    const copy = new PlayerPreparedCopy({ currentCopy, removeCopy: jasmine.createSpy('removeCopy') });
    expect(copy.status).toBe('idle');
    copy.load('episode');
    expect(copy.status).toBe('checking');
    lookup.next({ available: false });
    expect(copy.status).toBe('unavailable');
    expect(copy.id).toBeUndefined();

    copy.load('second');
    expect(copy.status).toBe('checking');
    copy.load();
    expect(copy.status).toBe('idle');
  });

  it('marks check failures without keeping a stale copy', () => {
    const lookup = new Subject<{ available: boolean; id?: string }>();
    const copy = new PlayerPreparedCopy({
      currentCopy: jasmine.createSpy('currentCopy').and.returnValue(lookup),
      removeCopy: jasmine.createSpy('removeCopy')
    });
    copy.load('episode');
    lookup.error(new Error('offline'));
    expect(copy.status).toBe('error');
    expect(copy.id).toBeUndefined();
  });
});
