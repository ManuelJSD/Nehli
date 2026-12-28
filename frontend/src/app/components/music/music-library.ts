import type { MusicAlbum, MusicTrack } from '../../services/music.service';

export interface MusicArtist {
  key: string;
  name: string;
  albums: MusicAlbum[];
  tracks: MusicTrack[];
  artworkAlbum?: MusicAlbum;
  albumCount: number;
  trackCount: number;
}

export function normalizeMusicText(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

export function groupMusicArtists(
  albums: MusicAlbum[],
  collator = new Intl.Collator('es', { numeric: true, sensitivity: 'base' })
): MusicArtist[] {
  const groups = new Map<string, MusicArtist>();
  for (const album of albums) {
    const name = album.artist?.trim() || 'Artista desconocido';
    const key = normalizeMusicText(name) || 'artista desconocido';
    let artist = groups.get(key);
    if (!artist) {
      artist = { key, name, albums: [], tracks: [], albumCount: 0, trackCount: 0 };
      groups.set(key, artist);
    }
    artist.albums.push(album);
    if (!artist.artworkAlbum?.hasArtwork && album.hasArtwork) artist.artworkAlbum = album;
  }
  return [...groups.values()].map(artist => {
    const artistAlbums = [...artist.albums].sort((a, b) => collator.compare(a.title, b.title));
    const tracks = artistAlbums.flatMap(album => album.tracks);
    return {
      ...artist,
      albums: artistAlbums,
      tracks,
      artworkAlbum: artist.artworkAlbum ?? artistAlbums[0],
      albumCount: artistAlbums.length,
      trackCount: tracks.length
    };
  }).sort((a, b) => collator.compare(a.name, b.name));
}
