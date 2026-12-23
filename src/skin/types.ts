// 皮肤包格式。引擎只认识 body / eye / arm / leg 四种部件角色，
// 任何按这个格式画出来的角色都能直接用上全部物理和程序化动作。
// 皮肤可以选画风（像素 / 平滑），也可以挑自己会做哪些小动作。
// 像素画风的部件可以是一块纯色，也可以是一张像素图（拟人角色用），
// 再给手臂一个肩关节（pivot），程序化动作就会把"抬手"换算成绕肩旋转。

import { ACTIVITIES, type Activity, DEFAULT_ACTIVITIES } from '../engine/pet';

export type PartRole = 'body' | 'eye' | 'arm' | 'leg';
export const PART_ROLES: readonly PartRole[] = ['body', 'eye', 'arm', 'leg'];

/**
 * 表情：程序化动作按状态挑一个，眼睛、嘴巴的部件可以给每种表情画一张像素图（faces）。
 * smile 是平时的样子，就是部件本来的 pixels。没画的表情退回平时的样子。
 */
export type Expression = 'smile' | 'happy' | 'surprised' | 'wince' | 'cry' | 'smug' | 'focus' | 'eat' | 'yawn' | 'sleep';
export const EXPRESSIONS: readonly Expression[] = ['smile', 'happy', 'surprised', 'wince', 'cry', 'smug', 'focus', 'eat', 'yawn', 'sleep'];

export type Polygon = [number, number][];
export type SdfShape = 'cloud' | 'star';
export type SkinCategory = 'creature' | 'humanoid';
export const MOTIONS = [
  'walk', 'walkRight', 'cling', 'clingRight', 'blink', 'glanceLeft', 'glanceRight', 'wince', 'celebrate',
  'love', 'laptop', 'stockWin', 'coin', 'read', 'write', 'guard', 'guardSpent', 'think', 'held', 'air', 'roll', 'land', 'hero', 'splat',
  'stretch', 'perch', 'peek', 'peekRight', 'balance', 'stumble', 'hop', 'windowLeap', 'windowLeapRight', 'windowLand', 'windowDrop',
  'zap', 'shove', 'pout', 'highFive', 'gossip', 'carry',
] as const;
export type MotionName = (typeof MOTIONS)[number];

export interface SkinMotion {
  src: string;
  frames: MotionRegion[];
  fps?: number;
  /** 每个关键帧间隔内的采样数，包含起始关键帧。fps 仍表示原来的动作节拍。 */
  samplesPerFrame?: number;
  /** false 时播到末帧停住，适合起手→伸展→收手这类一次性动作。 */
  loop?: boolean;
  /** 站立高度的比例；坐下、抱膝、趴倒不被拉长到站立的高度。 */
  height: number;
  /** 与窗口接触的高度，0 顶部 / 1 脚底；坐姿用臀部作接触点，腿自然垂到标题栏下面。 */
  anchorY?: number;
  /** 原画面向右，向左移动时镜像。 */
  directional?: boolean;
  facing?: -1 | 1;
}

export interface MotionRegion extends ImageRegion {
  /** 跨图集的动作帧可单独指定图片。 */
  src?: string;
  /** 原图中的中心与接触线，以及每个采样像素占多少皮肤格。 */
  registration?: [x: number, y: number, unitsPerPixel: number];
}

/** 原画贴图部件：坐标全部使用源 PNG 像素，保留原画的细节和透明轮廓。 */
export interface ImageRegion {
  crop: [number, number, number, number];
  polygon?: Polygon;
  matte?: 'light' | 'paper' | 'paper-outline';
  /** 封闭轮廓内的纸色区域，例如环形呆毛中间。范围用原图坐标。 */
  paperHoles?: [number, number, number, number][];
  /** 每个输出像素对应的原图像素数。 */
  sampleStep?: number;
  /** 把生成图透明底里残留的半透明底色扣掉。 */
  alphaCutoff?: number;
}

export interface PartImage extends ImageRegion {
  /** 皮肤目录下的文件名；registry 加载时换成打包后的 URL。 */
  src: string;
  /** 裁出不规则的头发、袖子等；省略时使用整块 crop。 */
  /** 主躯干扣掉独立部件，避免举手、眨眼时留下第二份原图。 */
  cutouts?: Polygon[];
  cutoutImages?: ImageRegion[];
  /** 被眼睛等挡住的底色，独立部件移动时露出来。 */
  fills?: { polygon: Polygon; color: string; sample?: [number, number, number, number] }[];
}

