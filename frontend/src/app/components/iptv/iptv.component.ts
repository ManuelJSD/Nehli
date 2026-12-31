import { CommonModule } from '@angular/common';
import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import videojs from 'video.js';
import { Subscription } from 'rxjs';
import { IptvChannel, IptvService, IptvSource } from '../../services/iptv.service';

interface ChannelEntry extends IptvChannel { sourceId: string; sourceName: string; }

@Component({ selector: 'app-iptv', standalone: true, imports: [CommonModule, FormsModule],
  changeDetection: ChangeDetectionStrategy.Eager, templateUrl: './iptv.component.html', styleUrl: './iptv.component.css' })
export class IptvComponent implements OnInit, AfterViewInit, OnDestroy {
  @ViewChild('video') private videoElement!: ElementRef<HTMLVideoElement>;
  private player?: ReturnType<typeof videojs>;
  private readonly requests = new Subscription();
  sources: IptvSource[] = [];
  selected?: ChannelEntry;
  search = '';
  selectedGroup = '';
  sourceName = '';
  sourceUrl = '';
  loading = false;
  busy = false;
  error = '';
  message = '';
  playbackError = '';
  logoErrors = new Set<string>();

  constructor(private readonly iptv: IptvService) {}
  get entries(): ChannelEntry[] { return this.sources.flatMap(source => source.channels.map(channel => ({ ...channel, sourceId: source.id, sourceName: source.name }))); }
  get groups(): string[] { return [...new Set(this.entries.map(channel => channel.group).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es')); }
  get visibleChannels(): ChannelEntry[] {
    const query = this.search.trim().toLocaleLowerCase('es');
    return this.entries.filter(channel => (!this.selectedGroup || channel.group === this.selectedGroup) &&
      (!query || `${channel.name} ${channel.group} ${channel.sourceName}`.toLocaleLowerCase('es').includes(query)));
  }
  ngOnInit(): void { this.load(); }
  ngAfterViewInit(): void {
    this.player = videojs(this.videoElement.nativeElement, { controls: true, preload: 'none', fluid: true, responsive: true, poster: 'assets/images/logo.webp', language: 'es' });
    this.player.on('error', () => {
      if (this.player?.error()) this.playbackError = 'No se pudo reproducir este canal. Puede que el formato o el acceso CORS no sean compatibles con el navegador.';
    });
    this.player.on('playing', () => this.playbackError = '');
  }
  ngOnDestroy(): void { this.requests.unsubscribe(); this.player?.dispose(); }
  load(): void {
    this.loading = true; this.error = '';
    this.requests.add(this.iptv.sources().subscribe({
      next: result => { this.sources = result.sources; this.loading = false; },
      error: response => { this.error = response.error?.message || 'No se pudieron cargar las listas IPTV.'; this.loading = false; }
    }));
  }
  play(channel: ChannelEntry): void {
    if (!this.player) return;
    this.selected = channel; this.playbackError = '';
    const type = this.mimeType(channel.url);
    this.player.src({ src: channel.url, ...(type && { type }) });
    this.player.load();
    void this.player.play()?.catch(() => {
      this.playbackError = 'Pulsa reproducir para iniciar el canal. Si sigue fallando, el enlace puede requerir otro formato o permisos CORS.';
    });
  }
  async importFile(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement; const file = input.files?.[0];
    if (!file || this.busy) return;
    const name = file.name.replace(/\.(m3u8?|txt)$/i, '').trim() || 'Lista IPTV';
    this.busy = true; this.error = ''; this.message = '';
    try {
      const content = await file.text();
      this.requests.add(this.iptv.addFile(name, content).subscribe({
        next: source => { this.sources = [...this.sources, source].sort((a, b) => a.name.localeCompare(b.name, 'es')); this.message = `Se importaron ${source.channels.length} canales de «${source.name}».`; this.busy = false; input.value = ''; },
        error: response => { this.error = response.error?.message || 'No se pudo importar el archivo M3U.'; this.busy = false; input.value = ''; }
      }));
    } catch { this.error = 'No se pudo leer el archivo seleccionado.'; this.busy = false; input.value = ''; }
  }
  addUrl(): void {
    const name = this.sourceName.trim(); const url = this.sourceUrl.trim();
    if (this.busy || !name || !url) return;
    this.busy = true; this.error = ''; this.message = '';
    this.requests.add(this.iptv.addUrl(name, url).subscribe({
      next: source => { this.sources = [...this.sources, source].sort((a, b) => a.name.localeCompare(b.name, 'es')); this.sourceName = this.sourceUrl = ''; this.message = `Se importaron ${source.channels.length} canales de «${source.name}».`; this.busy = false; },
      error: response => { this.error = response.error?.message || 'No se pudo cargar la lista M3U.'; this.busy = false; }
    }));
  }
  refresh(source: IptvSource): void {
    if (this.busy) return;
    this.busy = true; this.error = ''; this.message = '';
    this.requests.add(this.iptv.refresh(source.id).subscribe({
      next: updated => { this.replaceSource(updated); this.message = `Lista «${updated.name}» actualizada.`; this.busy = false; },
      error: response => { this.error = response.error?.message || `No se pudo actualizar «${source.name}».`; this.busy = false; }
    }));
  }
  remove(source: IptvSource): void {
    if (this.busy) return;
    this.busy = true; this.error = ''; this.message = '';
    this.requests.add(this.iptv.remove(source.id).subscribe({
      next: () => { this.sources = this.sources.filter(item => item.id !== source.id); if (this.selected?.sourceId === source.id) { this.player?.pause(); this.selected = undefined; } this.message = `Lista «${source.name}» eliminada.`; this.busy = false; },
      error: response => { this.error = response.error?.message || `No se pudo eliminar «${source.name}».`; this.busy = false; }
    }));
  }
  markLogoError(channel: ChannelEntry): void { this.logoErrors.add(channel.id); }
  trackByChannel(_index: number, channel: ChannelEntry): string { return channel.id; }
  private replaceSource(updated: IptvSource): void {
    this.sources = this.sources.map(source => source.id === updated.id ? updated : source);
    const selected = this.selected?.sourceId === updated.id ? updated.channels.find(channel => channel.id === this.selected?.id) : undefined;
    if (this.selected?.sourceId === updated.id) this.selected = selected ? { ...selected, sourceId: updated.id, sourceName: updated.name } : undefined;
  }
  private mimeType(value: string): string | undefined {
    const path = value.split(/[?#]/, 1)[0].toLowerCase();
    if (path.endsWith('.m3u8')) return 'application/x-mpegURL';
    if (path.endsWith('.mp4') || path.endsWith('.m4v')) return 'video/mp4';
    if (path.endsWith('.webm')) return 'video/webm';
    return undefined;
  }
}
