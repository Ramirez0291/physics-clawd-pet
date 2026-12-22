// npm run skin:knotty 或 npm run skin:gemini-star，末尾可传身体预览 PNG 路径。
import { writeFile } from 'node:fs/promises';

const id = process.argv[2];
if (!['gemini-star', 'knotty'].includes(id)) throw new Error('Unknown SDF skin');
const star = id === 'gemini-star';
const grid = star ? [15, 15] : [14, 14];
const skin = {
  id,
  name: star ? 'Gemini · 四角星' : 'Codex · 终端云',
  description: star
    ? '柔润果冻质感的四色小星星，摸摸会脸红并变成 Antigravity，还会掏香蕉、搓原子和摊开百万长卷。'
    : '白底深灰描边的贴纸小云，>_ 会干脆展开成高对比小脸，眨眨眼、斜眼想事情。',
  category: 'creature',
  ...(star ? { floatWalk: true } : { hopWalk: true }),
  grid,
  render: 'sdf',
  sdf: star ? 'star' : 'cloud',
  laptop: 'side',
  palette: { body: star ? '#739aff' : '#424754' },
  actions: ['laptop', ...(star ? ['banana', 'alchemy', 'scroll', 'mcp'] : ['ponder', 'read', 'write', 'guard']),
    'stocks', 'coin', 'think', 'sleep'],
  parts: [{ id: 'body', role: 'body', rect: [0, 0, ...grid], color: 'body' }],
};
await writeFile(new URL(`../../skins/${id}/skin.json`, import.meta.url), JSON.stringify(skin, null, 2) + '\n');
if (process.argv[3]) {
  const { createField } = await import('../../src/render/sdf.ts');
  const { default: sharp } = await import('sharp');
  const pixels = createField(skin.sdf, 384)(0);
  await sharp(pixels, { raw: { width: 384, height: 384, channels: 4 } })
    .resize(384, Math.round(384 * grid[1] / grid[0]), { fit: 'fill' }).png().toFile(process.argv[3]);
}
