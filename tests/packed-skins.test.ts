import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { build } from 'vite';
import { expect, it } from 'vitest';
import { packSkinTextures } from '../scripts/skins/pack-textures';

it('发布包只带用到的图，保留蒙版、补色采样和跨图集的动作帧', async () => {
  const root = await mkdtemp(join(tmpdir(), 'packed-skin-'));
  try {
    const png = await sharp({ create: { width: 32, height: 32, channels: 4, background: '#82542d' } }).png().toBuffer();
    for (const file of ['body.png', 'eyes.png', 'walk.png', 'turn.png', 'guide.png']) {
      await writeFile(join(root, file), png);
    }
    await writeFile(join(root, 'skin.json'), JSON.stringify({
      id: 'pet', render: 'sprite',
      parts: [{
        image: { src: 'body.png', crop: [2, 2, 3, 3], cutoutImages: [{ crop: [12, 12, 2, 2], matte: 'paper' }],
          fills: [{ sample: [24, 24, 2, 2] }] },
        closedImage: { src: 'eyes.png', crop: [4, 4, 2, 2] },
      }],
      motions: { walk: { src: 'walk.png', frames: [{ crop: [6, 6, 3, 3] }, { src: 'turn.png', crop: [8, 8, 3, 3] }] } },
    }));
    await writeFile(join(root, 'entry.js'), "console.log(import.meta.glob('./*.png', { eager: true, query: '?skin-texture&url', import: 'default' }));");
    await build({
      root, configFile: false, logLevel: 'silent', plugins: [packSkinTextures()],
      build: { rollupOptions: { input: join(root, 'entry.js'), output: { assetFileNames: 'images/[name][extname]' } } },
    });
    const dir = join(root, 'dist/images');
    expect((await readdir(dir)).sort()).toEqual(['pet-body.webp', 'pet-eyes.webp', 'pet-turn.webp', 'pet-walk.webp']);
    const { data, info } = await sharp(await readFile(join(dir, 'pet-body.webp'))).raw().toBuffer({ resolveWithObject: true });
    expect([info.width, info.height]).toEqual([32, 32]);
    const pixel = (x: number, y: number) => [...data.subarray((y * 32 + x) * 4, (y * 32 + x + 1) * 4)];
    for (const n of [2, 12, 24]) expect(pixel(n, n)).toEqual([130, 84, 45, 255]);
    expect(pixel(18, 18)[3]).toBe(0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
