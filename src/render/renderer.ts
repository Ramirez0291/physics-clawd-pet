import { type Affine, apply, clamp, invert, mul, rotate, scale, translate } from '../engine/math';
import { type Tuning, cellSize, spritePixel } from '../engine/params';
import type { ParticleSystem } from '../engine/particles';
import { MAGIC_FIRE, MAGIC_FIRE_END, MAGIC_GROW, NORMAL, type Pet, wandGeom, wandLift } from '../engine/pet';
import { bodyTransform, computePose, type Pose } from '../engine/pose';
import { SANTA_HAT_RISE, wearSantaHat } from '../engine/santa';
import type { Skin } from '../skin/types';
import { type Clip, clipFrame } from './clips';
import { IconAnimator, type IconFrame, starPop } from './icon';
import { IconLayers } from './layers';
import { type Item, drawItems, layoutItems } from './smooth';
import { spriteRevision } from './sprites';
import { motionForSide, motionFrames, motionFrameIndex, motionMirrored } from './motions';

/** 设备像素矩形 */
interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface SpriteFrame {
  /** 精灵左上角（设备像素） */
  ox: number;
  oy: number;
  /** 一个精灵像素对应多少设备像素 */
  up: number;
  w: number;
  h: number;
  /** 本地格子坐标 → 设备像素 */
  m: Affine;
  opaque: { x0: number; y0: number; x1: number; y1: number } | null;
  hash: number;
  /** 特效（星星、爱心、感叹号、粒子）的像素块大小（设备像素） */
  fx: number;
  /** 戴着圣诞帽：帽子比头顶高出多少（CSS 像素），头顶的特效要让开 */
  hat?: number;
  /** 身体放在单独的 DOM 图层里（见 IconLayers），主画布上只需要画道具；null = 没有道具 */
  props?: SpriteFrame | null;
}

interface Ghost {
  canvas: HTMLCanvasElement;
  ox: number;
  oy: number;
  w: number;
  h: number;
  up: number;
  age: number;
}

const GHOST_LIFE = 0.12;

/** 头顶的特效离身体中心至少多远（CSS 像素）：怎么转都不压到身体，戴着帽子再让出帽子的高度 */
const headRoom = (pet: Pet, f: SpriteFrame) => Math.max(pet.halfW, pet.halfH + (f.hat ?? 0));

/** 思考的三个点：中间那个的 x、没跳起来时的 y（设备像素）、现在亮着第几个 */
const thinkDots = (pet: Pet, f: SpriteFrame, dpr: number): [cx: number, y: number, lit: number] => [
  Math.round((pet.pos.x + pet.visOffset.x) * dpr),
  Math.round((pet.pos.y + pet.visOffset.y - headRoom(pet, f)) * dpr - f.fx * 4),
  Math.floor(pet.t * 3) % 3,
];

/** 附带独立皮肤一起画的宠物（兼容直接传 Pet，默认复用主宠皮肤） */
export type ExtraPet = Pet | { pet: Pet; skin: Skin; clips?: Map<string, Clip> };

/** 精灵画布里现在这幅画是照什么画出来的：下一帧输入没变就不用重画 */
interface Drawn {
  /** 必须完全一样的（颜色、贴图、动作帧……） */
  exact: readonly unknown[];
  /** 允许差一点点的几何量，见 sameDrawing 的 tolerance */
  geo: ArrayLike<number>;
  frame: SpriteFrame;
}

/** 一块精灵画布：宠物先画进这里，再贴到主画布上 */
interface Target {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  drawn?: Drawn;
}

type Box = NonNullable<SpriteFrame['opaque']>;

/** 平滑画风的包围盒（设备像素）：每个部件的四个角（含四角星自转与变形膨胀）变换到屏幕上 */
function smoothBox(items: Item[], skin: Skin, m: Affine, icon?: IconFrame): Box {
  const [gw, gh] = skin.grid;
  const box: Box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const it of items) {
    const starIcon = skin.sdf === 'star' && it.part ? icon : undefined;
    const rot = starIcon ? it.rot + starIcon.rotation : it.rot;
    const pad = starIcon ? starPop(starIcon.morph) * 1.08 : 1;
    const hw = it.hw * pad;
    const hh = it.hh * pad;
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    for (const [px, py] of [
      [-hw, -hh],
      [hw, -hh],
      [-hw, hh],
      [hw, hh],
    ]) {
      const p = apply(m, it.cx - gw / 2 + c * px - s * py, it.cy - gh / 2 + s * px + c * py);
      box.x0 = Math.min(box.x0, p.x);
      box.y0 = Math.min(box.y0, p.y);
      box.x1 = Math.max(box.x1, p.x);
      box.y1 = Math.max(box.y1, p.y);
    }
  }
  return box;
}

/**
 * 平滑画风：离上次画的样子差不到这么多设备像素就先不重画。悬浮、呼吸这种慢动作每帧只挪零点几个像素，
 * 肉眼看不出来，重画一遍却要走完 WebKit 到窗口服务器的整条合成流程。
 */
const SMOOTH_TOLERANCE = 0.5;
/** 像素画风本来就对齐到整像素：只容忍浮点误差 */
const PIXEL_TOLERANCE = 1e-6;

function sameDrawing(d: Drawn, exact: readonly unknown[], geo: ArrayLike<number>, tolerance: number): boolean {
  if (d.exact.length !== exact.length || d.geo.length !== geo.length) return false;
  for (let i = 0; i < exact.length; i++) if (d.exact[i] !== exact[i]) return false;
  // 写成"不小于就算变了"：NaN 也算变了
  for (let i = 0; i < geo.length; i++) if (!(Math.abs(d.geo[i] - geo[i]) < tolerance)) return false;
  return true;
}

function makeTarget(): Target {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  return { canvas, ctx: canvas.getContext('2d', { willReadFrequently: false })! };
}
const STAR = '#f5c542';
const INK = '#141413';
const HEART = ['.#.#.', '#####', '.###.', '..#..'];
/** 魔法激光：从外到里 深紫、紫、粉、白芯；每层的基础粗细（特效像素） */
const BEAM = ['#6d3bd7', '#b15cff', '#ff7ad9', '#fff6fb'];
const BEAM_W = [11, 8, 5, 2];
/** 光束旁边蹦的亮点 */
const GLINT = ['#fff6fb', '#fee440'];
/** 睡觉冒的 Z */
const ZED = ['####', '..#.', '.#..', '####'];
/** 八分音符 */
const NOTE = ['..##.', '..#.#', '..#..', '###..', '###..'];

/**
 * 像素风渲染：宠物先在低分辨率网格里按"旋转+形变"逐像素采样，再用最近邻放大。
 * 这样转起来像素块也始终整齐，不会糊边。
 * 平滑画风的皮肤（见 smooth.ts）按实际分辨率画进同一块精灵画布，残影、点击判定都照常用。
 */
