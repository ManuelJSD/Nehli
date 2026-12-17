import { localRadioGroups, radioSong, radioTitle, youtubeRadio } from './music-radio';
import type { MusicTrack } from '../../services/music.service';

function track(id: string, folders: string[], artist = 'Artista desconocido'): MusicTrack {
  return { id, title: id, folders, artist, duration: 180, mime: 'audio/mpeg', disc: 1, number: null };
}

describe('music radio', () => {
  it('prefers the source folder and keeps unrelated siblings out of an anime radio', () => {
    const seed = track('Inicio', ['Colección', 'Anime', 'Dungeon Meshi']);
    const same = track('Segundo', ['Colección', 'Anime', 'Dungeon Meshi']);
    const anime = track('Otro anime', ['Colección', 'Anime', 'Bleach']);
    const unrelated = track('Jazz', ['Colección', 'Jazz']);
    expect(localRadioGroups(seed, [seed, unrelated], [seed, anime, same, unrelated])).toEqual([[same], [anime]]);
  });

  it('requires an anime clue in search results even when the artist matches', () => {
    const discovery = youtubeRadio(track('Inicio', ['Anime', 'Dungeon Meshi'], 'Bump of Chicken'))!;
    expect(discovery.query).toContain('dungeon meshi anime opening ending');
    expect(discovery.matches({ title: 'Dungeon Meshi – Sleep Walking Orchestra', artist: 'Bump of Chicken' })).toBeTrue();
    expect(discovery.matches({ title: 'オープニング', artist: 'Otro artista' })).toBeTrue();
    expect(discovery.matches({ title: 'Canción sin relación', artist: 'Bump of Chicken' })).toBeFalse();
    expect(radioSong({ title: 'Anime opening compilation', duration: 180 })).toBeFalse();
    expect(radioTitle('Tema (Official Music Video)')).toBe('tema');
  });

  it('requires an identified artist for a general search and checks the result artist', () => {
    expect(youtubeRadio(track('Pista', ['Pop']))).toBeUndefined();
    const discovery = youtubeRadio(track('Pista', ['Pop'], 'Artista A'))!;
    expect(discovery.matches({ title: 'Otra pista', artist: 'Artista A - Topic' })).toBeTrue();
    expect(discovery.matches({ title: 'Artista A', artist: 'Artista B' })).toBeFalse();
  });
});
