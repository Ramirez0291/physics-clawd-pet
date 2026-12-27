import { type Affine, approach, clamp, lerp, mul, rotate, scale, translate, wrapAngle } from '../engine/math';
import type { Pet } from '../engine/pet';
import type { Pose } from '../engine/pose';
import type { SdfShape } from '../skin/types';
import { CLOUD_INK, STAR_INK, createField } from './sdf';

function smoothstep(e0: number, e1: number, x: number) {
  const u = clamp((x - e0) / (e1 - e0), 0, 1);
  return u * u * (3 - 2 * u);
}

/** 非对称脉冲：快闭慢睁，让眨眼更像活物而不是机械开关。 */
function asymPulse(t: number, start: number, holdEnd: number, end: number, closeEdge: number) {
  if (t <= start || t >= end) return 0;
  if (t < start + closeEdge) return smoothstep(start, start + closeEdge, t);
  if (t <= holdEnd) return 1;
  return 1 - smoothstep(holdEnd, end, t);
}

function pulse(t: number, start: number, end: number, edge: number) {
  const u = clamp(Math.min(t - start, end - t) / edge, 0, 1);
  return u * u * (3 - 2 * u);
}

interface SpringState {
  p: number;
  v: number;
}

/** 原地推进轻量二阶弹簧：帧率无关的微过冲回弹，零临时对象分配。 */
function stepSpring(s: SpringState, target: number, omega: number, zeta: number, dt: number): number {
  const steps = Math.max(1, Math.ceil(dt * 120));
  const h = dt / steps;
  for (let i = 0; i < steps; i++) {
    s.v += (omega * omega * (target - s.p) - 2 * zeta * omega * s.v) * h;
    s.p += s.v * h;
  }
  return s.p;
}

/** 四角星变形中段的柔和果冻膨胀倍率，渲染器与包围盒共用。 */
export function starPop(morph: number) {
  return 1 + 0.035 * Math.sin(Math.PI * clamp(morph, 0, 1));
}

