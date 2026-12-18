import { HttpClient } from '@angular/common/http';
import { Directive, ElementRef, Injectable, Input, OnChanges, OnDestroy } from '@angular/core';
import { catchError, Observable, retry, shareReplay, throwError, timer } from 'rxjs';

@Injectable({ providedIn: 'root' })
export class CatalogThumbnailCache {
  private readonly images = new Map<string, Observable<Blob>>();

  constructor(private http: HttpClient) {}

  load(url: string): Observable<Blob> {
    let image = this.images.get(url);
    if (!image) {
      image = this.http.get(url, { responseType: 'blob', withCredentials: true }).pipe(
        retry({ count: 5, delay: (_, attempt) => timer(Math.min(2000 * attempt, 12000)) }),
        catchError(error => {
          this.images.delete(url);
          return throwError(() => error);
        }),
        shareReplay({ bufferSize: 1, refCount: false })
      );
      this.images.set(url, image);
      if (this.images.size > 120) this.images.delete(this.images.keys().next().value!);
    }
    return image;
  }
}

@Directive({ selector: 'img[catalogThumbnail]', standalone: true })
export class CatalogThumbnailDirective implements OnChanges, OnDestroy {
  @Input() catalogThumbnail = '';
  private observer?: IntersectionObserver;
  private subscription?: import('rxjs').Subscription;
  private objectUrl?: string;
  private generation = 0;

  constructor(private element: ElementRef<HTMLImageElement>, private cache: CatalogThumbnailCache) {}

  ngOnChanges(): void {
    this.clear();
    const generation = ++this.generation;
    const image = this.element.nativeElement;
    image.src = 'assets/images/miniatura_default.webp';
    if (!this.catalogThumbnail) return;
    const load = () => {
      this.observer?.disconnect();
      this.subscription = this.cache.load(this.catalogThumbnail).subscribe({
        next: blob => {
          if (generation !== this.generation || !blob.size) return;
          this.objectUrl = URL.createObjectURL(blob);
          image.src = this.objectUrl;
        },
        error: () => { image.src = 'assets/images/miniatura_default.webp'; }
      });
    };
    if ('IntersectionObserver' in window) {
      this.observer = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) load();
      }, { rootMargin: '200px' });
      this.observer.observe(image);
    } else load();
  }

  private clear(): void {
    this.observer?.disconnect();
    this.subscription?.unsubscribe();
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.objectUrl = undefined;
  }

  ngOnDestroy(): void {
    this.generation++;
    this.clear();
  }
}
