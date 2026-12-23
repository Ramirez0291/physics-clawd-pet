import { readFile } from 'node:fs/promises';
import { basename, dirname, join, parse } from 'node:path';
import sharp from 'sharp';
import type { Plugin } from 'vite';
import type { ImageRegion, PartImage, SkinDef } from '../../src/skin/types.ts';

// Keep the original coordinate system, including registration points and fill samples.
function textureRegions(skin: SkinDef, file: string) {
  const regions: ImageRegion[] = [];
  function addPart(part?: PartImage) {
    if (part?.src !== file) return;
    regions.push(part, ...(part.cutoutImages ?? []));
    for (const fill of part.fills ?? []) {
      if (fill.sample) regions.push({ crop: fill.sample });
    }
  }
  for (const part of skin.parts) {
    addPart(part.image);
    addPart(part.closedImage);
  }
  for (const motion of Object.values(skin.motions ?? {})) {
    for (const frame of motion.frames) {
      if ((frame.src ?? motion.src) === file) regions.push(frame);
    }
  }
  return regions;
}

export function packSkinTextures(): Plugin {
  return {
    name: 'pack-skin-textures',
    apply: 'build',
    enforce: 'pre',
    async load(id) {
      const [file, query] = id.split('?');
      if (!new URLSearchParams(query).has('skin-texture')) return;
      const manifest = join(dirname(file), 'skin.json');
      this.addWatchFile(manifest);
      this.addWatchFile(file);
      const skin: SkinDef = JSON.parse(await readFile(manifest, 'utf8'));
      const name = basename(file);
      const regions = textureRegions(skin, name);
      // The registry resolves the default atlas even if every frame overrides it.
      if (!regions.length && !Object.values(skin.motions ?? {}).some(motion => motion.src === name)) {
        return 'export default undefined';
      }

      const image = sharp(await readFile(file));
      const { isPalette } = await image.metadata();
      const { data, info } = await image.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      const { width, height, channels } = info;
      const atlas = regions.length ? Buffer.alloc(data.length) : data;
      for (const { crop: [x, y, w, h] } of regions) {
        // Include a border for interpolation when the canvas samples a crop edge.
        const left = Math.max(0, Math.floor(x) - 1);
        const right = Math.min(width, Math.ceil(x + w) + 1);
        if (right <= left) continue;
        for (let row = Math.max(0, Math.floor(y) - 1); row < Math.min(height, Math.ceil(y + h) + 1); row++) {
          const start = (row * width + left) * channels;
          data.copy(atlas, start, start, (row * width + right) * channels);
        }
      }
      // Color-key masks in the renderer compare individual RGB values. Indexed PNGs are pixel art
      // drawn at one texel per pixel, so lossy compression would smear them.
      const lossless = isPalette || regions.some(region => region.matte) || skin.render !== 'sprite';
      const source = await sharp(atlas, { raw: { width, height, channels } })
        .webp({ lossless, quality: 78, alphaQuality: 75, smartSubsample: true, effort: 5 }).toBuffer();
      const ref = this.emitFile({ type: 'asset', name: `${skin.id}-${parse(file).name}.webp`, source });
      return `export default import.meta.ROLLUP_FILE_URL_${ref}`;
    },
  };
}