export interface SkinPartDef {
  id: string;
  role: PartRole;
  /** [x, y, w, h]，单位是皮肤网格格子。有毛的部件这是连毛在内的外轮廓。 */
  rect: [number, number, number, number];
  /** palette 里的颜色名；有像素图时可以不写 */
  color?: string;
  /**
   * 仅像素画风：部件的像素图，一行一个字符串，字符按皮肤的 legend 换成颜色，'.' 是透明。
   * 每个字符是一个精灵像素（1/3 格），所以行数 = rect 高 × 3，每行长度 = rect 宽 × 3。
   */
  pixels?: string[];
  /** sprite 画风：直接把透明原画拆成可动部件，不压缩成低分辨率像素图。 */
  image?: PartImage;
  /** 闭眼时在同一位置绘制的 sprite 裁片，可用于独立眼睛或完整立绘。 */
  closedImage?: PartImage;
  /** 仅眼睛：闭眼（眯眼、眨眼）时换用的像素图，大小和 pixels 一样 */
  closed?: string[];
  /** 各种表情时换用的像素图（眼睛、嘴巴），大小和 pixels 一样；用了表情图就不再眨眼、眯眼 */
  faces?: Partial<Record<Expression, string[]>>;
  /**
   * 关节位置 [x, y]（格子坐标）。手臂有关节时，动作里"把手抬高/往外伸"会换算成绕关节旋转；
   * 配合 sway，别的部件（尾巴、耳朵、呆毛）会绕关节晃。
   */
  pivot?: [number, number];
  /** 绕 pivot 自己晃：幅度（度）、每秒晃几下（默认 0.5）、相位（0～1） */
  sway?: SwayDef;
  /** 不跟着躯干动（坐下、呼吸、压扁时留在原地），比如拖在地上的尾巴 */
  anchored?: boolean;
  /** 眼睛跟随光标的位移倍率，默认 1；大眼球可减小，避免瞳孔跑出眼白 */
  gaze?: number;
}

export interface SwayDef {
  amp: number;
  speed?: number;
  phase?: number;
}

export interface SkinDef {
  id: string;
  name: string;
  description?: string;
  category?: SkinCategory;
  windowPlay?: boolean;
  /** 像素侧视皮肤的原画朝向（-1 朝左 / 1 朝右）；移动反向时自动水平镜像部件 */
  facing?: -1 | 1;
  /** 走路时用一蹦一跳的弹跳步态代替双腿迈步（适合没有脚的鲸鱼/史莱姆等生物） */
  hopWalk?: boolean;
  /** 全程悬浮滑空，思考与开心时优雅自转（适合四角星等星灵图腾） */
  floatWalk?: boolean;
  /** 移动时沿接触面像精密齿轮/风火轮一样无滑动滚动前进（适合六花结等几何旋转体） */
  rollWalk?: boolean;
  motions?: Partial<Record<MotionName, SkinMotion>>;
  /** [宽, 高]，单位格子。物理碰撞盒就是这个大小。 */
  grid: [number, number];
  /** pixel：低分辨率网格里旋转再最近邻放大（默认）；sprite：直接绘制原画透明裁片和动作图集 */
  render?: 'pixel' | 'sprite' | 'sdf';
  /** sdf 画风只有一个身体，表情和轮廓由渲染器连续生成。 */
  sdf?: SdfShape;
  /** 精细原画缩小时使用线性采样。 */
  smoothSampling?: boolean;
  palette: Record<string, string>;
  /** 像素图的字符 → palette 里的颜色名 */
  legend?: Record<string, string>;
  /** 会做哪些小动作，默认电脑、炒股、吃TOKEN；也可以加上专属动作 */
  actions?: Activity[];
  /** 平安夜和圣诞节戴圣诞帽（见 engine/santa.ts） */
  santaHat?: boolean;
  /** 电脑怎么用：side 摆在身边、屏幕朝外（默认）；lap 坐下来放在腿上，两只手一起敲 */
  laptop?: 'side' | 'lap';
  /** 按绘制顺序排列，后面的盖在前面上面 */
  parts: SkinPartDef[];
}

