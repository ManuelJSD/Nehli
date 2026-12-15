import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SynopsisPreferencesService } from '../services/synopsis-preferences.service';
import { SynopsisComponent } from './synopsis.component';

describe('SynopsisComponent', () => {
  const endpoint = (url: string) => url.endsWith('/api/translation/synopsis');
  let automatic = signal(false);

  beforeEach(() => {
    automatic = signal(false);
    TestBed.configureTestingModule({
      imports: [SynopsisComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: SynopsisPreferencesService, useValue: { enabled: automatic, load() {} } }
      ]
    });
  });

  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('lets the reader translate or return to the original text', () => {
    const fixture = TestBed.createComponent(SynopsisComponent);
    const http = TestBed.inject(HttpTestingController);
    fixture.componentRef.setInput('text', 'A story');
    fixture.componentRef.setInput('language', 'en');
    fixture.detectChanges();

    const root: HTMLElement = fixture.nativeElement;
    root.querySelector('button')!.click();
    http.expectOne(request => endpoint(request.url)).flush({ synopsis: 'Una historia' });
    fixture.detectChanges();
    expect(root.querySelector('p')?.textContent?.trim()).toBe('Una historia');

    root.querySelector('button')!.click();
    fixture.detectChanges();
    expect(root.querySelector('p')?.textContent?.trim()).toBe('A story');
  });

  it('updates the translation when the featured title changes and keeps Spanish originals', () => {
    automatic.set(true);
    const fixture = TestBed.createComponent(SynopsisComponent);
    const http = TestBed.inject(HttpTestingController);
    fixture.componentRef.setInput('language', 'en');
    fixture.componentRef.setInput('text', 'First story');
    fixture.detectChanges();
    const first = http.expectOne(request => endpoint(request.url));

    fixture.componentRef.setInput('text', 'Second story');
    fixture.detectChanges();
    expect(first.cancelled).toBeTrue();
    http.expectOne(request => endpoint(request.url) && request.body.text === 'Second story')
      .flush({ synopsis: 'Segunda historia' });
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector('p')?.textContent?.trim()).toBe('Segunda historia');

    fixture.componentRef.setInput('language', 'es');
    fixture.componentRef.setInput('text', 'Texto original');
    fixture.detectChanges();
    http.expectNone(request => endpoint(request.url));
    expect(root.querySelector('button')).toBeNull();
    expect(root.querySelector('p')?.textContent?.trim()).toBe('Texto original');
  });
});