// 连续的表情参数。Gemini 四角星走 Muse 软萌潮玩路线，Codex 终端云走 Grok Bot / dots 极简潮酷路线。
export function iconTarget(pet: Pet, pose: Pose, shape: SdfShape) {
  const cloud = shape === 'cloud';
  const t = pet.t + (cloud ? 0 : 1.31);
  const idle = pet.mode === 'idle' && pose.face === 'smile';
  const thinking = pet.mode === 'think' || (pet.mode === 'ponder' && pose.face === 'focus')
    || (idle && pet.agentMood === 'thinking');
  const typing = pet.mode === 'laptop' || pet.mode === 'write';
  const look = pose.gaze ?? { x: 0, y: 0 };

  let x = look.x;
  let y = look.y;
  let left = 1;
  let right = 1;
  let arc = 0;
  let smile = cloud ? 0.056 : 0.078;
  let mouth = 0;
  let tilt = 0;
  let blush = cloud ? 0 : 0.36;
  let flatTop = 0;
  let eyeWide = 0;
  let mouthShift = 0;
  let mouthScale = 1;
  let tongue = 0;

  if (thinking) {
    // 灵动思考：双眼协同看斜上方 + 轻柔半眯，嘴移向同侧缩成小巧一笔（不透明纯墨色，绝不发灰）
    x = Math.tanh(Math.sin(t * 2.0) * 3.4) * 0.82;
    y = -0.82;
    tilt = x * 0.13;
    left = x > 0 ? 1.0 : 0.90;
    right = x > 0 ? 0.90 : 1.0;
    flatTop = cloud ? 0.44 : 0.14;
    smile = 0.012;
    mouthShift = x * 0.72;
    mouthScale = cloud ? 0.68 : 0.78;
    blush = cloud ? 0 : 0.24;
  } else if (idle) {
    // 光标静止时偶尔轻快地左右环顾，再自然看回光标
    const scan = pulse(t % 8, 1.1, 2.7, 0.14);
    x = lerp(x, t % 8 < 1.85 ? -0.92 : 0.92, scan);
    y = lerp(y, -0.18, scan);
    tilt = x * 0.085;
  } else {
    switch (pose.face) {
      case 'happy':
        left = right = 0;
        arc = 1;
        smile = 0.115;
        mouth = 0.125;
        tongue = 1;
        x *= 0.28;
        y = -0.12;
        tilt = Math.sin(t * 6.5) * 0.11;
        blush = cloud ? 0 : 0.9;
        break;
      case 'surprised':
        // 惊讶：眼睛变圆润饱满，小巧可爱的 o 嘴
        left = right = 1.08;
        eyeWide = 1;
        smile = 0;
        mouth = 0.12;
        blush = cloud ? 0 : 0.16;
        break;
      case 'focus':
        // 专注：Codex 用 Grok Bot 招牌圆角平顶酷眼 + 干脆小短线；Gemini 保持大眼温柔半眯
        left = right = 0.96;
        flatTop = cloud ? 0.62 : 0.34;
        smile = 0.008;
        mouthScale = cloud ? 0.72 : 0.84;
        blush = cloud ? 0 : 0.2;
        break;
      case 'smug':
        left = 0;
        right = 0.98;
        arc = 1;
        flatTop = cloud ? 0.46 : 0.18;
        smile = 0.092;
        mouthShift = 0.55;
        tilt = -0.11;
        blush = cloud ? 0 : 0.58;
        break;
      case 'sleep':
      case 'yawn':
        left = pose.openEye === -1 ? 0.92 : 0;
        right = pose.openEye === 1 ? 0.92 : 0;
        arc = -0.88;
        smile = 0;
        x *= 0.35;
        y = 0.40;
        tilt = 0.08;
        mouth = pose.face === 'yawn' ? 0.145 : 0.030 + 0.015 * Math.sin(t * 1.85);
        tongue = pose.face === 'yawn' ? 0.65 : 0;
        blush = cloud ? 0 : 0.24;
        break;
      case 'eat':
        left = right = 0.96;
        mouth = 0.12;
        smile = 0.025;
        tongue = 0.55;
        x = 0;
        y = 0.22;
        blush = cloud ? 0 : 0.52;
        break;
      case 'cry':
      case 'wince':
        left = right = 0;
        arc = -1;
        smile = -0.072;
        blush = cloud ? 0 : 0.45;
        break;
    }
  }

  if (pet.mode === 'sleep' && pet.modeTime < 0.9) {
    left = right = 0.46 + 0.38 * Math.cos(pet.modeTime * 14);
    flatTop = 0.42;
    y = 0.30;
  }

  // 待机先露出终端提示符，再展开成眼睛左右瞧。工作时保持提示符。
  const terminal = cloud && (typing || (idle && !thinking && (t % 8 < 0.55 || t % 8 > 3.6))) ? 1 : 0;
  const morph = !cloud && (pet.mode === 'petted' || (typing && pet.agentMood === 'working')
    || (idle && !thinking && t % 12 > 7.6 && t % 12 < 9.9)) ? 1 : 0;

  return {
    x,
    y,
    left,
    right,
    arc,
    smile,
    mouth,
    tilt,
    terminal,
    morph,
    blush,
    flatTop,
    eyeWide,
    mouthShift,
    mouthScale,
    tongue,
  };
}

type Face = ReturnType<typeof iconTarget>;

const SMOOTH_KEYS: readonly (keyof Face)[] = [
  'left', 'right', 'arc', 'smile', 'mouth', 'terminal', 'morph',
  'blush', 'flatTop', 'eyeWide', 'mouthShift', 'mouthScale', 'tongue',
];

export class IconAnimator {
  private previous?: Face;
  private sx: SpringState = { p: 0, v: 0 };
  private sy: SpringState = { p: 0, v: 0 };
  private stilt: SpringState = { p: 0, v: 0 };
  private smx: SpringState = { p: 0, v: 0 };
  private smy: SpringState = { p: 0, v: 0 };
  private time = 0;
  private rotation = 0;

