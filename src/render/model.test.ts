import { describe, expect, it } from 'vitest';
import { BUST_BONES } from './bust';
import { CLOTHES, PARTS } from './model';
import boy from './models/boy.vrm?url&inline';
import girl from './models/girl.vrm?url&inline';

// ファイルの先頭にある、形と材質の一覧
async function readNames(url: string): Promise<{ nodes: string[]; materials: string[] }> {
  const file = await (await fetch(url)).arrayBuffer();
  const json = new TextDecoder().decode(new Uint8Array(file, 20, new DataView(file).getUint32(12, true)));
  const { nodes, materials } = JSON.parse(json) as Record<'nodes' | 'materials', { name: string }[]>;
  return { nodes: nodes.map(({ name }) => name), materials: materials.map(({ name }) => name) };
}

describe.each([['男の子', boy], ['女の子', girl]])('%sのモデル', (_, url) => {
  it('服装と髪型ごとの形と、色を塗る材質がある', async () => {
    const { nodes, materials } = await readNames(url);
    expect(nodes).toEqual(expect.arrayContaining([...Object.values(CLOTHES), 'HairShort', 'HairPony']));
    expect(materials).toEqual(expect.arrayContaining([...PARTS]));
  });
});

it('女の子のモデルに、腕に押されてへこむ胸の骨がある', async () => {
  expect((await readNames(girl)).nodes).toEqual(expect.arrayContaining(Object.values(BUST_BONES)));
});
