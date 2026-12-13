import { displayName, seasonNumber } from '../../interfaces/display-name';

interface EpisodeFile {
  name: string;
  relPath: string;
}

interface EpisodeFolder {
  folders?: Record<string, EpisodeFolder>;
  videos?: EpisodeFile[];
}

export interface TreeNode {
  key: string;
  label: string;
  children?: TreeNode[];
  data?: EpisodeFile;
}

export function flattenEpisodes(nodes: TreeNode[]): TreeNode[] {
  return nodes.flatMap(node => node.children ? flattenEpisodes(node.children) : [node]);
}

export function revealEpisode(nodes: TreeNode[], selected: TreeNode, openGroups: Set<string>): boolean {
  for (const node of nodes) {
    if (node === selected) return true;
    if (node.children && revealEpisode(node.children, selected, openGroups)) {
      openGroups.add(node.key);
      return true;
    }
  }
  return false;
}

export function buildEpisodeTree(data: EpisodeFolder | null | undefined, parentKey = '', parentSeason?: number): TreeNode[] {
  const compare = (a: string, b: string) => a.localeCompare(b, 'es', { numeric: true });
  const folders: TreeNode[] = Object.entries(data?.folders || {}).sort(([a], [b]) => compare(a, b)).map(([label, contents]) => {
    const key = parentKey + encodeURIComponent(label) + '/';
    const season = label.trim().match(/^(?:temporada|season|s)[ ._-]*(\d{1,2})$/i);
    return {
      key: 'folder:' + key,
      label,
      children: buildEpisodeTree(contents, key, season ? Number(season[1]) : parentSeason)
    };
  });
  const videos: TreeNode[] = (data?.videos || []).map(video => ({
    key: 'video:' + video.relPath,
    label: displayName(video.name),
    data: video
  }));
  const seasons = new Map<number, TreeNode>();
  for (const item of videos.sort((a, b) => compare(a.data!.name, b.data!.name))) {
    const number = seasonNumber(item.data!.name);
    if (number === undefined || number === parentSeason) {
      folders.push(item);
      continue;
    }
    if (!seasons.has(number)) seasons.set(number, {
      key: 'season:' + parentKey + number, label: 'Temporada ' + number, children: []
    });
    seasons.get(number)!.children!.push(item);
  }
  return [...folders, ...[...seasons].sort(([a], [b]) => a - b).map(([, season]) => season)];
}
