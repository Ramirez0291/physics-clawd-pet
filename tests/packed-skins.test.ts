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

it('索引色的像素图集无损打包，颜色一格不差', async () => {
  const root = await mkdtemp(join(tmpdir(), 'packed-pixels-'));
  try {
    const size = 16, colors = [[16, 22, 74, 255], [255, 230, 211, 255], [108, 180, 232, 255], [0, 0, 0, 0]];
    const raw = Buffer.from(Array.from({ length: size * size }, (_, i) => colors[(i * 7 + Math.floor(i / size)) % 4]).flat());
    await writeFile(join(root, 'pixels.png'), await sharp(raw, { raw: { width: size, height: size, channels: 4 } }).png({ palette: true }).toBuffer());
    await writeFile(join(root, 'skin.json'), JSON.stringify({
      id: 'pet', render: 'sprite', parts: [{ image: { src: 'pixels.png', crop: [0, 0, size, size] } }],
    }));
    await writeFile(join(root, 'entry.js'), "console.log(import.meta.glob('./*.png', { eager: true, query: '?skin-texture&url', import: 'default' }));");
    await build({
      root, configFile: false, logLevel: 'silent', plugins: [packSkinTextures()],
      build: { assetsInlineLimit: 0, rollupOptions: { input: join(root, 'entry.js'), output: { assetFileNames: 'images/[name][extname]' } } },
    });
    const packed = await sharp(await readFile(join(root, 'dist/images/pet-pixels.webp'))).ensureAlpha().raw().toBuffer();
    for (let i = 0; i < raw.length; i += 4) {
      expect(packed[i + 3]).toBe(raw[i + 3]);
      if (raw[i + 3]) expect([...packed.subarray(i, i + 3)]).toEqual([...raw.subarray(i, i + 3)]);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
