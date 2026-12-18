import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { VideoService } from '../../services/video.service';
import { ComponentsModule } from '../components.module';
import { BrowserComponent } from './browser.component';

describe('Editor de fichas', () => {
  let fixture: ComponentFixture<BrowserComponent>;
  let component: BrowserComponent;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ComponentsModule],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()]
    }).compileComponents();
    fixture = TestBed.createComponent(BrowserComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    component.selectedTitle = {
      title: 'Al límite', displayTitle: 'Al límite', category: 'Peliculas',
      imageUrl: '/poster', playUrl: []
    };
    component.editing = true;
    component.editorBusy = false;
    fixture.detectChanges();
  });

  it('abre el selector desde el botón de portada', () => {
    const input: HTMLInputElement = fixture.nativeElement.querySelector('input[type=file]');
    const button: HTMLButtonElement = fixture.nativeElement.querySelector('.cover-select');
    const picker = spyOn(input, 'showPicker');
    button.click();
    expect(picker).toHaveBeenCalled();
    expect(input.disabled).toBeFalse();
  });

  it('lee la imagen elegida y habilita el editor', async () => {
    const input: HTMLInputElement = fixture.nativeElement.querySelector('input[type=file]');
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array([255, 216, 255, 1, 2, 3])], 'portada.jpg', { type: 'image/jpeg' }));
    input.files = transfer.files;
    input.dispatchEvent(new Event('change'));
    for (let n = 0; n < 30 && component.editorBusy; n++) {
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    expect(component.editImageName).toBe('portada.jpg');
    expect(component.editImage).toBeTruthy();
    expect(component.editorBusy).toBeFalse();
  });

  it('envía la ficha al pulsar Guardar', () => {
    const service = TestBed.inject(VideoService);
    const save = spyOn(service, 'saveCatalogEdit').and.returnValue(of(undefined));
    spyOn(service, 'getVideoInfo').and.returnValue(of({}));
    component.editTitle = 'Título nuevo';
    fixture.detectChanges();
    const button: HTMLButtonElement = fixture.nativeElement.querySelector('.catalog-editor .play-link');
    button.click();
    expect(save).toHaveBeenCalled();
    expect(component.editSuccess).toBe('Ficha guardada.');
  });
});
