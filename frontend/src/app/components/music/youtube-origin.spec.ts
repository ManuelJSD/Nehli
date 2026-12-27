import { youtubeNeedsAudioFallback } from './youtube-origin';

describe('youtubeNeedsAudioFallback', () => {
  it('detects IPv4 and IPv6 origins rejected by YouTube embeds', () => {
    expect(youtubeNeedsAudioFallback('192.168.1.12')).toBeTrue();
    expect(youtubeNeedsAudioFallback('127.0.0.1')).toBeTrue();
    expect(youtubeNeedsAudioFallback('[::1]')).toBeTrue();
  });

  it('keeps the embed for hostnames accepted by YouTube', () => {
    expect(youtubeNeedsAudioFallback('localhost')).toBeFalse();
    expect(youtubeNeedsAudioFallback('nehli.local')).toBeFalse();
    expect(youtubeNeedsAudioFallback('nehli.example.net')).toBeFalse();
  });
});
