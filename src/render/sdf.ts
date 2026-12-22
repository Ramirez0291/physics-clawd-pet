// 局部坐标 [-1, 1]，负值在内部。几何只算一次，变身时插值两个场，
// 不需要为透明桌面窗口或每只迷你宠物单独分配 WebGL 上下文。
import type { SdfShape } from '../skin/types';

const saturate = (v: number) => Math.max(0, Math.min(1, v));
const length = (x: number, y: number) => Math.sqrt(x * x + y * y);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = saturate((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

function union(a: number, b: number, radius: number) {
  const overlap = Math.max(radius - Math.abs(a - b), 0);
  return Math.min(a, b) - overlap * overlap / (4 * radius);
}

// 折叠到八分之一区域。星尖圆润饱满、腰身舒展，给小脸留出温柔的软糖空间。
export function starDistance(x: number, y: number) {
  const u = Math.max(Math.abs(x), Math.abs(y));
  const v = Math.min(Math.abs(x), Math.abs(y));
  const c = 1.22;
  const tip = 0.84;
  const tipR = 0.135;
  // 靠近中轴的内侧距离做圆滑过渡，避免变形中途长出尖角。
  const soft = Math.max(0, 0.90 - u) * 0.65;
  const folded = soft > v ? v + (soft - v) ** 2 / (2 * soft) : v;
  if ((u - tip) * c > folded * (c - tip)) return length(u - tip, folded) - tipR;
  return length(c - tip, c) - tipR - length(c - u, c - folded);
}

// Antigravity 的圆顶比两只脚宽。左右变径胶囊在中线附近平滑相交。
export function archDistance(x: number, y: number) {
  function leg(u: number) {
    const v = y + 0.27;
    const axis = length(0.64, 0.73);
    const along = (u * 0.64 + v * 0.73) / axis;
    const across = Math.abs(u * 0.73 - v * 0.64) / axis;
    const t = saturate((along - across * 0.15 / Math.sqrt(axis ** 2 - 0.15 ** 2)) / axis);
    const distance = length(u - t * 0.64, v - t * 0.73);
    const inset = Math.max(0, 0.23 - distance);
    return distance + inset * inset / 0.46 - (0.44 - 0.15 * t);
  }
  return union(leg(x), leg(-x), 0.36);
}

// 六瓣柔圆小云，整体偏转 15°。相邻花瓣做平滑并集，消除尖锐夹角，呈现蓬松贴纸轮廓。
const lobes = Array.from({ length: 6 }, (_, i) => {
  const angle = Math.PI / 12 + i * Math.PI / 3;
  return { x: 0.485 * Math.cos(angle), y: 0.485 * Math.sin(angle) };
});

export const CLOUD_INK = '#161820';
export const STAR_INK = '#1b2142';

// 返回到贴纸实心外轮廓的有向距离（内部为负）。
export function cloudDistance(x: number, y: number) {
  let d = length(x, y) - 0.66;
  for (const c of lobes) {
    d = union(d, length(x - c.x, y - c.y) - 0.435, 0.088);
  }
  return d;
}

// 干净通透的 Gemini 极光果冻渐变：草莓桃粉、日落暖杏金、晴空水蓝与淡薰衣草紫，告别发灰发暗。
function geminiAurora(x: number, y: number): [number, number, number] {
  const wPink = smoothstep(-0.30, 0.82, -0.84 * y + 0.16 * x + 0.16);
  const wGold = smoothstep(-0.20, 0.80, -0.92 * x - 0.24 * y + 0.14);
  const wAqua = smoothstep(-0.22, 0.88, 0.85 * y - 0.22 * x + 0.08);
  const wBlue = smoothstep(-0.32, 0.82, 0.86 * x + 0.18 * y + 0.16);
  const sum = wPink + wGold + wAqua + wBlue + 0.28;
  let r = (255 * wPink + 255 * wGold + 104 * wAqua + 148 * wBlue + 248 * 0.28) / sum;
  let g = (146 * wPink + 204 * wGold + 216 * wAqua + 162 * wBlue + 226 * 0.28) / sum;
  let b = (192 * wPink + 128 * wGold + 252 * wAqua + 255 * wBlue + 252 * 0.28) / sum;
  // 中心柔和珠光提亮，像半透明糖果内部透光
  const centerGlow = Math.exp(-(x * x + y * y) * 2.1) * 0.18;
  r = lerp(r, 255, centerGlow);
  g = lerp(g, 250, centerGlow);
  b = lerp(b, 255, centerGlow);
  return [r, g, b];
}

// 两遍可分离盒式模糊，把 SDF 高度场柔化成 C2 连续的枕面，彻底消除星臂中轴的折纸棱线。
function blurHeight(src: Float32Array, tmp: Float32Array, dst: Float32Array, size: number, radius: number) {
  const inv = 1 / (2 * radius + 1);
  for (let j = 0; j < size; j++) {
    const row = j * size;
    let sum = src[row] * (radius + 1);
    for (let k = 1; k <= radius; k++) sum += src[row + Math.min(size - 1, k)];
    for (let i = 0; i < size; i++) {
      tmp[row + i] = sum * inv;
      const outIdx = Math.max(0, i - radius);
      const inIdx = Math.min(size - 1, i + radius + 1);
      sum += src[row + inIdx] - src[row + outIdx];
    }
  }
  for (let i = 0; i < size; i++) {
    let sum = tmp[i] * (radius + 1);
    for (let k = 1; k <= radius; k++) sum += tmp[Math.min(size - 1, k) * size + i];
    for (let j = 0; j < size; j++) {
      dst[j * size + i] = sum * inv;
      const outIdx = Math.max(0, j - radius);
      const inIdx = Math.min(size - 1, j + radius + 1);
      sum += tmp[inIdx * size + i] - tmp[outIdx * size + i];
    }
  }
}

// Muse 风格软糯果冻立体着色：原地写入 rgba，避免每帧数万次短命数组分配。
function writeGummyPixel(
  rgba: Uint8ClampedArray,
  idx: number,
  r: number,
  g: number,
  b: number,
  alpha: number,
  d: number,
  hx: number,
  hy: number,
  heightScale: number,
) {
  const gx = -hx * heightScale;
  const gy = -hy * heightScale;
  const invNorm = 1 / Math.sqrt(gx * gx + gy * gy + 1);
  const nx = gx * invNorm;
  const ny = gy * invNorm;
  const nz = invNorm;

  // 柔和左上顶光 + 丝缎广角高光（三次自乘替代 Math.pow）
  const diff = saturate(nx * -0.34 + ny * -0.50 + nz * 0.80);
  const sp = saturate(nx * -0.18 + ny * -0.27 + nz * 0.945);
  const sp2 = sp * sp;
  const sp4 = sp2 * sp2;
  const spec = sp4 * sp4 * 0.22;

  // 边缘微暗部只做通透冷紫浸润，绝不发灰发脏
  const edge = 1 - saturate(-d / 0.34);
  const ao = edge * edge * (1 - diff);
  const shade = 0.91 + 0.12 * diff;
  let outR = r * shade * (1 - ao * 0.10);
  let outG = g * shade * (1 - ao * 0.12);
  let outB = b * (0.95 + 0.08 * diff) * (1 - ao * 0.02);

  // 极克制的半透明内缘高光，在浅色与深色壁纸上都像发光软糖
  const rd = d * 18;
  const rim = Math.exp(-rd * rd) * (0.14 + 0.18 * saturate(-nx * 0.45 - ny * 0.65 + 0.25));
  const lift = saturate(spec + rim);
  rgba[idx] = lerp(outR, 255, lift);
  rgba[idx + 1] = lerp(outG, 253, lift);
  rgba[idx + 2] = lerp(outB, 255, lift * 0.96);
  rgba[idx + 3] = 255 * alpha;
}

export function createField(shape: SdfShape, size: number) {
  const rgba = new Uint8ClampedArray(size * size * 4);
  const scale = size / 2;

  if (shape === 'cloud') {
    const border = 0.072;
    const px = 1 / scale;
    for (let j = 0; j < size; j++) {
      const y = (j + 0.5) / scale - 1;
      for (let i = 0; i < size; i++) {
        const x = (i + 0.5) / scale - 1;
        const d = cloudDistance(x, y);
        const idx = (j * size + i) * 4;
        const alpha = saturate(0.5 - d * scale);
        if (alpha <= 0) continue;

        // 干净高级的哑光白贴纸底色 + 极淡上下明度过渡 + 描边内侧微妙压痕感
        const paperMix = saturate((y + 0.85) / 1.7);
        let pr = lerp(255, 244, paperMix);
        let pg = lerp(255, 246, paperMix);
        let pb = lerp(255, 250, paperMix);
        const innerDist = -(d + border);
        if (innerDist > 0 && innerDist < 0.09) {
          const t = innerDist * 26;
          const insetAO = Math.exp(-t * t) * 0.05;
          pr *= 1 - insetAO;
          pg *= 1 - insetAO;
          pb *= 1 - insetAO * 0.85;
        }

        // 利落的冷深灰贴纸描边（在纯白与纯黑壁纸上都层次清晰，没有多余重影外边）
        const inRing = smoothstep(-border - px, -border + px, d);
        rgba[idx] = lerp(pr, 66, inRing);
        rgba[idx + 1] = lerp(pg, 71, inRing);
        rgba[idx + 2] = lerp(pb, 84, inRing);
        rgba[idx + 3] = 255 * alpha;
      }
    }
    return () => rgba;
  }

  const n = size * size;
  const star = new Float32Array(n);
  const arch = new Float32Array(n);
  const baseR = new Float32Array(n);
  const baseG = new Float32Array(n);
  const baseB = new Float32Array(n);
  const field = new Float32Array(n);
  const hRaw = new Float32Array(n);
  const hTmp = new Float32Array(n);
  const hSmooth = new Float32Array(n);

  for (let j = 0; j < size; j++) {
    const y = (j + 0.5) / scale - 1;
    for (let i = 0; i < size; i++) {
      const x = (i + 0.5) / scale - 1;
      const k = j * size + i;
      star[k] = starDistance(x, y);
      arch[k] = archDistance(x, y);
      const [r, g, b] = geminiAurora(x, y);
      baseR[k] = r;
      baseG[k] = g;
      baseB[k] = b;
    }
  }

  const blurR = Math.max(3, Math.round(size * 0.044));
  const heightScale = scale * 0.27;

  return (morph: number) => {
    const m = saturate(morph);
    // 变形中段轻微鼓起，过渡像软糖弹变而不是干瘪的洋葱形。
    const puff = 0.048 * Math.sin(Math.PI * m);
    for (let k = 0; k < n; k++) {
      const d = star[k] + m * (arch[k] - star[k]) - puff;
      field[k] = d;
      const depth = saturate(-d / 0.36);
      const inv = 1 - depth;
      hRaw[k] = Math.sqrt(Math.max(0, 1 - inv * inv));
    }
    // 两次轻量盒式模糊 ≈ 高斯平滑，彻底抹平星臂棱线
    blurHeight(hRaw, hTmp, hSmooth, size, blurR);
    blurHeight(hSmooth, hTmp, hRaw, size, blurR);

    for (let j = 0; j < size; j++) {
      const j0 = j > 0 ? j - 1 : 0;
      const j1 = j + 1 < size ? j + 1 : size - 1;
      const row = j * size;
      const row0 = j0 * size;
      const row1 = j1 * size;
      for (let i = 0; i < size; i++) {
        const k = row + i;
        const d = field[k];
        const alpha = saturate(0.5 - d * scale);
        const idx = k * 4;
        if (alpha <= 0) {
          rgba[idx] = 0;
          rgba[idx + 1] = 0;
          rgba[idx + 2] = 0;
          rgba[idx + 3] = 0;
          continue;
        }
        const i0 = i > 0 ? i - 1 : 0;
        const i1 = i + 1 < size ? i + 1 : size - 1;
        writeGummyPixel(
          rgba, idx, baseR[k], baseG[k], baseB[k], alpha, d,
          hRaw[row + i1] - hRaw[row + i0],
          hRaw[row1 + i] - hRaw[row0 + i],
          heightScale,
        );
      }
    }
    return rgba;
  };
}
