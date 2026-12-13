import { Observable, Subscription } from 'rxjs';

export class SeekPreviewImage {
  url?: string;
  private path?: string;
  private bucket?: number;
  private timer?: ReturnType<typeof setTimeout>;
  private request?: Subscription;

  constructor(private readonly fetchImage: (path: string, time: number) => Observable<Blob | null>) {}

  show(path: string, time: number, duration: number): void {
    const bucket = Math.floor(Math.min(time, Math.max(0, duration - .01)) / 10) * 10;
    if (path === this.path && bucket === this.bucket) return;
    this.clear();
    this.path = path;
    this.bucket = bucket;
    this.timer = setTimeout(() => this.load(path, bucket, true), 140);
  }

  clear(): void {
    clearTimeout(this.timer);
    this.request?.unsubscribe();
    this.request = undefined;
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = undefined;
    this.path = undefined;
    this.bucket = undefined;
  }

  private load(path: string, bucket: number, retry: boolean): void {
    this.request = this.fetchImage(path, bucket).subscribe({
      next: image => {
        if (image?.size) this.url = URL.createObjectURL(image);
        else if (retry) this.timer = setTimeout(() => this.load(path, bucket, false), 350);
      },
      error: () => {}
    });
  }
}
