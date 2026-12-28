import { selectYoutubeDiscoveries, uniqueDiscoveryTracks } from './music-discovery';

describe('music discovery', () => {
  const track = (id: string, title: string, artist = '') => ({ id: id.padEnd(11, 'x'), title, artist });

  it('removes duplicate titles, versions and heard videos', () => {
    const tracks = [track('a', 'Eternity'), track('b', 'Eternity (Extended Mix)'),
      track('c', 'Another'), track('d', 'Fresh')];
    expect(uniqueDiscoveryTracks(tracks, new Set([tracks[2].id])).map(item => item.title))
      .toEqual(['Eternity', 'Fresh']);
  });

  it('interleaves sources and limits repeats from the same artist', () => {
    const first = [track('a', 'One', 'Artist A'), track('b', 'Two', 'Artist A'), track('c', 'Three', 'Artist A')];
    const second = [track('d', 'Four', 'Artist B'), track('e', 'Five', 'Artist B')];
    expect(selectYoutubeDiscoveries([first, second], []).map(item => item.title))
      .toEqual(['One', 'Four', 'Two', 'Five']);
  });

  it('changes the selection on refresh', () => {
    const tracks = Array.from({ length: 10 }, (_, index) => track(String(index), 'Song ' + index));
    expect(selectYoutubeDiscoveries([tracks], [], 2, 1)[0].title).toBe('Song 4');
  });
});