  sample(pet: Pet, pose: Pose, shape: SdfShape) {
    const target = iconTarget(pet, pose, shape);
    const face: Face = { ...target };
    const dt = pet.t - this.time;
    const previous = dt >= 0 && dt < 0.5 ? this.previous : undefined;

    if (previous) {
      // 视线与歪头走微欠阻尼弹簧：切换时有轻微回弹与呼吸感
      face.x = stepSpring(this.sx, target.x, 19, 0.72, dt);
      face.y = stepSpring(this.sy, target.y, 19, 0.74, dt);
      face.tilt = stepSpring(this.stilt, target.tilt, 15, 0.7, dt);
      // 嘴巴视差滞后跟随（Follow-through），比眼睛晚 ~40ms 到位
      stepSpring(this.smx, face.x, 13.5, 0.78, dt);
      stepSpring(this.smy, face.y, 13.5, 0.78, dt);

      for (const key of SMOOTH_KEYS) {
        const rate = key === 'morph' ? 7.5 : key === 'terminal' ? 11 : key === 'blush' ? 9 : 20;
        face[key] = lerp(previous[key], target[key], approach(rate, dt));
      }
    } else {
      this.sx = { p: face.x, v: 0 };
      this.sy = { p: face.y, v: 0 };
      this.stilt = { p: face.tilt, v: 0 };
      this.smx = { p: face.x, v: 0 };
      this.smy = { p: face.y, v: 0 };
    }

    this.previous = face;
    this.time = pet.t;

    const t = pet.t + (shape === 'star' ? 1.31 : 0);
    // 非对称快闭慢睁眨眼（保证单眨与双连眨自然，同时兼容测试节拍 0.78 / 0.96 / 1.11）
    const blink = Math.max(
      asymPulse(t % 3.65, 0.69, 0.79, 0.91, 0.05),
      asymPulse(t % 10.95, 1.03, 1.12, 1.24, 0.05),
    );
    const cursor = pet.mode === 'laptop' || pet.mode === 'write'
      ? 1 - 0.85 * pulse(t % 1, 0.55, 0.98, 0.06) : 1;

    // 变身期间不再跨 ±π 折返，直接非周期收束回正，避免思考自转切拱形时单帧跳变。
    const angle = shape === 'star' ? wrapAngle(pose.torso.rot) * (1 - face.morph) : 0;
    const limit = Math.PI * (1 - face.morph);
    if (!previous) {
      this.rotation = clamp(angle, -limit, limit);
    } else if (face.morph > 0.01) {
      this.rotation = clamp(lerp(this.rotation, angle, approach(16, dt)), -limit, limit);
    } else {
      this.rotation = wrapAngle(this.rotation + wrapAngle(angle - this.rotation) * approach(16, dt));
    }

    return {
      ...face,
      mx: this.smx.p,
      my: this.smy.p,
      blink,
      cursor,
      rotation: this.rotation,
    };
  }
}

export type IconFrame = ReturnType<IconAnimator['sample']>;

/** 静止的两个轮廓用大图；变形中间态一闪而过，用小图就够 */
const STILL_SIZE = 320;
const MORPH_SIZE = 160;
/**
 * 每个轮廓每一级变形的贴图，算过一次就留着：在 WebKit 里算一张大图要 10 毫秒左右，而同一段变形每十几秒就播一遍。
 * 全部留下也只有 63 张小图（约 6 MB）。
 */
const textures = new Map<string, HTMLCanvasElement>();
const fields = new Map<string, { field: ReturnType<typeof createField>; image: ImageData }>();
function texture(shape: SdfShape, morph: number) {
  const step = morphStep(morph);
  const key = `${shape},${step}`;
  const cached = textures.get(key);
  if (cached) return cached;
  const size = step === 0 || step === 1 ? STILL_SIZE : MORPH_SIZE;
  let source = fields.get(`${shape},${size}`);
  if (!source) {
    const field = createField(shape, size);
    source = { field, image: new ImageData(field(0), size, size) };
    fields.set(`${shape},${size}`, source);
  }
  source.field(step);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  canvas.getContext('2d')!.putImageData(source.image, 0, 0);
  textures.set(key, canvas);
  return canvas;
}