export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private sprite = document.createElement('canvas');
  private main: Target;
  private dpr = 1;
  private dirty: Rect[] = [];
  private frame: SpriteFrame | null = null;
  private icons = new WeakMap<Pet, IconAnimator>();
  private extraFrames = new Map<Pet, SpriteFrame>();
  private ghosts: Ghost[] = [];
  private ghostPool: HTMLCanvasElement[] = [];
  /** 平安夜和圣诞节：允许戴圣诞帽的皮肤都戴上（迷你 Clawd、驻场搭档一起） */
  christmas = false;
  private lastSig = '';
  /** 平滑画风每重画一次精灵就换一个号，当 SpriteFrame.hash 用 */
  private drawings = 0;
  private fullClear = true;
  /** 迷你 Clawd 或同屏二号角色：各有一块精灵画布 */
  private extras = new Map<Pet, Target>();
  /** 当前皮肤解码好了的播片 */
  private clips = new Map<string, Clip>();
  private layers: IconLayers | null = null;

  /** layerRoot：主画布下面的空容器。给了的话，四角星这类主宠的身体放进单独的图层，悬浮时不用重画 */
  constructor(
    private canvas: HTMLCanvasElement,
    private skin: Skin,
    layerRoot?: HTMLElement,
  ) {
    if (layerRoot) this.layers = new IconLayers(layerRoot);
    this.ctx = canvas.getContext('2d')!;
    this.main = { canvas: this.sprite, ctx: this.sprite.getContext('2d', { willReadFrequently: false })! };
    this.sprite.width = 128;
    this.sprite.height = 128;
  }

  /** 还有残影在消散 */
  get animating() {
    return this.ghosts.length > 0;
  }

  setSkin(skin: Skin) {
    this.skin = skin;
    this.lastSig = '';
    this.main.drawn = undefined;
    this.icons = new WeakMap();
    this.extras.clear();
    this.extraFrames.clear();
    this.clips.clear();
  }

  setClip(id: string, clip: Clip) {
    this.clips.set(id, clip);
  }

  resize(cssW: number, cssH: number, dpr: number) {
    this.dpr = dpr;
    this.canvas.width = Math.round(cssW * dpr);
    this.canvas.height = Math.round(cssH * dpr);
    this.fullClear = true;
    this.lastSig = '';
  }

  /** 可点击区域 [x0, y0, x1, y1]（CSS 像素）：不透明像素包围盒 + 外扩 */
  hitRect(pad: number): [number, number, number, number] | null {
    return this.boxOf(this.frame, pad);
  }

  /** 指定附加宠物的可点击区域（CSS 像素），支持多宠同屏独立抓取与摸头 */
  hitRectFor(pet: Pet, pad: number): [number, number, number, number] | null {
    return this.boxOf(this.extraFrames.get(pet) ?? null, pad);
  }

  private boxOf(f: SpriteFrame | null, pad: number): [number, number, number, number] | null {
    const o = f?.opaque;
    if (!o) return null;
    const d = this.dpr;
    return [o.x0 / d - pad, o.y0 / d - pad, o.x1 / d + pad, o.y1 / d + pad];
  }

  /** CSS 像素坐标是否点在宠物上 */
  hitTest(x: number, y: number, pad: number): boolean {
    const r = this.hitRect(pad);
    return r !== null && x >= r[0] && x <= r[2] && y >= r[1] && y <= r[3];
  }

  /** CSS 像素坐标是否点在指定附加宠物上 */
  hitTestFor(pet: Pet, x: number, y: number, pad: number): boolean {
    const r = this.hitRectFor(pet, pad);
    return r !== null && x >= r[0] && x <= r[2] && y >= r[1] && y <= r[3];
  }

  /** extras：一起画的附加宠物（可自带独立皮肤，支持双宠/多宠同屏） */
  draw(pet: Pet, particles: ParticleSystem, T: Tuning, dt: number, extras: readonly ExtraPet[] = []) {
    const fast = Math.hypot(pet.vel.x, pet.vel.y) > T.trailSpeed;
    const trailing = T.trail && fast && (pet.mode === 'air' || pet.mode === 'roll');
    // 残影和激光要压在身体下面，残影还要照抄整只宠物：有它们的时候都画回主画布
    const layers = trailing || this.ghosts.length || pet.beamEnd ? null : this.layers;
    const frame = this.rasterize(pet, this.skin, T, this.main, this.clips, layers);
    if (frame.props === undefined) this.layers?.hide();
    this.frame = frame;
    const extraList = extras.map((e) =>
      'pet' in e ? e : { pet: e, skin: this.skin, clips: undefined },
    );
    const activeExtras = new Set(extraList.map((e) => e.pet));
    for (const p of this.extras.keys()) if (!activeExtras.has(p)) this.extras.delete(p);
    this.extraFrames.clear();
    const drawnExtras: { pet: Pet; canvas: HTMLCanvasElement; skin: Skin; frame: SpriteFrame }[] = [];
    for (const e of extraList) {
      let t = this.extras.get(e.pet);
      if (!t) this.extras.set(e.pet, (t = makeTarget()));
      const f = this.rasterize(e.pet, e.skin, e.pet.tuning, t, e.clips);
      this.extraFrames.set(e.pet, f);
      drawnExtras.push({ pet: e.pet, canvas: t.canvas, skin: e.skin, frame: f });
    }

    if (trailing) this.pushGhost(frame);
    for (const g of this.ghosts) g.age += dt;
    while (this.ghosts.length && this.ghosts[0].age > GHOST_LIFE) this.ghostPool.push(this.ghosts.shift()!.canvas);

    const showStars = (p: Pet) => p.dizzy > 0.3 && p.mode !== 'air' && p.mode !== 'held';
    // Claude Code 在思考：头顶冒"……"
    const showThink = (p: Pet) => p.agentMood === 'thinking' && p.emote === null && (p.mode === 'idle' || p.mode === 'walk');
    /** 每帧都在动的特效 */
    const effects = (p: Pet) => showStars(p) || p.emote !== null || p.beamEnd !== null;
    const animated =
      this.ghosts.length > 0 ||
      (T.particles && particles.list.length > 0) ||
      effects(pet) ||
      extraList.some((e) => effects(e.pet)) ||
      T.showHitbox ||
      T.showVelocity;
    const picture = (f: SpriteFrame): string =>
      f.props === undefined ? `${f.ox},${f.oy},${f.w},${f.h},${f.up},${f.hash}` : `layered ${f.props ? picture(f.props) : ''}`;
    const signature = (p: Pet, f: SpriteFrame) =>
      `${picture(f)}${showThink(p) ? `,${thinkDots(p, f, this.dpr).join()}` : ''}`;
    const sig = [signature(pet, frame), ...drawnExtras.map((e) => signature(e.pet, e.frame))].join(';');
    if (!animated && !this.fullClear && sig === this.lastSig) return;
    this.lastSig = animated ? '' : sig;

    const ctx = this.ctx;
    if (this.fullClear) {
      ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      this.fullClear = false;
    } else {
      for (const r of this.dirty) ctx.clearRect(r.x, r.y, r.w, r.h);
    }
    this.dirty = [];
    ctx.imageSmoothingEnabled = false;

    for (const g of this.ghosts) {
      ctx.globalAlpha = 0.35 * (1 - g.age / GHOST_LIFE);
      this.blit(g.canvas, g.ox, g.oy, g.w, g.h, g.up);
    }
    ctx.globalAlpha = 1;
    // 激光压在宠物下面：杖尖的星星盖住光束的起点
    if (pet.beamEnd) this.drawBeam(pet, frame, this.skin);
    const own = frame.props === undefined ? frame : frame.props;
    if (own) this.blit(this.sprite, own.ox, own.oy, own.w, own.h, own.up);
    for (const { pet: p, canvas, skin, frame: f } of drawnExtras) {
      if (p.beamEnd) this.drawBeam(p, f, skin);
      this.blit(canvas, f.ox, f.oy, f.w, f.h, f.up);
    }

    if (T.particles) this.drawParticles(particles, frame.fx);
    for (const e of [{ pet, skin: this.skin, frame }, ...drawnExtras]) {
      if (showStars(e.pet)) this.drawStars(e.pet, e.frame, e.skin);
      if (e.pet.emote) this.drawEmote(e.pet, e.frame);
      if (showThink(e.pet)) this.drawThink(e.pet, e.frame);
    }
    if (T.showHitbox || T.showVelocity) this.drawDebug(pet, T);
  }

  // ---------- 精灵栅格化 ----------

  private rasterize(pet: Pet, skin: Skin, T: Tuning, target: Target, clips?: Map<string, Clip>, layers?: IconLayers | null): SpriteFrame {
    const clip = pet.mode === 'clip' && pet.clip !== null ? clips?.get(pet.clip) : undefined;
    if (clip) return this.drawClip(pet, skin, T, target, clip);
    const pose = computePose(pet, skin);
    const hat = this.christmas && wearSantaHat(pet, skin, pose);
    if (pose.motion) {
      const frame = this.drawMotion(pet, skin, T, target, pose);
      if (frame) return frame;
    }
    if (!skin.pixelArt) return this.drawSmooth(pet, skin, T, target, pose, layers);
    const dpr = this.dpr;
    const up = spritePixel(T, dpr);
    const unitCss = cellSize(T, dpr);
    const m = mul(scale(dpr), bodyTransform(pet, unitCss, skin.category));

    // 精灵像素网格对齐到宠物中心（取整），这样平移时像素不会闪
    const anchor = apply(m, 0, 0);
    m.e += Math.round(anchor.x) - anchor.x;
    m.f += Math.round(anchor.y) - anchor.y;
    const ax = Math.round(anchor.x);
    const ay = Math.round(anchor.y);

    const [gw, gh] = skin.grid;
    const localDir: 1 | -1 = pet.side === 'right' || pet.side === 'ceiling' ? (-pet.dir as 1 | -1) : pet.dir;
    const mirrorSkin = skin.facing !== undefined && localDir !== skin.facing;
    // 躯干变换（浮空星体与滚动六花结以几何中心为锚自转；常规有脚生物以身体底边中点为锚）
    const t = pose.torso;
    const tc = Math.cos(t.rot);
    const tsn = Math.sin(t.rot);
    const centerAnchor = !!(skin.floatWalk || skin.rollWalk);
    const tax = centerAnchor ? 0 : (mirrorSkin ? gw - skin.torsoAnchor.x : skin.torsoAnchor.x) - gw / 2;
    const tay = centerAnchor ? 0 : skin.torsoAnchor.y - gh / 2;
    // 部件在前，道具在后（画在最上面）
    const np = skin.parts.length;
    const n = np + pose.props.length;
    /** 每项：摆好姿势、还没转也没跟躯干缩放的矩形 x0 y0 x1 y1 */
    const rects = new Float64Array(n * 4);
    /** 每项：绕关节旋转的 cos、sin 和关节位置 */
    const joints = new Float64Array(n * 4);
    const torsoed = new Uint8Array(n);
    const mirrored = new Uint8Array(n);
    const colors = new Uint32Array(n);
    /** 每项在屏幕上的包围盒 x0 y0 x1 y1（设备像素） */
    const boxes = new Float64Array(n * 4);
    const bitmaps: ({ w: number; h: number; data: Uint32Array } | null)[] = new Array(n).fill(null);
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < n; i++) {
      let x: number, y: number, w: number, h: number;
      let pp = { dx: 0, dy: 0, sx: 1, sy: 1, rot: 0 };
      let followTorso: boolean;
      let pivot: [number, number] | undefined;
      if (i < np) {
        const part = skin.parts[i];
        [x, y, w, h] = part.rect;
        pp = { ...pose.parts[i] };
        followTorso = part.role !== 'leg' && !part.anchored;
        colors[i] = part.rgba;
        pivot = part.pivot;
        if (mirrorSkin) {
          x = gw - (x + w);
          if (pivot) pivot = [gw - pivot[0], pivot[1]];
          pp.rot = -pp.rot;
          mirrored[i] = 1;
        }
        const bm = part.bitmap;
        if (bm) {
          // 有这个表情的图就用表情图；没有的话眯眼、眨眼时换闭眼图。换了图都不再压扁
          const face = pose.openEye && part.side === pose.openEye ? undefined : bm.faces?.[pose.face];
          const closed = !face && bm.closed && pp.sy < 0.6;
          bitmaps[i] = { w: bm.w, h: bm.h, data: face ?? (closed ? bm.closed! : bm.data) };
          if (face || closed) pp.sy = 1;
          // 睡着时身体一直在一鼓一鼓地喘气：眼睛不跟着压，细细的弧线才不会断
          if (face && pose.face === 'sleep') pp.sy = 1 / pose.torso.sy;
        }
      } else {
        const prop = pose.props[i - np];
        ({ x, y, w, h } = prop);
        followTorso = !!prop.torso;
        colors[i] = prop.rgba;
      }
      const cx = x + w / 2 + pp.dx - gw / 2;
      const cy = y + h / 2 + pp.dy - gh / 2;
      const hw = (w / 2) * pp.sx;
      const hh = (h / 2) * pp.sy;
      rects.set([cx - hw, cy - hh, cx + hw, cy + hh], i * 4);
      const c = Math.cos(pp.rot);
      const sn = Math.sin(pp.rot);
      const pvx = (pivot ? pivot[0] : x + w / 2) + pp.dx - gw / 2;
      const pvy = (pivot ? pivot[1] : y + h / 2) + pp.dy - gh / 2;
      joints.set([c, sn, pvx, pvy], i * 4);
      torsoed[i] = followTorso ? 1 : 0;
      let bx0 = Infinity;
      let by0 = Infinity;
      let bx1 = -Infinity;
      let by1 = -Infinity;
      for (const [qx, qy] of [
        [cx - hw, cy - hh],
        [cx + hw, cy - hh],
        [cx - hw, cy + hh],
        [cx + hw, cy + hh],
      ]) {
        let px = pvx + c * (qx - pvx) - sn * (qy - pvy);
        let py = pvy + sn * (qx - pvx) + c * (qy - pvy);
        if (followTorso) {
          const sx = (px - tax) * t.sx;
          const sy = (py - tay) * t.sy;
          px = tax + tc * sx - tsn * sy + t.dx;
          py = tay + tsn * sx + tc * sy + t.dy;
        }
        if (pose.clipFloor && py > gh / 2) py = gh / 2;
        const p = apply(m, px, py);
        if (p.x < bx0) bx0 = p.x;
        if (p.y < by0) by0 = p.y;
        if (p.x > bx1) bx1 = p.x;
        if (p.y > by1) by1 = p.y;
      }
      boxes.set([bx0, by0, bx1, by1], i * 4);
      if (bx0 < minX) minX = bx0;
      if (by0 < minY) minY = by0;
      if (bx1 > maxX) maxX = bx1;
      if (by1 > maxY) maxY = by1;
    }

    const ox = ax - Math.ceil((ax - minX) / up) * up;
    const oy = ay - Math.ceil((ay - minY) / up) * up;
    const W = Math.min(512, Math.max(1, Math.ceil((maxX - ox) / up)));
    const H = Math.min(512, Math.max(1, Math.ceil((maxY - oy) / up)));

    // 采样只看相对宠物中心的位置，所以姿势没变时原地不动、整像素平移都能接着用上一帧的图
    const exact = [skin, up, W, H, ox - ax, oy - ay, mirrorSkin, pose.clipFloor, ...bitmaps.map((b) => b?.data)];
    const geo = Float64Array.of(
      m.a, m.b, m.c, m.d, m.e - ax, m.f - ay, t.dx, t.dy, t.sx, t.sy, t.rot, tax, tay,
      ...rects, ...joints, ...torsoed, ...colors,
    );
    const hatRise = hat ? { hat: SANTA_HAT_RISE * unitCss } : {};
    const last = target.drawn;
    if (last && sameDrawing(last, exact, geo, PIXEL_TOLERANCE)) {
      const f = last.frame;
      const [dx, dy] = [ox - f.ox, oy - f.oy];
      const o = f.opaque;
      const opaque = o && { x0: o.x0 + dx, y0: o.y0 + dy, x1: o.x1 + dx, y1: o.y1 + dy };
      return { ox, oy, up, w: W, h: H, m, opaque, hash: f.hash, fx: up, ...hatRise };
    }

    if (target.canvas.width < W || target.canvas.height < H) {
      target.canvas.width = Math.max(target.canvas.width, W);
      target.canvas.height = Math.max(target.canvas.height, H);
    }
    const img = new ImageData(W, H);
    const buf = new Uint32Array(img.data.buffer);
    const inv = invert(m);
    let hash = 2166136261;
    let ox0 = Infinity;
    let oy0 = Infinity;
    let ox1 = -Infinity;
    let oy1 = -Infinity;

    // 从最底下的部件往上画，后画的盖住先画的。每个部件只看自己包围盒里的像素：
    // 降落伞、潜水的水花这些由上百个小方块拼成，不能让每个像素都把所有方块问一遍
    // 正着站的时候（绝大多数时候）横竖互不相干：每列、每行各判断一次就知道要填哪一块
    const upright = m.b === 0 && m.c === 0 && tsn === 0;
    const cols = new Int32Array(W);
    for (let k = 0; k < n; k++) {
      const b = k * 4;
      const i0 = Math.max(0, Math.floor((boxes[b] - ox) / up) - 1);
      const j0 = Math.max(0, Math.floor((boxes[b + 1] - oy) / up) - 1);
      const i1 = Math.min(W - 1, Math.ceil((boxes[b + 2] - ox) / up) + 1);
      const j1 = Math.min(H - 1, Math.ceil((boxes[b + 3] - oy) / up) + 1);
      const c = joints[b];
      const sn = joints[b + 1];
      const bm = bitmaps[k];
      if (upright && sn === 0) {
        const [x0, y0, x1, y1] = [rects[b], rects[b + 1], rects[b + 2], rects[b + 3]];
        // 每列取贴图的第几列；-1 = 不在部件里
        let any = false;
        for (let i = i0; i <= i1; i++) {
          let qx = inv.a * (ox + (i + 0.5) * up) + inv.e;
          if (torsoed[k]) qx = tax + (tc * (qx - t.dx - tax)) / t.sx;
          cols[i] = -1;
          if (!(qx >= x0 && qx < x1)) continue;
          any = true;
          const u = bm ? Math.min(bm.w - 1, Math.floor(((qx - x0) / (x1 - x0)) * bm.w)) : 0;
          cols[i] = bm && mirrored[k] ? bm.w - 1 - u : u;
        }
        for (let j = j0; any && j <= j1; j++) {
          let qy = inv.d * (oy + (j + 0.5) * up) + inv.f;
          if (pose.clipFloor && qy > gh / 2) continue;
          if (torsoed[k]) qy = tay + (tc * (qy - t.dy - tay)) / t.sy;
          if (!(qy >= y0 && qy < y1)) continue;
          const row = bm ? Math.min(bm.h - 1, Math.floor(((qy - y0) / (y1 - y0)) * bm.h)) * bm.w : 0;
          for (let i = i0; i <= i1; i++) {
            if (cols[i] < 0) continue;
            const color = bm ? bm.data[row + cols[i]] : colors[k];
            if (color) buf[j * W + i] = color;
          }
        }
        continue;
      }
      for (let j = j0; j <= j1; j++) {
        const py = oy + (j + 0.5) * up;
        for (let i = i0; i <= i1; i++) {
          const px = ox + (i + 0.5) * up;
          let qx = inv.a * px + inv.c * py + inv.e;
          let qy = inv.b * px + inv.d * py + inv.f;
          if (pose.clipFloor && qy > gh / 2) continue;
          if (torsoed[k]) {
            // 撤掉躯干变换：跟躯干走的部件都在这个坐标系里比
            const dlx = qx - t.dx - tax;
            const dly = qy - t.dy - tay;
            qx = tax + (tc * dlx + tsn * dly) / t.sx;
            qy = tay + (-tsn * dlx + tc * dly) / t.sy;
          }
          if (sn !== 0) {
            // 撤掉绕关节的旋转
            const dx = qx - joints[b + 2];
            const dy = qy - joints[b + 3];
            qx = joints[b + 2] + c * dx + sn * dy;
            qy = joints[b + 3] - sn * dx + c * dy;
          }
          if (!(qx >= rects[b] && qx < rects[b + 2] && qy >= rects[b + 1] && qy < rects[b + 3])) continue;
          let color = colors[k];
          if (bm) {
            // 像素图：透明的地方露出下面的部件（侧视镜像时横向反转采样）
            const u0 = Math.min(bm.w - 1, Math.floor(((qx - rects[b]) / (rects[b + 2] - rects[b])) * bm.w));
            const u = mirrored[k] ? bm.w - 1 - u0 : u0;
            const v = Math.min(bm.h - 1, Math.floor(((qy - rects[b + 1]) / (rects[b + 3] - rects[b + 1])) * bm.h));
            color = bm.data[v * bm.w + u];
          }
          if (color) buf[j * W + i] = color;
        }
      }
    }
    for (let j = 0; j < H; j++) {
      for (let i = 0; i < W; i++) {
        const color = buf[j * W + i];
        if (!color) continue;
        if (i < ox0) ox0 = i;
        if (i > ox1) ox1 = i;
        if (j < oy0) oy0 = j;
        if (j > oy1) oy1 = j;
        hash = Math.imul(hash ^ (j * W + i) ^ color, 16777619);
      }
    }
    // 姿势动了一点点、落到像素格上却还是同一幅图：画布里已经是它了，不用再传一遍
    const same = last && last.exact[0] === skin && last.frame.w === W && last.frame.h === H && last.frame.hash === hash >>> 0;
    if (!same) target.ctx.putImageData(img, 0, 0);

    const opaque =
      ox1 >= ox0
        ? { x0: ox + ox0 * up, y0: oy + oy0 * up, x1: ox + (ox1 + 1) * up, y1: oy + (oy1 + 1) * up }
        : null;
    const frame: SpriteFrame = { ox, oy, up, w: W, h: H, m, opaque, hash: hash >>> 0, fx: up, ...hatRise };
    target.drawn = { exact, geo, frame };
    return frame;
  }

  /** 平滑画风：画进精灵画布，1 个精灵像素 = 1 个设备像素 */
  private drawSmooth(pet: Pet, skin: Skin, T: Tuning, target: Target, pose: Pose, layers?: IconLayers | null): SpriteFrame {
    const dpr = this.dpr;
    const unit = cellSize(T, dpr, false);
    const m = mul(scale(dpr), bodyTransform(pet, unit, skin.category));
    const items = layoutItems(skin, pose);

    let icon: IconFrame | undefined;
    if (skin.sdf) {
      let animator = this.icons.get(pet);
      if (!animator) this.icons.set(pet, (animator = new IconAnimator()));
      icon = animator.sample(pet, pose, skin.sdf);
    }

    if (layers && skin.sdf && icon && skin.parts.length === 1) {
      const [body, ...props] = items;
      const [gw, gh] = skin.grid;
      layers.show(
        skin.sdf,
        icon,
        mul(m, mul(translate(body.cx - gw / 2, body.cy - gh / 2), mul(rotate(body.rot), scale(body.hw, body.hh)))),
        dpr,
      );
      // 位置每帧都是准的：可点击区域、头顶的特效照常跟着走
      const box = smoothBox(items, skin, m, icon);
      const frame = this.smoothFrame(box, m, spritePixel(T, dpr), 0);
      return { ...frame, props: props.length ? this.paintSmooth(props, skin, target, m, unit, T) : null };
    }
    return this.paintSmooth(items, skin, target, m, unit, T, icon);
  }

  private smoothFrame(box: Box, m: Affine, fx: number, hash: number): SpriteFrame {
    const ox = Math.floor(box.x0) - 1;
    const oy = Math.floor(box.y0) - 1;
    const w = Math.min(2048, Math.max(1, Math.ceil(box.x1) + 1 - ox));
    const h = Math.min(2048, Math.max(1, Math.ceil(box.y1) + 1 - oy));
    return { ox, oy, up: 1, w, h, m, opaque: Number.isFinite(box.x0) ? box : null, hash, fx };
  }

  /** 把这些部件画进精灵画布；和上次差不到 SMOOTH_TOLERANCE 就接着用上次的 */
  private paintSmooth(items: Item[], skin: Skin, target: Target, m: Affine, unit: number, T: Tuning, icon?: IconFrame): SpriteFrame {
    // 几何量都折算成设备像素：宠物中心到最远的角大约 reach 像素，转 1 弧度、放大 1 倍那里就挪这么多
    const px = unit * this.dpr;
    const cells = Math.hypot(...skin.grid) / 2;
    const exact: unknown[] = [skin, spriteRevision(), !!icon];
    const geo: number[] = [m.a * cells, m.b * cells, m.c * cells, m.d * cells, m.e, m.f];
    for (const it of items) {
      exact.push(it.part, it.rgba, !!it.closed);
      geo.push(it.cx * px, it.cy * px, it.hw * px, it.hh * px, it.rot * Math.hypot(it.hw, it.hh) * px);
    }
    if (icon) for (const v of Object.values(icon)) geo.push(v * cells * px);
    if (target.drawn && sameDrawing(target.drawn, exact, geo, SMOOTH_TOLERANCE)) return target.drawn.frame;

    const frame = this.smoothFrame(smoothBox(items, skin, m, icon), m, spritePixel(T, this.dpr), ++this.drawings);
    if (target.canvas.width < frame.w || target.canvas.height < frame.h) {
      target.canvas.width = Math.max(target.canvas.width, frame.w);
      target.canvas.height = Math.max(target.canvas.height, frame.h);
    }
    const g = target.ctx;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, frame.w, frame.h);
    drawItems(g, items, skin, m, frame.ox, frame.oy, icon);
    target.drawn = { exact, geo, frame };
    return frame;
  }

  /** 拟人动作图集跟随真实的抛掷、自转、贴墙、碰撞回弹，不是独立播放的装饰。 */
  private drawMotion(pet: Pet, skin: Skin, T: Tuning, target: Target, pose: Pose): SpriteFrame | null {
    if (!pose.motion) return null;
    const name = motionForSide(skin, pose.motion, pet.side, pet.dir);
    const motion = skin.motions?.[name];
    if (!motion) return null;
    const frames = motionFrames(motion);
    if (!frames) return null;
    const unit = cellSize(T, this.dpr, skin.pixelArt);
    const m = mul(scale(this.dpr), bodyTransform(pet, unit, skin.category));
    const speed = pet.side === 'floor' ? pet.tuning.walkSpeed : pet.tuning.climbSpeed;
    const locomotion = pose.motion === 'walk' || pose.motion === 'carry';
    const speedScale = pet.mode === 'peek' ? 0.6 : 1;
    const rate = (motion.fps ?? 2) * (locomotion ? speed * speedScale / 40 : 1);
    const time = pose.motionTime ?? pet.modeTime;
    const index = motionFrameIndex(motion, { side: pet.side, mode: pet.mode, modeTime: time, tuning: pet.tuning }, locomotion, speedScale);
    const frame = frames[index];
    const floor = Math.max(...frames.map((f) => f.box.y + f.box.h));
    const top = Math.min(...frames.map((f) => f.box.y));
    const { crop, registration } = motion.frames[index];
    const size = registration?.[2] ?? skin.grid[1] * motion.height / (floor - top);
    const bob = locomotion ? -Math.abs(Math.sin(time * rate * Math.PI / 2)) * 0.12 : pose.motion === 'love' ? -Math.sin(time * 2.4) * 0.06 : 0;
    const w = frame.box.w * size, h = frame.box.h * size;
    const rolling = pet.mode === 'roll';
    // 标定过的裁片按头身和接触线对齐，尾巴和特效不会带着人物变大或横移。
    const x = registration
      ? (frame.box.x - (registration[0] - crop[0]) * frame.image.width / crop[2]) * size
      : -w / 2;
    const contact = registration
      ? (registration[1] - crop[1]) * frame.image.height / crop[3]
      : floor - (pet.support ? (1 - (motion.anchorY ?? 1)) * (floor - top) : 0);
    const y = rolling ? -h / 2 : skin.grid[1] / 2 + (frame.box.y - contact) * size + bob;
    const mirror = motionMirrored(motion, pet.side, pet.dir);
    const x0 = mirror ? -x - w : x;
    const corners = [[x0, y], [x0 + w, y], [x0, y + h], [x0 + w, y + h]].map(([a, b]) => apply(m, a, b));
    if (rolling) {
      // 抱膝后绕自身中心滚，并把当前轮廓重新贴到接触面，避免缩短的身体悬空或钻进地板。
      const n = NORMAL[pet.side];
      const support = Math.min(...corners.map((p) => p.x * n.x + p.y * n.y));
      const floor = ((pet.pos.x + pet.visOffset.x) * n.x + (pet.pos.y + pet.visOffset.y) * n.y - pet.rollRadius) * this.dpr;
      const delta = floor - support;
      m.e += n.x * delta; m.f += n.y * delta;
      for (const p of corners) { p.x += n.x * delta; p.y += n.y * delta; }
    }
    // 道具页角、笔尖也要计入脏矩形，保留绘制边距。
    const minX = Math.min(...corners.map((p) => p.x)) - unit;
    const minY = Math.min(...corners.map((p) => p.y)) - unit;
    const maxX = Math.max(...corners.map((p) => p.x)) + unit;
    const maxY = Math.max(...corners.map((p) => p.y)) + unit;
    const ox = Math.floor(minX), oy = Math.floor(minY);
    const W = Math.min(2048, Math.ceil(maxX) - ox + 1), H = Math.min(2048, Math.ceil(maxY) - oy + 1);
    const props = layoutItems(skin, pose).filter((i) => !i.part);
    // 同一索引的不同动作不能复用上一动作的画面。
    const exact = [skin, name, index, frame.image, mirror, spriteRevision(), ...props.map((p) => p.rgba)];
    const px = unit * this.dpr;
    const reach = (Math.hypot(w, h) / 2);
    const geo = [
      m.a * reach, m.b * reach, m.c * reach, m.d * reach, m.e, m.f, x0 * px, y * px, w * px, h * px,
      ...props.flatMap((p) => [p.cx * px, p.cy * px, p.hw * px, p.hh * px]),
    ];
    if (target.drawn && sameDrawing(target.drawn, exact, geo, SMOOTH_TOLERANCE)) return target.drawn.frame;
    // 改尺寸会清空画布，要等确定重画了再改
    if (target.canvas.width < W || target.canvas.height < H) {
      target.canvas.width = Math.max(target.canvas.width, W); target.canvas.height = Math.max(target.canvas.height, H);
    }
    const g = target.ctx;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, W, H);
    g.setTransform(m.a, m.b, m.c, m.d, m.e - ox, m.f - oy);
    if (mirror) g.scale(-1, 1);
    g.imageSmoothingEnabled = skin.smoothSampling ?? false;
    g.drawImage(frame.image, frame.box.x, frame.box.y, frame.box.w, frame.box.h, x, y, w, h);
    g.setTransform(1, 0, 0, 1, 0, 0);
    drawItems(g, props, skin, m, ox, oy);
    const drawn: SpriteFrame = { ox, oy, up: 1, w: W, h: H, m, opaque: { x0: minX, y0: minY, x1: maxX, y1: maxY }, hash: ++this.drawings, fx: spritePixel(T, this.dpr) };
    target.drawn = { exact, geo, frame: drawn };
    return drawn;
  }

  /**
   * 播片：GIF 的一格 = 2 个精灵像素（clawd-400 的 Clawd 脚宽 16 格，和我们的 Clawd 差不多宽），
   * 脚底贴着宠物脚下的地面、左右居中。只在地上播，所以不管旋转和压扁。
   */
  private drawClip(pet: Pet, skin: Skin, T: Tuning, target: Target, clip: Clip): SpriteFrame {
    const dpr = this.dpr;
    const f = clipFrame(clip, pet.modeTime);
    const up = Math.max(1, Math.round((cellSize(T, dpr, skin.pixelArt) * dpr * 2) / 3));
    const ox = Math.round((pet.pos.x + pet.visOffset.x) * dpr - (clip.w / 2) * up);
    const oy = Math.round((pet.pos.y + pet.visOffset.y + pet.halfH) * dpr - clip.floor * up);
    if (target.canvas.width < clip.w || target.canvas.height < clip.h) {
      target.canvas.width = Math.max(target.canvas.width, clip.w);
      target.canvas.height = Math.max(target.canvas.height, clip.h);
    }
    const exact = [f.image];
    if (!target.drawn || !sameDrawing(target.drawn, exact, [], 0)) target.ctx.putImageData(f.image, 0, 0);
    const b = f.box;
    const opaque = b ? { x0: ox + b.x0 * up, y0: oy + b.y0 * up, x1: ox + b.x1 * up, y1: oy + b.y1 * up } : null;
    const hash = Math.imul(clip.frames.indexOf(f) + 1, 2654435761) >>> 0;
    const m = mul(scale(dpr), bodyTransform(pet, cellSize(T, dpr, skin.pixelArt), skin.category));
    const frame: SpriteFrame = { ox, oy, up, w: clip.w, h: clip.h, m, opaque, hash, fx: spritePixel(T, dpr) };
    target.drawn = { exact, geo: [], frame };
    return frame;
  }

  private blit(src: HTMLCanvasElement, ox: number, oy: number, w: number, h: number, up: number) {
    this.ctx.drawImage(src, 0, 0, w, h, ox, oy, w * up, h * up);
    this.markDirty(ox, oy, w * up, h * up);
  }

  private pushGhost(f: SpriteFrame) {
    const c = this.ghostPool.pop() ?? document.createElement('canvas');
    if (c.width < f.w || c.height < f.h) {
      c.width = Math.max(c.width, f.w);
      c.height = Math.max(c.height, f.h);
    }
    const g = c.getContext('2d')!;
    g.clearRect(0, 0, c.width, c.height);
    g.drawImage(this.sprite, 0, 0, f.w, f.h, 0, 0, f.w, f.h);
    this.ghosts.push({ canvas: c, ox: f.ox, oy: f.oy, w: f.w, h: f.h, up: f.up, age: 0 });
    if (this.ghosts.length > 6) this.ghostPool.push(this.ghosts.shift()!.canvas);
  }

  // ---------- 特效 ----------

  private markDirty(x: number, y: number, w: number, h: number) {
    this.dirty.push({ x: Math.floor(x) - 2, y: Math.floor(y) - 2, w: Math.ceil(w) + 4, h: Math.ceil(h) + 4 });
  }

  private px(x: number, y: number, s: number, color: string) {
    const X = Math.round(x - s / 2);
    const Y = Math.round(y - s / 2);
    this.ctx.fillStyle = color;
    this.ctx.fillRect(X, Y, s, s);
    this.markDirty(X, Y, s, s);
  }

  private drawParticles(ps: ParticleSystem, up: number) {
    const d = this.dpr;
    for (const p of ps.list) {
      const k = p.life / p.maxLife;
      if (p.kind === 'shock') {
        // 沿表面向两边扩散的冲击线
        const r = (p.radius ?? 80) * (1 - k * k) * d;
        const len = 3;
        for (const s of [-1, 1]) {
          for (let i = 0; i < len; i++) {
            const off = r + i * up;
            this.px(p.x * d + (p.tx ?? 1) * off * s, p.y * d + (p.ty ?? 0) * off * s - up / 2, up, p.color);
          }
        }
        continue;
      }
      if (p.kind === 'zzz') {
        // Z 越飘越大，左右晃着往上走，快没了的时候变细一号
        const u = Math.max(1, Math.round(up * (k > 0.7 ? 1 : k > 0.15 ? p.size : 1)));
        const x0 = Math.round((p.x + Math.sin(p.life * 3.2) * 5) * d - 2 * u);
        const y0 = Math.round(p.y * d - 2 * u);
        this.ctx.fillStyle = p.color;
        ZED.forEach((row, j) => [...row].forEach((ch, i) => {
          if (ch === '#') this.ctx.fillRect(x0 + i * u, y0 + j * u, u, u);
        }));
        this.markDirty(x0, y0, 4 * u, 4 * u);
        continue;
      }
      if (p.kind === 'heart' || p.kind === 'note') {
        // 像素小爱心/音符，快消失时缩小一号
        const art = p.kind === 'heart' ? HEART : NOTE;
        const u = Math.max(1, Math.round(up * (k > 0.35 ? 1.5 : 1)));
        const x0 = Math.round(p.x * d - 2.5 * u);
        const y0 = Math.round(p.y * d - (art.length / 2) * u);
        this.ctx.fillStyle = p.color;
        for (let j = 0; j < art.length; j++) {
          for (let i = 0; i < art[j].length; i++) {
            if (art[j][i] === '#') this.ctx.fillRect(x0 + i * u, y0 + j * u, u, u);
          }
        }
        this.markDirty(x0, y0, 5 * u, art.length * u);
        continue;
      }
      // 像素风：不做透明渐隐，用"缩小一格一格"表现消散
      const cells = Math.max(1, Math.round(p.size * (0.4 + 0.6 * k)));
      this.px(p.x * d, p.y * d, cells * up, p.color);
    }
  }

  private drawStars(pet: Pet, f: SpriteFrame, skin: Skin) {
    const [gw, gh] = skin.grid;
    const t = pet.t;
    for (let i = 0; i < 3; i++) {
      const a = t * 5 + (i * Math.PI * 2) / 3;
      const lx = Math.cos(a) * gw * 0.35;
      const ly = -gh / 2 - 2 + Math.sin(a) * 0.8;
      const p = apply(f.m, lx, ly);
      const u = f.fx;
      this.px(p.x, p.y, u, STAR);
      this.px(p.x - u, p.y, u, STAR);
      this.px(p.x + u, p.y, u, STAR);
      this.px(p.x, p.y - u, u, STAR);
      this.px(p.x, p.y + u, u, STAR);
    }
  }

  private drawEmote(pet: Pet, f: SpriteFrame) {
    const e = pet.emote!;
    const ctx = this.ctx;
    const d = this.dpr;
    const u = f.fx;
    const rise = Math.min(1, e.t / 0.08);
    const cx = Math.round((pet.pos.x + pet.visOffset.x) * d);
    const bottom = Math.round(
      (pet.pos.y + pet.visOffset.y - headRoom(pet, f)) * d - u * (2 + 2 * rise),
    );
    // 感叹号：2 格宽，竖条 4 格 + 空 1 格 + 点 1 格，深色描边
    const cells: [number, number][] = [];
    for (let y = 0; y < 4; y++) cells.push([0, y], [1, y]);
    cells.push([0, 5], [1, 5]);
    const x0 = cx - u;
    const y0 = bottom - 6 * u;
    const o = Math.max(1, Math.round(u / 2));
    ctx.fillStyle = INK;
    for (const [x, y] of cells) ctx.fillRect(x0 + x * u - o, y0 + y * u - o, u + 2 * o, u + 2 * o);
    ctx.fillStyle = STAR;
    for (const [x, y] of cells) ctx.fillRect(x0 + x * u, y0 + y * u, u, u);
    this.markDirty(x0 - o, y0 - o, 2 * u + 2 * o, 6 * u + 2 * o);
  }

  /**
   * 魔法激光：从杖尖射到 beamEnd，0.1 秒射出去，最后 0.25 秒变细消失。
   * 粗细沿着光束一鼓一鼓地往前涌，旁边蹦亮点；杖尖先炸一圈光芒，打中的地方先一大团白光，
   * 之后一圈一圈往外扩的冲击环。都按特效像素一格一格画，斜着射也是像素台阶。
   */
  private drawBeam(pet: Pet, f: SpriteFrame, skin: Skin) {
    const end = pet.beamEnd!;
    const d = this.dpr;
    const u = f.fx;
    const ctx = this.ctx;
    const [gw, gh] = skin.grid;
    const g = wandGeom(skin.grid, pet.dir, pet.aim, wandLift(pet.modeTime));
    const a = apply(f.m, g.tx / 3 - gw / 2, g.ty / 3 - gh / 2);
    const since = pet.modeTime - MAGIC_FIRE;
    const grow = clamp(since / MAGIC_GROW, 0, 1);
    const fade = clamp((MAGIC_FIRE_END - pet.modeTime) / 0.25, 0, 1);
    const flick = Math.floor(pet.t * 24) % 2;
    const ex = end.x * d;
    const ey = end.y * d;
    const bx = a.x + (ex - a.x) * grow;
    const by = a.y + (ey - a.y) * grow;
    const len = Math.hypot(bx - a.x, by - a.y);
    const n = Math.max(1, Math.ceil(len / u));
    // 垂直于光束的方向：亮点往两边蹦
    const nx = len > 0 ? -(by - a.y) / len : 0;
    const ny = len > 0 ? (bx - a.x) / len : 1;
    const snap = (v: number) => Math.round(v / u) * u;
    let x0 = Math.min(a.x, bx);
    let y0 = Math.min(a.y, by);
    let x1 = Math.max(a.x, bx);
    let y1 = Math.max(a.y, by);
    const growBox = (x: number, y: number, r: number) => {
      x0 = Math.min(x0, x - r);
      y0 = Math.min(y0, y - r);
      x1 = Math.max(x1, x + r);
      y1 = Math.max(y1, y + r);
    };
    const dot = (x: number, y: number, s: number) => ctx.fillRect(snap(x) - s / 2, snap(y) - s / 2, s, s);
    /** 实心像素圆 */
    const disk = (cx: number, cy: number, r: number, color: string) => {
      ctx.fillStyle = color;
      const k = Math.ceil(r / u);
      for (let j = -k; j <= k; j++) {
        const w = Math.floor(Math.sqrt(Math.max(0, k * k - j * j)));
        ctx.fillRect(snap(cx) - w * u - u / 2, snap(cy) + j * u - u / 2, (2 * w + 1) * u, u);
      }
      growBox(cx, cy, (k + 1) * u);
    };

    // 光束：每层粗细沿着光束一鼓一鼓地往前涌
    BEAM.forEach((color, layer) => {
      const base = BEAM_W[layer] * (layer === BEAM.length - 1 ? Math.min(1, fade * 2) : fade);
      if (base < 0.5) return;
      ctx.fillStyle = color;
      for (let i = 0; i <= n; i++) {
        const surge = layer === BEAM.length - 1 ? 1 : 1 + 0.3 * Math.sin(i * 0.45 - pet.t * 50) + 0.1 * flick;
        const s = Math.max(1, Math.round(base * surge)) * u;
        dot(a.x + ((bx - a.x) * i) / n, a.y + ((by - a.y) * i) / n, s);
      }
    });
    const halfW = (BEAM_W[0] * 1.4 * u) / 2;
    growBox(a.x, a.y, halfW);
    growBox(bx, by, halfW);

    // 光束两边蹦的亮点：每帧换一批
    const frame = Math.floor(pet.t * 30);
    for (let i = 0; i < n; i += 5) {
      const h = Math.imul(i * 2654435761 ^ frame * 40503, 2246822519) >>> 0;
      if (h % 3) continue;
      const side = (h & 8 ? 1 : -1) * (halfW + ((h >>> 4) % 4) * u);
      ctx.fillStyle = GLINT[(h >>> 8) & 1];
      dot(a.x + ((bx - a.x) * i) / n + nx * side, a.y + ((by - a.y) * i) / n + ny * side, u);
    }
    growBox(a.x, a.y, halfW + 4 * u);
    growBox(bx, by, halfW + 4 * u);

    // 杖尖：刚开火炸出一圈八道光芒，之后一直亮着一团
    if (since < 0.18) {
      const k = 1 - since / 0.18;
      const r = (4 + 12 * k) * u;
      ctx.fillStyle = BEAM[3];
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2;
        for (let s = u; s <= r; s += u) dot(a.x + Math.cos(ang) * s, a.y + Math.sin(ang) * s, i % 2 ? u : 2 * u);
      }
      growBox(a.x, a.y, r + 2 * u);
    }
    disk(a.x, a.y, (3 + flick) * u * Math.max(0.4, fade), BEAM[2]);
    disk(a.x, a.y, 1.5 * u * Math.max(0.4, fade), BEAM[3]);

    if (grow < 1 || fade <= 0) {
      this.markDirty(x0, y0, x1 - x0, y1 - y0);
      return;
    }
    const hit = since - MAGIC_GROW;
    // 刚打中：一大团白光，0.15 秒缩回去
    if (hit < 0.15) {
      const k = 1 - hit / 0.15;
      disk(bx, by, (6 + 10 * k) * u, BEAM[1]);
      disk(bx, by, (4 + 8 * k) * u, BEAM[3]);
    }
    // 一圈一圈往外扩的冲击环
    for (let ring = 0; ring < 3; ring++) {
      const ph = (hit * 3.5 + ring / 3) % 1;
      if (ph > 0.85) continue;
      const r = (3 + ph * 18) * u * (0.5 + 0.5 * fade);
      ctx.fillStyle = BEAM[3 - Math.min(3, Math.floor(ph * 4))];
      const steps = Math.max(8, Math.ceil((2 * Math.PI * r) / u));
      for (let i = 0; i < steps; i++) {
        const ang = (i / steps) * Math.PI * 2;
        dot(bx + Math.cos(ang) * r, by + Math.sin(ang) * r, u);
      }
      growBox(bx, by, r + 2 * u);
    }
    // 打中的地方：一团亮光 + 十字闪光
    disk(bx, by, (3 + flick * 2) * u * fade, BEAM[2]);
    const r = (flick ? 6 : 4) * u * fade;
    ctx.fillStyle = BEAM[3];
    ctx.fillRect(snap(bx) - r - u / 2, snap(by) - u / 2, 2 * r + u, u);
    ctx.fillRect(snap(bx) - u / 2, snap(by) - r - u / 2, u, 2 * r + u);
    disk(bx, by, 1.5 * u, BEAM[3]);
    this.markDirty(x0, y0, x1 - x0, y1 - y0);
  }

  /** 思考中：头顶三个点，像聊天软件的"对方正在输入"一样轮流亮 */
  private drawThink(pet: Pet, f: SpriteFrame) {
    const ctx = this.ctx;
    const d = this.dpr;
    const u = f.fx;
    const [cx, y, lit] = thinkDots(pet, f, d);
    const o = Math.max(1, Math.round(u / 2));
    for (let i = 0; i < 3; i++) {
      const x = cx + (i - 1) * 3 * u - Math.round(u / 2);
      const yy = y - (i === lit ? u : 0);
      ctx.fillStyle = INK;
      ctx.fillRect(x - o, yy - o, u + 2 * o, u + 2 * o);
      ctx.fillStyle = i === lit ? '#ffffff' : '#c9ccd3';
      ctx.fillRect(x, yy, u, u);
      this.markDirty(x - o, yy - o, u + 2 * o, u + 2 * o + u);
    }
  }

  private drawDebug(pet: Pet, T: Tuning) {
    const ctx = this.ctx;
    const d = this.dpr;
    const cx = pet.pos.x * d;
    const cy = pet.pos.y * d;
    ctx.lineWidth = Math.max(1, d);
    if (T.showHitbox) {
      // 正在输入的输入框：紫色
      const z = pet.inputZone;
      if (z) {
        ctx.strokeStyle = '#a855f7';
        ctx.strokeRect(z.left * d, z.top * d, (z.right - z.left) * d, (z.bottom - z.top) * d);
        this.markDirty(z.left * d - 2, z.top * d - 2, (z.right - z.left) * d + 4, (z.bottom - z.top) * d + 4);
      }
      // 屏幕边框（多块屏幕拼出来的）：青色；正贴着的那段加粗
      for (const g of pet.world.segs) {
        const on = g === pet.seg;
        const t = Math.max(1, Math.round((on ? 3 : 1.5) * d));
        const horizontal = g.side === 'floor' || g.side === 'ceiling';
        // 画在屏幕里侧，不然贴边的线画到屏幕外面去了
        const inward = g.side === 'floor' || g.side === 'right' ? -t : 0;
        const [x, y, w, h] = horizontal
          ? [g.a * d, g.c * d + inward, (g.b - g.a) * d, t]
          : [g.c * d + inward, g.a * d, t, (g.b - g.a) * d];
        ctx.fillStyle = on ? '#06b6d4' : 'rgba(6, 182, 212, 0.7)';
        ctx.fillRect(x, y, w, h);
        this.markDirty(x, y, w, h);
      }
      // 可站的窗口顶边：绿色；脚下那段：橙色
      for (const p of pet.platforms) {
        const on = pet.support !== null && pet.support.id === p.id && pet.pos.x >= p.x0 && pet.pos.x <= p.x1;
        ctx.fillStyle = on ? '#f97316' : '#22c55e';
        const h = Math.max(2, Math.round(2 * d));
        ctx.fillRect(p.x0 * d, p.y * d - h, (p.x1 - p.x0) * d, h);
        this.markDirty(p.x0 * d, p.y * d - h, (p.x1 - p.x0) * d, h);
      }
      const c = Math.abs(Math.cos(pet.rot));
      const s = Math.abs(Math.sin(pet.rot));
      const ex = (c * pet.halfW + s * pet.halfH) * d;
      const ey = (s * pet.halfW + c * pet.halfH) * d;
      ctx.strokeStyle = '#22c55e';
      ctx.strokeRect(cx - ex, cy - ey, ex * 2, ey * 2);
      this.markDirty(cx - ex - 2, cy - ey - 2, ex * 2 + 4, ey * 2 + 4);
      const o = this.frame?.opaque;
      if (o) {
        const pad = T.hitPadding * d;
        ctx.strokeStyle = '#3b82f6';
        ctx.strokeRect(o.x0 - pad, o.y0 - pad, o.x1 - o.x0 + pad * 2, o.y1 - o.y0 + pad * 2);
        this.markDirty(o.x0 - pad - 2, o.y0 - pad - 2, o.x1 - o.x0 + pad * 2 + 4, o.y1 - o.y0 + pad * 2 + 4);
      }
      const label = `${pet.mode}${pet.grounded ? '@' + pet.side : ''} ${Math.round(Math.hypot(pet.vel.x, pet.vel.y))}`;
      ctx.font = `${Math.round(12 * d)}px ui-monospace, monospace`;
      const tw = ctx.measureText(label).width;
      const tx = cx - tw / 2;
      const ty = cy - ey - 8 * d;
      ctx.fillStyle = 'rgba(0,0,0,0.7)';
      ctx.fillRect(tx - 4 * d, ty - 13 * d, tw + 8 * d, 17 * d);
      ctx.fillStyle = '#fff';
      ctx.fillText(label, tx, ty);
      this.markDirty(tx - 4 * d, ty - 13 * d, tw + 8 * d, 17 * d);
    }
    if (T.showVelocity) {
      const vx = pet.vel.x * 0.1 * d;
      const vy = pet.vel.y * 0.1 * d;
      ctx.strokeStyle = '#ef4444';
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + vx, cy + vy);
      ctx.stroke();
      this.markDirty(Math.min(cx, cx + vx), Math.min(cy, cy + vy), Math.abs(vx), Math.abs(vy));
    }
  }
}
