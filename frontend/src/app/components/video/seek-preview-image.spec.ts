import { fakeAsync, tick } from '@angular/core/testing';
import { of, Subject } from 'rxjs';
import { SeekPreviewImage } from './seek-preview-image';

describe('SeekPreviewImage', () => {
  it('debounces movement, retries an empty response and revokes the image on clear', fakeAsync(() => {
    const image = new Blob(['image']);
    const fetchImage = jasmine.createSpy('fetchImage').and.returnValues(of(null), of(image));
    const createUrl = spyOn(URL, 'createObjectURL').and.returnValue('blob:preview');
    const revokeUrl = spyOn(URL, 'revokeObjectURL');
    const preview = new SeekPreviewImage(fetchImage);

    preview.show('episode', 11, 60);
    tick(100);
    preview.show('episode', 13, 60);
    tick(40);
    expect(fetchImage).toHaveBeenCalledOnceWith('episode', 10);
    tick(350);
    expect(fetchImage).toHaveBeenCalledTimes(2);
    expect(createUrl).toHaveBeenCalledOnceWith(image);
    expect(preview.url).toBe('blob:preview');
    preview.clear();
    expect(revokeUrl).toHaveBeenCalledOnceWith('blob:preview');
    expect(preview.url).toBeUndefined();
  }));

  it('cancels the old request when the episode changes at the same timestamp', fakeAsync(() => {
    const oldImage = new Subject<Blob>();
    const fetchImage = jasmine.createSpy('fetchImage').and.returnValues(oldImage, of(null));
    const createUrl = spyOn(URL, 'createObjectURL');
    const preview = new SeekPreviewImage(fetchImage);

    preview.show('first', 59, 60);
    tick(140);
    preview.show('second', 60, 60);
    oldImage.next(new Blob(['stale']));
    expect(createUrl).not.toHaveBeenCalled();
    tick(140);
    expect(fetchImage.calls.allArgs()).toEqual([['first', 50], ['second', 50]]);
    preview.clear();
    tick(350);
    expect(fetchImage).toHaveBeenCalledTimes(2);
  }));
});