export interface SkinPart extends SkinPartDef {
  /** 相对网格中心：-1 左 / 0 中 / 1 右 */
  side: -1 | 0 | 1;
  /** 同角色部件按 x 排序后的序号（腿的相位分组用） */
  order: number;
  /** ImageData 用的 RGBA（小端序打包成 uint32）；像素图部件是用得最多的那个颜色 */
  rgba: number;
  /** '#rrggbb' */
  hex: string;
  /** 像素图解析成的颜色（行优先，0 = 透明） */
  bitmap?: { w: number; h: number; data: Uint32Array; closed?: Uint32Array; faces?: Partial<Record<Expression, Uint32Array>> };
}

export interface Skin extends Omit<SkinDef, 'parts' | 'render' | 'actions'> {
  parts: SkinPart[];
  /** 像素画风：大小会被量化到整数设备像素 */
  pixelArt: boolean;
  actions: Activity[];
  /** 躯干缩放锚点（身体底边中点），网格坐标 */
  torsoAnchor: { x: number; y: number };
  /** body 部件合起来的包围盒（帽子之类也算身体，会晃的装饰不算），网格坐标 */
  bodyBox: { x: number; y: number; w: number; h: number };
  /** 眼睛部件的包围盒，没有眼睛为 null。腮红、吃金币的嘴都按它定位 */
  eyeBox: { x: number; y: number; w: number; h: number } | null;
  /** 播片：名字 → GIF 地址。内置皮肤由 registry 从 skins/<目录>/clips/*.gif 收集 */
  clips?: Record<string, string>;
}