/** 变形量化到 64 级：同一级的身体画出来一模一样 */
export function morphStep(morph: number) {
  const m = clamp(morph, 0, 1);
  return m < 0.005 ? 0 : m > 0.995 ? 1 : Math.round(m * 64) / 64;
}

// 按画布上下文缓存单位透明度腮红渐变，绘制时仅调 globalAlpha，彻底消除逐帧分配。
const blushGradients = new WeakMap<CanvasRenderingContext2D, CanvasGradient>();
function getBlushGradient(g: CanvasRenderingContext2D) {
  let grad = blushGradients.get(g);
  if (!grad) {
    grad = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    grad.addColorStop(0, 'rgba(255, 86, 136, 0.70)');
    grad.addColorStop(0.60, 'rgba(255, 114, 156, 0.34)');
    grad.addColorStop(1, 'rgba(255, 114, 156, 0)');
    blushGradients.set(g, grad);
  }
  return grad;
}

/** 构造圆角半盖胶囊路径：底部饱满圆弧，顶部随 flatTop 平滑变为带圆角的平顶眼睑（无生硬 90° 尖角）。 */
function traceCapsule(g: CanvasRenderingContext2D, rx: number, ry: number, flatTop: number) {
  const topY = lerp(-ry, -ry * 0.20, flatTop);
  const botY = ry;
  const h = botY - topY;
  const rBot = Math.min(rx, h * 0.55);
  const rTop = Math.min(rx, lerp(rBot, rx * 0.38, flatTop), h * 0.45);
  g.beginPath();
  g.moveTo(-rx + rTop, topY);
  g.lineTo(rx - rTop, topY);
  g.quadraticCurveTo(rx, topY, rx, topY + rTop);
  g.lineTo(rx, botY - rBot);
  g.quadraticCurveTo(rx, botY, rx - rBot, botY);
  g.lineTo(-rx + rBot, botY);
  g.quadraticCurveTo(-rx, botY, -rx, botY - rBot);
  g.lineTo(-rx, topY + rTop);
  g.quadraticCurveTo(-rx, topY, -rx + rTop, topY);
  g.closePath();
  return topY;
}

/** 绘制圆润饱满的胶囊眼；支持圆角平顶上眼睑与 Muse 眼神高光点。 */
function drawOpenEye(
  g: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  flatTop: number,
  ink: string,
  highlight: number,
) {
  g.save();
  g.translate(cx, cy);
  g.fillStyle = ink;
  const topY = flatTop > 0.02 ? traceCapsule(g, rx, ry, flatTop) : (() => {
    const r = Math.min(rx, ry);
    g.beginPath();
    if (ry > rx * 1.03) {
      const straight = ry - rx;
      g.arc(0, -straight, r, Math.PI, 0, false);
      g.arc(0, straight, r, 0, Math.PI, false);
      g.closePath();
    } else {
      g.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    }
    return -ry;
  })();
  g.fill();

  // Muse 风格极克制单点眼神高光（只在星星睁眼时出现，贴合上眼睑内侧保持灵气）
  if (highlight > 0.04) {
    const visH = ry - topY;
    const hr = Math.min(rx, visH * 0.5) * 0.34;
    const hy = topY + visH * 0.32;
    g.globalAlpha *= highlight;
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.arc(-rx * 0.26, hy, hr, 0, Math.PI * 2);
    g.fill();
  }
  g.restore();
}

/** 单段三次贝塞尔圆弧闭眼：彻底消除两段二次曲线的中间折痕。 */
function drawClosedEye(
  g: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  halfW: number,
  bend: number,
  lineWidth: number,
  ink: string,
) {
  g.save();
  g.strokeStyle = ink;
  g.lineWidth = lineWidth;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const yEnd = cy - bend * 0.38;
  const yCtrl = cy + bend * 0.92;
  g.beginPath();
  g.moveTo(cx - halfW, yEnd);
  g.bezierCurveTo(cx - halfW * 0.48, yCtrl, cx + halfW * 0.48, yCtrl, cx + halfW, yEnd);
  g.stroke();
  g.restore();
}

