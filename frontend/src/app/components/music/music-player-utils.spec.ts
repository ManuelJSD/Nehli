import { formatPlayerTime, formatQueueDuration, formatSleepCountdown, youtubeDownloadFilename } from './music-player-utils';

describe('music player formatting helpers', () => {
  it('formats playback seconds with a zero-padded seconds column', () => {
    expect(formatPlayerTime(0)).toBe('0:00');
    expect(formatPlayerTime(65.9)).toBe('1:05');
    expect(formatPlayerTime(-3)).toBe('0:00');
    expect(formatPlayerTime(Number.NaN)).toBe('0:00');
  });

  it('formats queue durations compactly', () => {
    expect(formatQueueDuration(0)).toBe('');
    expect(formatQueueDuration(30)).toBe('< 1 min');
    expect(formatQueueDuration(600)).toBe('10 min');
    expect(formatQueueDuration(5400)).toBe('1 h 30 min');
  });

  it('formats sleep timer countdowns', () => {
    expect(formatSleepCountdown(0)).toBe('00:00');
    expect(formatSleepCountdown(65_000)).toBe('01:05');
    expect(formatSleepCountdown(3_661_000)).toBe('1:01:01');
    expect(formatSleepCountdown(Number.NaN)).toBe('00:00');
  });

  it('builds safe MP3 filenames for YouTube downloads', () => {
    expect(youtubeDownloadFilename('Tema: prueba / demo', 'dQw4w9WgXcQ'))
      .toBe('Tema prueba demo [dQw4w9WgXcQ].mp3');
    expect(youtubeDownloadFilename('...', 'dQw4w9WgXcQ')).toBe('YouTube-dQw4w9WgXcQ.mp3');
  });
});
