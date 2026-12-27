// YouTube rechaza sus embeds cuando la página se sirve desde una IP literal (error 150).
// En esos orígenes la pista se reproduce con el audio que sirve el backend.
export function youtubeNeedsAudioFallback(hostname: string): boolean {
  const host = hostname.trim().replace(/^\[|\]$/g, '');
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return true;
  return host.includes(':') && /^[0-9a-f:.]+$/i.test(host);
}
