export interface DiscoveryTrack {
  id: string;
  title: string;
  artist: string;
  duration?: number | null;
}

function titleKey(title: string): string {
  return title.normalize('NFKC').toLocaleLowerCase().replace(/\s*[([](?:official (?:audio|video)|lyrics?|extended mix|radio edit|remaster(?:ed)?(?: \d{4})?)[)\]]/gi, '')
    .replace(/\s+/g, ' ').trim();
}

export function uniqueDiscoveryTracks(tracks: DiscoveryTrack[], excluded = new Set<string>()): DiscoveryTrack[] {
  const ids = new Set(excluded);
  const titles = new Set<string>();
  return tracks.filter(track => {
    const title = titleKey(track.title);
    if (!/^[\w-]{11}$/.test(track.id) || !title || ids.has(track.id) || titles.has(title)) return false;
    ids.add(track.id);
    titles.add(title);
    return true;
  });
}

export function selectYoutubeDiscoveries(batches: DiscoveryTrack[][], heard: string[], limit = 12, round = 0): DiscoveryTrack[] {
  const sources = new Map<string, number>();
  batches = batches.map((batch, source) => {
    const offset = batch.length ? (round * 4) % batch.length : 0;
    const rotated = [...batch.slice(offset), ...batch.slice(0, offset)];
    for (const track of rotated) if (!sources.has(track.id)) sources.set(track.id, source);
    return rotated;
  });
  const interleaved: DiscoveryTrack[] = [];
  const longest = Math.max(0, ...batches.map(batch => batch.length));
  for (let index = 0; index < longest; index++) {
    for (const batch of batches) if (batch[index]) interleaved.push(batch[index]);
  }
  const unique = uniqueDiscoveryTracks(interleaved, new Set(heard));
  const artistCounts = new Map<string, number>();
  const sourceCounts = new Map<number, number>();
  const sourceLimit = Math.max(3, Math.ceil(limit / Math.max(1, batches.length)));
  return unique.filter(track => {
    const source = sources.get(track.id)!;
    const sourceCount = sourceCounts.get(source) || 0;
    const artist = track.artist?.normalize('NFKC').toLocaleLowerCase().trim();
    const artistCount = artist ? artistCounts.get(artist) || 0 : 0;
    if (sourceCount >= sourceLimit || (artist && artistCount >= 2)) return false;
    sourceCounts.set(source, sourceCount + 1);
    if (artist) artistCounts.set(artist, artistCount + 1);
    return true;
  }).slice(0, limit);
}