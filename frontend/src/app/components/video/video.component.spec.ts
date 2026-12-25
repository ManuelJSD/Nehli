import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { LoginService } from '../../services/login.service';
import { ComponentsModule } from '../components.module';

import { VideoComponent } from './video.component';

describe('VideoComponent', () => {
  let component: VideoComponent;
  let fixture: ComponentFixture<VideoComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ComponentsModule],
      providers: [
        provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
        { provide: ActivatedRoute, useValue: { snapshot: {
          params: { category: 'Series', subcategory: 'Serie', video: 'S01E01.mp4' },
          queryParamMap: convertToParamMap({})
        } } }
      ]
    })
    .compileComponents();

    fixture = TestBed.createComponent(VideoComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('hides the copy removal action from non-admins', () => {
    spyOn(TestBed.inject(LoginService), 'isAdmin').and.returnValue(false);
    component.preparedCopy.id = 'ready-copy';
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[aria-label="Copia preparada"]')).toBeNull();
  });

  it('removes a prepared copy only after the administrator confirms', () => {
    spyOn(TestBed.inject(LoginService), 'isAdmin').and.returnValue(true);
    const http = TestBed.inject(HttpTestingController);
    component.preparedCopy.load('Series/Serie/S01E01.mp4');
    http.expectOne(req => req.method === 'GET' && req.url.endsWith('/preparation/current-copy'))
      .flush({ available: true, id: 'ready-copy' });
    fixture.detectChanges();
    const section: HTMLElement = fixture.nativeElement.querySelector('[aria-label="Copia preparada"]');
    section.querySelector('button')!.click();
    fixture.detectChanges();
    const request = (req: { method: string; url: string }) =>
      req.method === 'DELETE' && req.url.endsWith('/preparation/ready-copy/copy');
    http.expectNone(request);
    section.querySelector('button')!.click();
    http.expectOne(request).flush(null);
    fixture.detectChanges();
    expect(section.textContent).toContain('El original se conserva.');
  });

  it('shows whether the prepared copy exists and is being loaded', () => {
    spyOn(TestBed.inject(LoginService), 'isAdmin').and.returnValue(true);
    const http = TestBed.inject(HttpTestingController);
    component.preparedCopy.load('Series/Serie/S01E01.mp4');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[aria-label="Copia preparada"]').textContent)
      .toContain('Comprobando si el vídeo tiene copia preparada');
    http.expectOne(req => req.method === 'GET' && req.url.endsWith('/preparation/current-copy'))
      .flush({ available: true, id: 'ready-copy' });
    component.loadingVideo = true;
    (component as unknown as { metadata: { prepared: boolean } }).metadata = { prepared: true };
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[aria-label="Copia preparada"]').textContent)
      .toContain('Cargando la copia preparada');
    component.loadingVideo = false;
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[aria-label="Copia preparada"]').textContent)
      .toContain('se está usando en la reproducción');
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
