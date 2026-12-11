import { displayName } from '../../interfaces/display-name';
import { Video } from '../../interfaces/video.interface';
import { exactTraktMatch, traktKind, TraktTitle } from '../../services/trakt.service';

export function traktLibrary(catalog: Video, matches: ReadonlyMap<string, TraktTitle>) {
  return Object.entries(catalog).flatMap(([category, entries]) => {
    const type = traktKind(category);
    if (!type) return [];
    return Object.entries(entries).map(([title, entry]) => ({
      category, type, title, entry, match: matches.get(title),
      label: type === 'show' ? displayName(title).replace(/\s+(?:temporada|season|s)\s*\d{1,2}$/i, '') : displayName(title)
    }));
  });
}

export function findTraktLibraryTitle(library: ReturnType<typeof traktLibrary>, title: TraktTitle) {
  const candidates = library.filter(item => item.type === title.type);
  const pinned = candidates.filter(item => item.match?.type === title.type && item.match.id === title.id);
  const matches = pinned.length ? pinned : candidates.filter(item => !item.match && exactTraktMatch([title], item.label));
  return matches.length === 1 ? matches[0] : undefined;
}