function boxOf(parts: SkinPartDef[]) {
  if (!parts.length) return null;
  const x0 = Math.min(...parts.map((p) => p.rect[0]));
  const y0 = Math.min(...parts.map((p) => p.rect[1]));
  const x1 = Math.max(...parts.map((p) => p.rect[0] + p.rect[2]));
  const y1 = Math.max(...parts.map((p) => p.rect[1] + p.rect[3]));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** '#rrggbb' / '#rrggbbaa' → ImageData 用的 uint32（小端序 RGBA） */
export function parseHex(hex: string): number {
  const m = /^#?([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(hex.trim());
  if (!m) throw new Error(`颜色格式不对: ${hex}`);
  const v = parseInt(m[1], 16);
  const a = m[2] ? parseInt(m[2], 16) : 255;
  const r = (v >> 16) & 255;
  const g = (v >> 8) & 255;
  const b = v & 255;
  return ((a << 24) | (b << 16) | (g << 8) | r) >>> 0;
}

/** 一个格子分成几个精灵像素（和默认的像素细分一致） */
export const SUB = 3;

/** 像素图 → 颜色数组；尺寸必须正好是 rect × 3，保证一个字符就是一个精灵像素 */
function parseBitmap(def: SkinDef, p: SkinPartDef) {
  const w = Math.round(p.rect[2] * SUB);
  const h = Math.round(p.rect[3] * SUB);
  const decode = (rows: string[], what: string) => {
    if (rows.length !== h || rows.some((r) => r.length !== w)) {
      throw new Error(`部件 ${p.id} 的${what}应该是 ${w}×${h}（rect 的 3 倍）`);
    }
    const data = new Uint32Array(w * h);
    rows.forEach((row, y) =>
      [...row].forEach((ch, x) => {
        if (ch === '.' || ch === ' ') return;
        const name = def.legend?.[ch];
        if (!name || !(name in def.palette)) throw new Error(`部件 ${p.id} 的像素图用了没定义的字符 "${ch}"`);
        data[y * w + x] = parseHex(def.palette[name]);
      }),
    );
    return data;
  };
  const faces: Partial<Record<Expression, Uint32Array>> = {};
  for (const [name, rows] of Object.entries(p.faces ?? {})) {
    if (!EXPRESSIONS.includes(name as Expression)) throw new Error(`部件 ${p.id} 的表情未知: ${name}`);
    faces[name as Expression] = decode(rows!, `表情图 ${name} `);
  }
  return {
    w,
    h,
    data: decode(p.pixels!, '像素图'),
    ...(p.closed ? { closed: decode(p.closed, '闭眼图') } : {}),
    ...(p.faces ? { faces } : {}),
  };
}

/** 像素图里用得最多的颜色（给只认单色的地方用，比如毛团颜色） */
function dominantHex(def: SkinDef, rows: string[]): string {
  const count = new Map<string, number>();
  for (const ch of rows.join('')) if (ch !== '.' && ch !== ' ') count.set(ch, (count.get(ch) ?? 0) + 1);
  const top = [...count].sort((a, b) => b[1] - a[1])[0]?.[0];
  return def.palette[def.legend?.[top ?? ''] ?? ''] ?? '#000000';
}

function validRegion(region: ImageRegion): boolean {
  const validRect = (r: number[]) => r.length === 4 && r.every(Number.isFinite) && r[0] >= 0 && r[1] >= 0 && r[2] > 0 && r[3] > 0;
  return validRect(region.crop)
    && (region.matte === undefined || ['light', 'paper', 'paper-outline'].includes(region.matte))
    && (region.sampleStep === undefined || (Number.isFinite(region.sampleStep) && region.sampleStep >= 1))
    && (region.alphaCutoff === undefined || (Number.isInteger(region.alphaCutoff) && region.alphaCutoff >= 0 && region.alphaCutoff < 255))
    && (region.paperHoles ?? []).every(validRect);
}

export function loadSkin(def: SkinDef): Skin {
  if (def.windowPlay !== undefined && typeof def.windowPlay !== 'boolean') throw new Error('窗口玩法开关不对');
  if (def.smoothSampling !== undefined && typeof def.smoothSampling !== 'boolean') throw new Error('皮肤采样设置不对');
  if (def.category && def.category !== 'creature' && def.category !== 'humanoid') throw new Error(`未知皮肤类别: ${def.category}`);
  for (const [name, motion] of Object.entries(def.motions ?? {})) {
    if (!MOTIONS.includes(name as MotionName) || !motion.src || !motion.frames.length || !(motion.height > 0 && motion.height <= 1.2) || (motion.fps !== undefined && !(motion.fps > 0 && Number.isFinite(motion.fps)))) throw new Error(`皮肤动作配置不对: ${name}`);
    if (motion.samplesPerFrame !== undefined && (!Number.isInteger(motion.samplesPerFrame) || motion.samplesPerFrame < 1)) throw new Error(`皮肤动作采样数不对: ${name}`);
    if (motion.loop !== undefined && typeof motion.loop !== 'boolean') throw new Error(`皮肤动作循环配置不对: ${name}`);
    if (motion.anchorY !== undefined && !(motion.anchorY > 0 && motion.anchorY <= 1)) throw new Error(`皮肤动作接触点不对: ${name}`);
    for (const frame of motion.frames) {
      if (!validRegion(frame)) throw new Error(`皮肤动作裁片不对: ${name}`);
      if (frame.registration && (frame.registration.length !== 3 || !frame.registration.every(Number.isFinite) || frame.registration[2] <= 0)) throw new Error(`皮肤动作对齐不对: ${name}`);
      if (frame.polygon && (frame.polygon.length < 3 || frame.polygon.some((p) => p.length !== 2 || !p.every(Number.isFinite)))) throw new Error(`皮肤动作轮廓不对: ${name}`);
    }
  }
  const [gw, gh] = def.grid;
  if (!(gw > 0 && gh > 0)) throw new Error('grid 必须是正数');
  if (!def.parts.length) throw new Error('皮肤没有任何部件');
  const render = def.render ?? 'pixel';
  if (render !== 'pixel' && render !== 'sprite' && render !== 'sdf') throw new Error(`未知画风: ${render}`);
  if (render === 'sdf') {
    if (def.sdf !== 'cloud' && def.sdf !== 'star') throw new Error('未知 SDF 形状');
    if (def.parts.length !== 1 || def.parts[0].role !== 'body') throw new Error('SDF 皮肤只需一个身体部件');
  } else if (def.sdf !== undefined) throw new Error('SDF 形状需要 sdf 画风');
  const actions = def.actions ?? [...DEFAULT_ACTIVITIES];
  for (const a of actions) if (!ACTIVITIES.includes(a)) throw new Error(`未知小动作: ${a}`);
  if (def.laptop !== undefined && def.laptop !== 'side' && def.laptop !== 'lap') throw new Error(`未知电脑用法: ${def.laptop}`);

  const byRole = new Map<PartRole, SkinPartDef[]>();
  for (const p of def.parts) {
    if (!PART_ROLES.includes(p.role)) throw new Error(`未知部件角色: ${p.role}`);
    if (p.color === undefined ? !p.pixels && !p.image : !(p.color in def.palette)) throw new Error(`部件 ${p.id} 用了不存在的颜色 ${p.color}`);
    if (p.image) {
      if (render !== 'sprite' || p.pixels) throw new Error(`部件 ${p.id}：原画贴图需要 sprite 画风，不能混用 pixels`);
      const { src, polygon, cutouts = [], fills = [], cutoutImages = [] } = p.image;
      if (!src) throw new Error(`部件 ${p.id} 的贴图裁剪范围不对`);
      for (const region of [p.image, ...cutoutImages]) {
        if (!validRegion(region)) {
          throw new Error(`部件 ${p.id} 的贴图裁剪范围不对`);
        }
      }
      for (const poly of [...(polygon ? [polygon] : []), ...cutouts, ...fills.map((f) => f.polygon), ...cutoutImages.flatMap((r) => r.polygon ? [r.polygon] : [])]) {
        if (poly.length < 3 || poly.some((pt) => pt.length !== 2 || !pt.every(Number.isFinite))) throw new Error(`部件 ${p.id} 的贴图轮廓不对`);
      }
      fills.forEach((f) => parseHex(f.color));
      for (const f of fills) if (f.sample && (f.sample.length !== 4 || !f.sample.every(Number.isFinite) || f.sample[0] < 0 || f.sample[1] < 0 || f.sample[2] <= 0 || f.sample[3] <= 0)) {
        throw new Error(`部件 ${p.id} 的贴图补全范围不对`);
      }
    }
    if (p.closedImage && ((p.role !== 'eye' && p.role !== 'body') || !p.image || !p.closedImage.src || !validRegion(p.closedImage))) {
      throw new Error(`部件 ${p.id} 的闭眼贴图不对`);
    }
    if (p.pixels && render !== 'pixel') throw new Error(`部件 ${p.id}：像素图只能用在像素画风`);
    if (p.closed && !p.pixels) throw new Error(`部件 ${p.id}：closed 要配合 pixels 用`);
    if (p.faces && !p.pixels) throw new Error(`部件 ${p.id}：faces 要配合 pixels 用`);
    if (p.pivot && !(p.pivot.length === 2 && p.pivot.every(Number.isFinite))) throw new Error(`部件 ${p.id} 的关节位置不对`);
    if (p.sway && (!p.pivot || !Number.isFinite(p.sway.amp))) throw new Error(`部件 ${p.id}：sway 需要 pivot 和幅度`);
    if (p.gaze !== undefined && (!Number.isFinite(p.gaze) || p.gaze < 0)) throw new Error(`部件 ${p.id} 的视线倍率必须是非负数`);
    byRole.set(p.role, [...(byRole.get(p.role) ?? []), p]);
  }
  const cx = gw / 2;
  const parts: SkinPart[] = def.parts.map((p) => {
    const center = p.rect[0] + p.rect[2] / 2;
    const side: -1 | 0 | 1 = Math.abs(center - cx) < 0.25 ? 0 : center < cx ? -1 : 1;
    const peers = [...byRole.get(p.role)!].sort((a, b) => a.rect[0] - b.rect[0]);
    const bitmap = p.pixels ? parseBitmap(def, p) : undefined;
    const hex = p.color !== undefined ? def.palette[p.color] : p.image ? def.palette.body ?? '#ffffff' : dominantHex(def, p.pixels!);
    return { ...p, side, order: peers.indexOf(p), rgba: parseHex(hex), hex, ...(bitmap ? { bitmap } : {}) };
  });

  // 会晃的装饰（尾巴、耳朵、呆毛）不算身体轮廓：不然躯干的缩放锚点、举牌子的高度都会被它带偏
  const torsoParts = def.parts.filter((p) => p.role === 'body' && !p.sway);
  const bodyBox = boxOf(torsoParts.length ? torsoParts : def.parts.filter((p) => p.role === 'body')) ?? { x: 0, y: 0, w: gw, h: gh };
  const eyeBox = boxOf(def.parts.filter((p) => p.role === 'eye'));
  const torsoAnchor = { x: bodyBox.x + bodyBox.w / 2, y: bodyBox.y + bodyBox.h };

  const { render: _render, actions: _actions, ...rest } = def;
  return { ...rest, parts, pixelArt: render === 'pixel', actions, torsoAnchor, bodyBox, eyeBox };
}