/** 编排好的 Codex >_ 终端符号到眼睛的干脆过渡，起点尺寸与胶囊眼严丝合缝。 */
function drawTerminalMorphEye(
  g: CanvasRenderingContext2D,
  sign: -1 | 1,
  ex: number,
  ey: number,
  open: number,
  k: number,
  cursor: number,
  ink: string,
) {
  const left = sign < 0;
  const m = smoothstep(0.06, 0.94, k);
  // m = 0 时直线半高 0.028 + 两侧圆帽 0.058 = 总高 0.172，与 drawOpenEye 完全一致
  const h = 0.028 * clamp(open, 0.15, 1.15);
  const x0 = lerp(ex, left ? -0.30 : 0.04, m);
  const x1 = lerp(ex, left ? -0.11 : 0.175, m);
  const x2 = lerp(ex, left ? -0.30 : 0.31, m);
  const y0 = lerp(ey - h, left ? -0.175 : 0.155, m);
  const y1 = lerp(ey, left ? 0.0 : 0.155, m);
  const y2 = lerp(ey + h, left ? 0.175 : 0.155, m);
  g.save();
  g.globalAlpha *= left ? 1 : lerp(1, cursor, smoothstep(0.45, 0.95, k));
  g.strokeStyle = ink;
  g.lineWidth = lerp(0.116, 0.088, m);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y1);
  g.lineTo(x2, y2);
  g.stroke();
  g.restore();
}

/** 身体在单位坐标里的摆放：自转，变形中段带一点柔和的果冻膨胀 */
export function bodyPlace(shape: SdfShape, f: IconFrame): Affine {
  return mul(rotate(f.rotation), scale(shape === 'cloud' ? 1 : starPop(f.morph)));
}

/** 身体 SDF 贴图，画满 [-1, 1] */
export function drawIconBody(g: CanvasRenderingContext2D, shape: SdfShape, morph: number) {
  g.imageSmoothingQuality = 'high';
  g.drawImage(texture(shape, morph), -1, -1, 2, 2);
}

/** 脸在单位坐标里的摆放（幼态重心：星星在正中微偏下，拱形靠上圆顶，云朵留出高级呼吸留白）。不跟着身体自转 */
export function facePlace(shape: SdfShape, f: IconFrame): Affine {
  const cloud = shape === 'cloud';
  const gaze = 1 - clamp(f.terminal, 0, 1);
  const baseY = cloud ? 0.0 : -0.015 - f.morph * 0.135;
  const tx = f.x * (cloud ? 0.145 : 0.12) * gaze;
  const ty = f.y * (cloud ? 0.092 : 0.082) * gaze + baseY;
  return mul(translate(tx, ty), mul(rotate(f.tilt * gaze), scale(cloud ? 1.36 : 1.06 + 0.09 * f.morph)));
}

/**
 * 决定脸长什么样的量，折算成"脸上大约挪多远"（单位坐标）。整张脸的平移、歪头在 facePlace 里，不算在内。
 * 开合、腮红这些还会改变深浅，权重给得比实际位移大。
 */
export function faceShape(shape: SdfShape, f: IconFrame): number[] {
  return [
    f.x * 0.06, (f.mx - f.x) * 0.08, (f.my - f.y) * 0.05,
    f.left * (1 - f.blink) * 0.3, f.right * (1 - f.blink) * 0.3,
    f.arc * 0.1, f.smile, f.mouth, f.mouthShift * 0.06, f.mouthScale * 0.1,
    f.blush * 0.3, f.flatTop * 0.3, f.eyeWide * 0.1, f.tongue * 0.3,
    ...(shape === 'cloud' ? [f.terminal, f.cursor] : []),
  ];
}

export function drawIcon(g: CanvasRenderingContext2D, shape: SdfShape, f: IconFrame) {
  // 1. 身体
  g.save();
  const b = bodyPlace(shape, f);
  g.transform(b.a, b.b, b.c, b.d, b.e, b.f);
  drawIconBody(g, shape, f.morph);
  g.restore();

  // 2. 面部基准坐标系
  g.save();
  const p = facePlace(shape, f);
  g.transform(p.a, p.b, p.c, p.d, p.e, p.f);
  drawIconFace(g, shape, f);
  g.restore();
}

