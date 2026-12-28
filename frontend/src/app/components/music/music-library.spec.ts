import { groupMusicArtists, normalizeMusicText } from './music-library';
import type { MusicAlbum } from '../../services/music.service';

function album(artist: string, title: string, hasArtwork: boolean, trackIds: string[]): MusicAlbum {
  return {
    id: title, artist, title, hasArtwork,
    tracks: trackIds.map((id, index) => ({
      id, title: 'Track ' + id, artist, disc: 1, number: index + 1, duration: 180, mime: 'audio/mpeg'
    }))
  };
}

describe('music library helpers', () => {
  it('normalizes accents and case for grouping', () => {
    expect(normalizeMusicText('  Música  ')).toBe('musica');
  });

  it('groups case and accent variants into a single artist', () => {
    const artists = groupMusicArtists([
      album('Música A', 'Zeta', true, ['t1']),
      album('música a', 'Alfa', false, ['t2', 't3'])
    ]);
    expect(artists.length).toBe(1);
    expect(artists[0].name).toBe('Música A');
    expect(artists[0].albumCount).toBe(2);
    expect(artists[0].trackCount).toBe(3);
    expect(artists[0].albums.map(item => item.title)).toEqual(['Alfa', 'Zeta']);
    expect(artists[0].tracks.map(track => track.id)).toEqual(['t2', 't3', 't1']);
  });

  it('prefers an album with artwork as the artist image and sorts artists', () => {
    const artists = groupMusicArtists([
      album('Zoe', 'Sin portada', false, ['t1']),
      album('Zoe', 'Con portada', true, ['t2']),
      album('Ana', 'Uno', false, ['t3'])
    ]);
    expect(artists.map(item => item.name)).toEqual(['Ana', 'Zoe']);
    expect(artists[1].artworkAlbum?.title).toBe('Con portada');
    expect(artists[0].artworkAlbum?.title).toBe('Uno');
  });
});
