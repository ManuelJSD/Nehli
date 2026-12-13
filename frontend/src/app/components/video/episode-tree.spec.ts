import { buildEpisodeTree, flattenEpisodes, revealEpisode } from './episode-tree';

describe('episode tree', () => {
  function episode(name: string) {
    return { name, relPath: name };
  }

  it('uses the existing season folder and sorts its episodes numerically', () => {
    const tree = buildEpisodeTree({
      folders: {
        'Temporada 2': {
          folders: { Extras: { videos: [episode('Serie - 2x01.mp4')] } },
          videos: [episode('Serie - 2x10.mp4'), episode('Serie - 2x02.mp4')]
        }
      },
      videos: [episode('Serie - 3x01.mp4'), episode('Serie - 1x01.mp4')]
    });

    expect(tree.map(node => node.label)).toEqual(['Temporada 2', 'Temporada 1', 'Temporada 3']);
    expect(tree[0].children?.map(node => node.key)).toEqual([
      'folder:Temporada%202/Extras/', 'video:Serie - 2x02.mp4', 'video:Serie - 2x10.mp4'
    ]);
    const [selected] = flattenEpisodes(tree);
    const open = new Set<string>();
    expect(revealEpisode(tree, selected, open)).toBeTrue();
    expect([...open]).toEqual(['folder:Temporada%202/Extras/', 'folder:Temporada%202/']);
  });
});