/** 五官，画在 facePlace 的坐标系里 */
export function drawIconFace(g: CanvasRenderingContext2D, shape: SdfShape, f: IconFrame) {
  const cloud = shape === 'cloud';
  const ink = cloud ? CLOUD_INK : STAR_INK;
  const k = clamp(f.terminal, 0, 1);
  const gaze = 1 - k;

  // 3. Muse 风格微腮红（仅 Gemini 四角星，平时暖柔微红，摸头/开心时甜美绽放）
  if (!cloud && f.blush > 0.02) {
    const blushA = clamp(f.blush, 0, 1);
    const gx = f.x * gaze;
    const grad = getBlushGradient(g);
    for (const sign of [-1, 1] as const) {
      const depth = sign * gx;
      const bx = sign * 0.308 * (1 + 0.04 * depth);
      const by = 0.072 + 0.015 * gx * gx;
      const rx = (0.092 + 0.024 * blushA) * (1 - 0.12 * Math.max(0, -depth));
      const ry = 0.055 + 0.012 * blushA;
      g.save();
      g.globalAlpha *= blushA;
      g.translate(bx, by);
      g.scale(rx, ry);
      g.fillStyle = grad;
      g.beginPath();
      g.arc(0, 0, 1, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
  }

  // 4. 双眼（宽眼距幼态排版 + 2.5D 球面透视压缩 + 统一视觉线宽）
  const gx = f.x * gaze;
  const eyeSpacing = cloud ? 0.215 : 0.222;
  const baseEyeY = cloud ? -0.022 : -0.026;
  const eyeRx0 = 0.058;
  const eyeRy0 = cloud ? 0.086 : 0.075;
  const closedLw = cloud ? 0.066 : 0.062;

  for (const sign of [-1, 1] as const) {
    const left = sign < 0;
    const rawOpen = left ? f.left : f.right;
    const open = Math.max(0, rawOpen * (1 - f.blink));
    const depth = sign * gx;
    const ex = sign * eyeSpacing * (1 + 0.055 * depth);
    const ey = baseEyeY + 0.018 * gx * gx;
    const perspX = 1 + 0.04 * depth - 0.14 * Math.max(0, -depth);

    if (cloud && k > 0.02) {
      drawTerminalMorphEye(g, sign, ex, ey, open, k, f.cursor, ink);
      continue;
    }

    if (open > 0.24) {
      const squeeze = smoothstep(0.9, 0.24, open);
      const wideBoost = 1 + 0.18 * f.eyeWide;
      const rx = eyeRx0 * perspX * wideBoost * (1 + 0.14 * squeeze);
      // 最低半高对齐闭眼线宽的一半，眨眼交接无粗细跳变
      const ry = Math.max(closedLw * 0.5, eyeRy0 * clamp(open, 0.24, 1.12) * (1 + 0.05 * f.eyeWide));
      const flat = f.flatTop * clamp((open - 0.35) / 0.5, 0, 1);
      const highlight = !cloud ? smoothstep(0.45, 0.85, open) * (1 - f.flatTop * 0.15) : 0;
      drawOpenEye(g, ex, ey, rx, ry, flat, ink, highlight);
    } else {
      const closeMix = smoothstep(0.24, 0.0, open);
      const effectiveArc = Math.abs(f.arc) > 0.05 ? f.arc : -0.26;
      const halfW = (cloud ? 0.074 : 0.076) * perspX * (0.9 + 0.1 * closeMix);
      const bend = -effectiveArc * (cloud ? 0.064 : 0.068) * (0.65 + 0.35 * closeMix);
      drawClosedEye(g, ex, ey + (effectiveArc > 0 ? 0.012 : 0.008), halfW, bend, closedLw, ink);
    }
  }

  // 5. 嘴巴（高嘴位紧凑排版 + 视差滞后跟随 + 纯墨色利落收放）
  const termMouth = 1 - smoothstep(0.0, 0.26, k);
  if (termMouth > 0.02) {
    const lagX = (f.mx - f.x) * (cloud ? 0.08 : 0.07) * gaze;
    const lagY = (f.my - f.y) * (cloud ? 0.05 : 0.045) * gaze;
    const mx = lagX + f.mouthShift * 0.046;
    const my = (cloud ? 0.082 : 0.066) + lagY;

    g.save();
    g.translate(mx, my);
    const mPop = 0.55 + 0.45 * termMouth;
    g.scale(mPop, mPop);
    g.globalAlpha *= smoothstep(0.0, 0.6, termMouth);
    g.lineCap = 'round';
    g.lineJoin = 'round';

    if (f.mouth > 0.025) {
      const happyOpen = smoothstep(0.02, 0.09, f.smile);
      if (happyOpen > 0.35) {
        // 开心大笑 D 形嘴：平缓柔和上唇 + 饱满圆弧下唇 + 内置小舌头层次
        const hw = lerp(0.052, cloud ? 0.096 : 0.104, happyOpen);
        const depth = clamp(f.mouth * 1.05, 0.04, 0.15);
        const topDip = -0.01 * happyOpen;
        g.beginPath();
        g.moveTo(-hw, topDip);
        g.quadraticCurveTo(0, topDip + 0.012, hw, topDip);
        g.bezierCurveTo(hw * 0.96, depth * 1.12, -hw * 0.96, depth * 1.12, -hw, topDip);
        g.closePath();
        g.fillStyle = ink;
        g.fill();

        if (f.tongue > 0.08) {
          g.save();
          g.clip();
          g.fillStyle = cloud ? '#4a5060' : '#ff7e9e';
          g.globalAlpha *= clamp(f.tongue, 0, 1);
          g.beginPath();
          g.ellipse(0, depth * 0.88, hw * 0.72, depth * 0.56, 0, 0, Math.PI * 2);
          g.fill();
          g.restore();
        }
      } else {
        // 惊讶 / 呼吸 / 打哈欠：连续平滑过渡的圆润 o 嘴，无阈值突变
        const wide = smoothstep(0.045, 0.095, f.mouth);
        const rx = lerp(0.028 + f.mouth * 0.42, 0.036 + f.mouth * 0.19, wide);
        const ry = lerp(0.018 + f.mouth * 0.32, 0.038 + f.mouth * 0.26, wide);
        g.beginPath();
        g.ellipse(0, ry * 0.28, rx, ry, 0, 0, Math.PI * 2);
        g.fillStyle = ink;
        g.fill();

        if (f.tongue > 0.1 && ry > 0.052) {
          g.save();
          g.clip();
          g.fillStyle = cloud ? '#4a5060' : '#ff7e9e';
          g.globalAlpha *= clamp(f.tongue, 0, 1);
          g.beginPath();
          g.ellipse(0, ry * 0.92, rx * 0.82, ry * 0.55, 0, 0, Math.PI * 2);
          g.fill();
          g.restore();
        }
      }
    } else {
      // 柔和微笑 / 思考微笔 / 撇嘴：保持 100% 纯墨色对比，用长度与弧度表达情绪
      const absSmile = Math.abs(f.smile);
      const baseW = lerp(cloud ? 0.038 : 0.042, cloud ? 0.064 : 0.074, clamp(absSmile * 14, 0, 1));
      const hw = baseW * clamp(f.mouthScale, 0.5, 1.1);
      const sag = f.smile * 0.60;
      const yEnd = -sag * 0.32;
      const yCtrl = sag * 0.84;
      const asym = f.mouthShift * 0.016;
      g.strokeStyle = ink;
      g.lineWidth = cloud ? 0.046 : 0.045;
      g.beginPath();
      g.moveTo(-hw, yEnd + asym);
      g.bezierCurveTo(-hw * 0.45, yCtrl, hw * 0.45, yCtrl, hw, yEnd - asym);
      g.stroke();
    }

    g.restore();
  }
}
