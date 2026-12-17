import type { MusicTrack } from '../../services/music.service';

const anime = /\b(anime|anison|openings?|endings?|op\s*\d+|ed\s*\d+)\b|(?:オープニング|エンディング|アニメ)/;
const mixes = /\b(full album|greatest hits|non stop mix|continuous mix|hour mix|playlist|compilation|mashup)\b/;

function normalize(value: string): string {
  return value.normalize('NFKD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function artistKey(value: string): string {
  const name = normalize(value).replace(/ (?:topic|vevo)$/, '');
  return /^(?:unknown(?: artist)?|desconocido|artista desconocido|various(?: artists)?|varios artistas|youtube)?$/.test(name) ? '' : name;
}

export function radioTitle(value: string): string {
  return normalize(value.replace(/\s*(?:\(|\[)(?:official (?:music )?video|official audio|lyrics?|audio|4k)(?:\)|\])\s*$/i, ''));
}

export function localRadioGroups(seed: MusicTrack, album: MusicTrack[], library: MusicTrack[]): MusicTrack[][] {
  const folder = seed.folders ?? [];
  const animeIndex = folder.findIndex(name => anime.test(normalize(name)));
  const scope = folder.slice(0, Math.max(1, animeIndex + 1));
  const artist = artistKey(seed.artist);
  const albumIds = new Set(album.map(track => track.id));
  const groups: MusicTrack[][] = [[], []];
  for (const track of library) {
    if (track.id === seed.id) continue;
    if (folder.length) {
      if (!scope.every((name, index) => track.folders?.[index] === name)) continue;
      const sameFolder = folder.every((name, index) => track.folders?.[index] === name);
      groups[sameFolder ? 0 : 1].push(track);
    } else if (albumIds.has(track.id) || (artist && artistKey(track.artist) === artist)) {
      groups[albumIds.has(track.id) ? 0 : 1].push(track);
    }
  }
  return groups;
}

export function youtubeRadio(seed: MusicTrack) {
  const artist = artistKey(seed.artist);
  const folders = (seed.folders ?? []).map(normalize);
  const animeIndex = folders.findIndex(folder => anime.test(folder));
  if (animeIndex >= 0 || anime.test(normalize(seed.title))) {
    const series = folders.slice(animeIndex + 1).reverse().find(folder =>
      folder.length >= 5 && !anime.test(folder) && !/^(?:musica|soundtracks?|bandas sonoras|ost|temporada \d+|season \d+)$/.test(folder));
    return {
      query: [(series || (anime.test(artist) ? '' : artist)).slice(0, 70), 'anime opening ending'].filter(Boolean).join(' '),
      matches: ({ title }: { title: string; artist: string }) =>
        anime.test(normalize(title)) || Boolean(series && (' ' + normalize(title) + ' ').includes(' ' + series + ' '))
    };
  }
  if (!artist) return undefined;
  return { query: artist.slice(0, 100), matches: (track: { artist: string }) => artistKey(track.artist) === artist };
}

export function radioSong(track: { title: string; duration: number | null }): boolean {
  return (track.duration === null || track.duration <= 720) && !mixes.test(normalize(track.title));
}
