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
  });
});
