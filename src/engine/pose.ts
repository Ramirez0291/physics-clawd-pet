// 程序化动作：根据宠物状态给每个部件算偏移/缩放。
// 只依赖部件角色（body/eye/arm/leg），换皮肤不用改这里。

import { type Expression, type Skin, type MotionName, type SkinCategory, parseHex } from '../skin/types';
import { adaptHumanoidPose } from './humanoid';
import { type Affine, type Vec2, clamp, mul, rotate, scale, squashAlong, translate } from './math';
import {
  ALCHEMY_THROW,
  BANANA_BITES,
  CHIME_GAP,
  CHIME_LEAD,
  CHUTE_OPEN,
  COIN_BITES,
  DIVE_BREACH,
  DIVE_PLUNGE,
  KNOCK_BEATS,
  MAGIC_DRAW,
  MAGIC_FIRE,
  MAGIC_FIRE_END,
  MAGIC_HAT,
  MAGIC_STOW,
  MAGIC_THRUST,
  NORMAL,
  type Pet,
  PONDER_DING,
  SLEEP_DOZE,
  SLEEP_PEEK,
  STOCK_LEN,
  STRETCH_RELEASE,
  SWEEP_STROKE,
  wandGeom,
  wandLift,
} from './pet';

/** 单个部件的局部变换（格子单位），缩放以部件中心为锚 */
export interface PartPose {
  dx: number;
  dy: number;
  sx: number;
  sy: number;
  /** 绕部件关节（pivot）转多少（弧度，顺时针）；没有关节的部件总是 0 */
  rot: number;
}

/**
 * 道具（电脑、金币、腮红……）：一块纯色矩形，格子坐标，和部件 rect 同一坐标系。
 * 画在所有部件上面；torso=true 的跟着躯干一起缩放平移。
 */
export interface Prop {
  x: number;
  y: number;
  w: number;
  h: number;
  rgba: number;
  torso?: boolean;
  /** 平滑画风下画成柔边的椭圆（腮红） */
  soft?: boolean;
}

/** 躯干（身体+眼睛+手臂）整体变换，以身体底边中点为锚 */
export interface Pose {
  torso: PartPose;
  parts: PartPose[];
  props: Prop[];
  /** 现在该是什么表情（有表情图的皮肤才看得出来） */
  face: Expression;
  /** 连续表情沿用当前动作的局部视线。 */
  gaze?: Vec2;
  /** 完整立绘的待机眼睑，跟随原来的待机姿态。 */
  blink?: boolean;
  /** 拟人类可用原画动作代替部件拼接；仍受同一套物理变换控制。 */
  motion?: MotionName;
  motionTime?: number;
  /** 钻地动作时把接触面以下的像素裁掉（在窗口标题栏上也不会穿帮漏到窗口里） */
  clipFloor?: boolean;
  /** 睡觉时睁开的那只眼睛在哪边：这一只不用表情图 */
  openEye?: -1 | 1;
}

const ident = (): PartPose => ({ dx: 0, dy: 0, sx: 1, sy: 1, rot: 0 });
const smoothstep = (x: number) => {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
};

function blinking(t: number): boolean {
  // 两个不同周期叠加，眨眼间隔看起来不那么机械
  return t % 3.3 < 0.11 || (t + 1.3) % 7.7 < 0.11;
}

/** 眼睛看向哪里（宠物本地坐标，长度 ≤ 1） */
function lookVector(pet: Pet): Vec2 {
  const rot = pet.rot + pet.visRot;
  let wx = 0;
  let wy = 0;
  const v = pet.mode === 'held' ? pet.holdVel : pet.vel;
  if ((pet.mode === 'air' || pet.mode === 'held') && v && Math.hypot(v.x, v.y) > 200) {
    const sp = Math.hypot(v.x, v.y);
    wx = v.x / sp;
    wy = v.y / sp;
  } else if (pet.mode === 'walk') {
    // 沿面的切线方向（dir=+1 时 x 或 y 增大）
    const horizontal = pet.side === 'floor' || pet.side === 'ceiling';
    wx = horizontal ? pet.dir : 0;
    wy = horizontal ? 0 : pet.dir;
  } else if (pet.cursor) {
    const dx = pet.cursor.x - pet.pos.x;
    const dy = pet.cursor.y - pet.pos.y;
    const d = Math.hypot(dx, dy);
    if (d < 1200) {
      const m = Math.max(d, 140);
      wx = dx / m;
      wy = dy / m;
    }
  }
  const c = Math.cos(-rot);
  const s = Math.sin(-rot);
  return { x: clamp(c * wx - s * wy, -1, 1), y: clamp(s * wx + c * wy, -1, 1) };
}

// ---------- 道具像素画 ----------
// 道具都按"道具像素"画：1 道具像素 = 1/3 格（默认像素细分下正好是一个精灵像素）。

const PX = 1 / 3;
const C = {
  shell: parseHex('#c9ccd3'),
  shellDark: parseHex('#6b6f7d'),
  bezel: parseHex('#26272e'),
  screen: parseHex('#141720'),
  code: [parseHex('#d77757'), parseHex('#c9d1d9'), parseHex('#7ee787'), parseHex('#79c0ff')],
  caret: parseHex('#f4f1ea'),
  // A 股配色：红涨绿跌
  up: parseHex('#f0524f'),
  down: parseHex('#2fbf71'),
  grid: parseHex('#363c4e'),
  coin: parseHex('#f5c542'),
  coinRim: parseHex('#b07d12'),
  coinHi: parseHex('#fff4b8'),
  coinMark: parseHex('#d9922b'),
  spark: parseHex('#fffbe6'),
  blush: parseHex('#ff9d8f'),
  clapper: parseHex('#5a3d08'),
  paper: parseHex('#faf9f5'),
  ink: parseHex('#26272e'),
  faint: parseHex('#b8b4aa'),
  red: parseHex('#e5534b'),
  check: parseHex('#2fbf71'),
  bolt: parseHex('#fff4b8'),
  boltCore: parseHex('#9fd8ff'),
  stick: parseHex('#8a5a2b'),
  straw: parseHex('#d9a441'),
  strawDark: parseHex('#a8742a'),
  logo: parseHex('#4d6bfe'),
  hat: parseHex('#3d6fd1'),
  hatShade: parseHex('#2c58ad'),
  hatDark: parseHex('#1d3270'),
  hatBand: parseHex('#1c2140'),
  sequin: parseHex('#f5d33f'),
  wand: parseHex('#d9b36a'),
  star: parseHex('#fee440'),
  starHot: parseHex('#f15bb5'),
  starCore: parseHex('#fff6fb'),
  chuteA: parseHex('#e2603f'),
  chuteB: parseHex('#fff3df'),
  chuteEdge: parseHex('#6e2f22'),
  rope: parseHex('#8f8274'),
  umbrellaA: parseHex('#4f8fe6'),
  umbrellaB: parseHex('#7fb2f5'),
  umbrellaEdge: parseHex('#234a86'),
  snot: parseHex('#cdeaff'),
  snotEdge: parseHex('#6fa9d6'),
};

/** 电脑翻开的程度：开头翻开、结尾合上，各 0.45 秒 */
function laptopOpen(pet: Pet): number {
  const T = 0.45;
  const t = pet.modeTime;
  return smoothstep(t / T) * (1 - smoothstep((t - (pet.modeDuration - T)) / T));
}

function hash(n: number): number {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** 屏幕上的一行代码：缩进 + 关键字 + 其余部分（长度单位：道具像素） */
function codeLine(seed: number, i: number) {
  const h = (k: number) => hash(seed * 131 + i * 7 + k);
  const indent = [0, 2, 2, 4][Math.floor(h(1) * 4)];
  const kw = 2 + Math.floor(h(2) * 3);
  const rest = h(3) < 0.15 ? 0 : 3 + Math.floor(h(4) * (14 - indent));
  return {
    indent,
    kw,
    rest,
    kwColor: h(5) < 0.6 ? C.code[0] : C.code[3],
    restColor: h(6) < 0.75 ? C.code[1] : C.code[2],
  };
}

/**
 * 敲代码敲到第几下了。手、屏幕上的字、光标都跟着它走：敲一下出一个字，
 * 画面每秒也只变 16 次；各走各的节拍的话，几乎每帧都有东西在变，每帧都得重画。
 */
const keystrokes = (pet: Pet) => Math.max(0, Math.floor((pet.modeTime - 0.5) * 16));

/** 笔记本：底座贴着地面，屏幕朝外摆在 dir 那一侧。inset：往身体那边挪几个道具像素 */
function laptopProps(pet: Pet, grid: [number, number], out: Prop[], inset = 0) {
  const open = laptopOpen(pet);
  if (open <= 0.02) return;
  const gwPx = grid[0] * 3;
  const flip = pet.dir < 0;
  // x, y, w, h 都是道具像素，按 16×10 格（48×30 道具像素）的网格写，
  // 再平移到实际网格：底座贴着网格底边，横向相对靠电脑那侧的边缘不变
  const ox = gwPx - 48 - inset;
  const oy = grid[1] * 3 - 30;
  const add = (x: number, y: number, w: number, h: number, rgba: number) =>
    out.push({ x: (flip ? gwPx - x - ox - w : x + ox) * PX, y: (y + oy) * PX, w: w * PX, h: h * PX, rgba });

  add(47, 28, 29, 1, C.shell);
  add(48, 29, 27, 1, C.shellDark);
  const lidH = Math.max(1, Math.round(18 * open));
  const top = 28 - lidH;
  add(50, top, 24, lidH, C.bezel);
  if (open < 0.95) return;

  // 屏幕内容不镜像：先算出屏幕左上角，再往里画
  const sw = 22;
  const sh = 16;
  const sx = flip ? gwPx - 51 - ox - sw : 51 + ox;
  const sy = top + oy + 1;
  const put = (x: number, y: number, w: number, h: number, rgba: number) =>
    out.push({ x: (sx + x) * PX, y: (sy + y) * PX, w: w * PX, h: h * PX, rgba });
  put(0, 0, sw, sh, C.screen);

  if (pet.mode === 'laptop') {
    // 敲代码：一个字一个字打出来，写满了往上滚
    const seed = Math.floor(pet.modeDuration * 1000);
    const keys = keystrokes(pet);
    let typed = keys;
    const lines: { line: ReturnType<typeof codeLine>; shown: number }[] = [];
    for (let i = 0; typed >= 0 && i < 1000; i++) {
      const line = codeLine(seed, i);
      const len = line.kw + (line.rest ? line.rest + 1 : 0);
      lines.push({ line, shown: Math.min(len, typed) });
      typed -= len + 3; // 换行也要花点时间
    }
    const ROWS = 7;
    const first = Math.max(0, lines.length - ROWS);
    let caret = { x: 1, y: 1 };
    for (let r = 0; r < ROWS && first + r < lines.length; r++) {
      const { line, shown } = lines[first + r];
      const y = 1 + r * 2;
      const x0 = 1 + line.indent;
      const kw = Math.min(line.kw, shown);
      if (kw > 0) put(x0, y, kw, 1, line.kwColor);
      const rest = Math.min(line.rest, shown - line.kw - 1);
      if (rest > 0) put(x0 + line.kw + 1, y, rest, 1, line.restColor);
      caret = { x: x0 + shown, y };
    }
    if (Math.floor(keys / 5) % 2 === 0) put(Math.min(sw - 1, caret.x), caret.y, 1, 1, C.caret);
    return;
  }

  // 炒股：分时线，虚线是开盘价
  const s = pet.stock;
  if (!s.length) return;
  const H = sh - 2;
  const row = (v: number) => 1 + Math.round((1 - v) * (H - 1));
  const base = row(s[0]);
  for (let x = 1; x < sw - 1; x += 2) put(x, base, 1, 1, C.grid);
  const n = Math.min(s.length, STOCK_LEN);
  for (let i = 0; i < n; i++) {
    const k = s.length - n + i;
    const y = row(s[k]);
    const py = k > 0 ? row(s[k - 1]) : y;
    const up = k === 0 || s[k] >= s[k - 1];
    const live = i === n - 1 && Math.floor(pet.t * 4) % 2 === 0;
    put(1 + i, Math.min(y, py), 1, Math.abs(y - py) + 1, live ? C.caret : up ? C.up : C.down);
  }
}

/** 电脑背面的小鲸鱼标志 */
const LOGO_ART = ['.....o.', 'oooooo.', '.oooooo', '..ooo..'];

/**
 * 坐着用电脑（拟人角色）：电脑放在腿上，看到的是屏幕背面。
 * 屏幕高度按肩膀算，肩膀和手臂露在屏幕上面，手伸到屏幕后面敲键盘。
 */
function lapLaptopProps(pet: Pet, skin: Skin, open: number, drop: number, out: Prop[]) {
  if (open <= 0.02) return;
  const gx = skin.grid[0] * 3;
  const gy = skin.grid[1] * 3;
  const arms = skin.parts.filter((q) => q.role === 'arm' && q.pivot);
  const shoulder = arms.length ? (arms[0].pivot![1] + drop) * 3 : gy * 0.6;
  // 放在两肩中间：尾巴之类会把网格撑得不对称，网格中线不一定是身体中线
  const mid = arms.length === 2 ? ((arms[0].pivot![0] + arms[1].pivot![0]) / 2) * 3 : gx / 2;
  const full = clamp(Math.round(gy - 2 - shoulder - 3), 6, 15);
  const h = Math.max(1, Math.round(full * open));
  const w = 18;
  const x0 = Math.round(mid - w / 2);
  const add = (x: number, y: number, ww: number, hh: number, rgba: number) =>
    out.push({ x: x * PX, y: y * PX, w: ww * PX, h: hh * PX, rgba });
  add(x0 - 2, gy - 2, w + 4, 1, C.shell);
  add(x0 - 2, gy - 1, w + 4, 1, C.shellDark);
  add(x0, gy - 2 - h, w, h, C.bezel);
  if (h > 2) add(x0 + 1, gy - 1 - h, w - 2, h - 1, C.shell);
  if (open < 0.95 || full < 8) return;
  // 炒股时标志跟着涨跌变红变绿
  const s = pet.stock;
  const logo =
    pet.mode === 'stocks' && s.length > 1 ? (s[s.length - 1] >= s[s.length - 2] ? C.up : C.down) : C.logo;
  const lx = x0 + Math.round((w - 7) / 2);
  const ly = gy - 2 - h + Math.round((h - 4) / 2);
  LOGO_ART.forEach((row, r) =>
    [...row].forEach((ch, c) => {
      if (ch === 'o') add(lx + (pet.dir < 0 ? 6 - c : c), ly + r, 1, 1, logo);
    }),
  );
}

/** token 金币：7×7 格，一格 = 2 道具像素。咬了几口就少几块，第三口吃光。 */
const COIN_ART = ['..ooo..', '.ohyyo.', 'ohysyyo', 'oysssyo', 'oyysyyo', '.oyyyo.', '..ooo..'];
const COIN_BITE_HOLES: [number, number, number][] = [
  [6.5, 0.5, 2.6],
  [6.3, 4.2, 3.1],
];
function coinCells(bites: number) {
  const cells: { c: number; r: number; rgba: number }[] = [];
  if (bites >= 3) return cells;
  const color: Record<string, number> = { o: C.coinRim, y: C.coin, h: C.coinHi, s: C.coinMark };
  COIN_ART.forEach((line, r) =>
    [...line].forEach((ch, c) => {
      if (ch === '.') return;
      for (let b = 0; b < bites; b++) {
        const [hc, hr, rad] = COIN_BITE_HOLES[b];
        if (Math.hypot(c - hc, r - hr) < rad) return;
      }
      cells.push({ c, r, rgba: color[ch] });
    }),
  );
  return cells;
}
const COIN_STAGES = [0, 1, 2, 3].map(coinCells);

/** 金币的时间轴：掏出（到 S）→ 举着欣赏（到 A）→ 拿到嘴边（到 D）→ 咬 */
const COIN_S = 0.45;
const COIN_A = 1.05;
const COIN_D = 1.3;

function coinProps(pet: Pet, skin: Skin, out: Prop[]) {
  const tm = pet.modeTime;
  const stage = COIN_STAGES[Math.min(3, pet.bites)];
  if (!stage.length) return;
  const [gw, gh] = skin.grid;
  // 举过头顶欣赏，再塞进眼睛下面的嘴里
  const headY = skin.bodyBox.y - 3;
  // SDF 小脸在身体中央，金币上沿贴近嘴巴，给眼睛留出空间。
  const mouthY = skin.sdf
    ? gh * (skin.sdf === 'cloud' ? 0.58 : 0.57) + 2
    : (skin.eyeBox ? skin.eyeBox.y + skin.eyeBox.h : gh * 0.4) + 2.3;
  let cx = gw / 2;
  let cy: number;
  if (tm < COIN_S) {
    const k = smoothstep(tm / COIN_S);
    cx += pet.dir * (gw / 2 - 1.5) * (1 - k);
    cy = gh / 2 + (headY - gh / 2) * k;
  } else if (tm < COIN_A) {
    cy = headY + Math.sin((tm - COIN_S) * 12) * 0.3;
  } else {
    cy = headY + (mouthY - headY) * smoothstep((tm - COIN_A) / (COIN_D - COIN_A));
  }
  // 左上角对齐到道具像素
  const x0 = Math.round((cx - 7 / 3) * 3);
  const y0 = Math.round((cy - 7 / 3) * 3);
  for (const { c, r, rgba } of stage) {
    out.push({ x: (x0 + c * 2) * PX, y: (y0 + r * 2) * PX, w: 2 * PX, h: 2 * PX, rgba, torso: true });
  }
  // 举起来欣赏时一闪一闪
  if (tm >= COIN_S && tm < COIN_A && Math.floor(tm * 6) % 2 === 0) {
    const sx = x0 + 14;
    const sy = y0 - 1;
    for (const [dx, dy] of [
      [0, 0],
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ]) {
      out.push({ x: (sx + dx) * PX, y: (sy + dy) * PX, w: PX, h: PX, rgba: C.spark, torso: true });
    }
  }
}

/** 铃铛：7×7 格，一格 = 2 道具像素 */
const BELL_ART = ['...o...', '..oyo..', '.oyhyo.', '.oyhyo.', 'oyyyyyo', 'ooooooo', '...s...'];

/** 报时：铃铛举在 dir 那只手上方，每摇一下往另一边甩一下 */
function bellProps(pet: Pet, skin: Skin, raise: number, out: Prop[]) {
  if (raise < 0.3) return;
  const [gw] = skin.grid;
  const arm = skin.parts.find((p) => p.role === 'arm' && p.side === pet.dir);
  const handX = arm ? arm.rect[0] + arm.rect[2] / 2 : gw / 2;
  const handTop = (arm ? arm.rect[1] : skin.bodyBox.y) - 3 * raise;
  const since = pet.bites > 0 ? pet.modeTime - (CHIME_LEAD + (pet.bites - 1) * CHIME_GAP) : 1;
  const swing = pet.bites > 0 && since < CHIME_GAP * 0.7 ? (pet.bites % 2 ? 1 : -1) : 0;
  const x0 = Math.round((handX - 7 / 3) * 3) + swing * 2;
  const y0 = Math.round((handTop - 14 / 3 + 0.3) * 3);
  const color: Record<string, number> = { o: C.coinRim, y: C.coin, h: C.coinHi, s: C.clapper };
  BELL_ART.forEach((line, r) =>
    [...line].forEach((ch, c) => {
      if (ch === '.') return;
      // 铃舌往反方向荡
      const dx = ch === 's' ? -swing * 2 : 0;
      out.push({ x: (x0 + c * 2 + dx) * PX, y: (y0 + r * 2) * PX, w: 2 * PX, h: 2 * PX, rgba: color[ch], torso: true });
    }),
  );
}

/** 举牌子：头顶一块 26×17 道具像素的牌子，下面一根杆；牌子上是日历页或者待办清单 */
function signProps(pet: Pet, skin: Skin, out: Prop[]) {
  const [gw] = skin.grid;
  const k = smoothstep(pet.modeTime / 0.3);
  const bob = Math.sin(pet.t * 4) > 0.3 ? 1 : 0;
  const x0 = Math.round(gw * 1.5) - 13;
  const y0 = Math.round(skin.bodyBox.y * 3) - 23 + Math.round((1 - k) * 10) - bob;
  const add = (x: number, y: number, w: number, h: number, rgba: number) =>
    out.push({ x: (x0 + x) * PX, y: (y0 + y) * PX, w: w * PX, h: h * PX, rgba, torso: true });
  add(12, 17, 2, 6, C.shellDark);
  add(0, 0, 26, 17, C.ink);
  add(1, 1, 24, 15, C.paper);
  if (pet.signKind === 'event') {
    // 日历页：红色页眉、两个装订环、日期格子，今天那格是红的
    add(1, 1, 24, 4, C.red);
    add(6, -1, 2, 4, C.ink);
    add(18, -1, 2, 4, C.ink);
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 5; c++) add(3 + c * 4, 7 + r * 3, 3, 2, r === 1 && c === 3 ? C.red : C.faint);
    }
  } else {
    // 待办清单：三个勾选框，第一个打了勾
    for (let r = 0; r < 3; r++) {
      const y = 2 + r * 5;
      add(3, y, 3, 3, r === 0 ? C.check : C.faint);
      add(8, y + 1, r === 2 ? 9 : 14, 1, C.faint);
    }
  }
}

/** 被电：身体两边的闪电（折线），隔帧换个形状 */
function zapProps(pet: Pet, skin: Skin, out: Prop[]) {
  const [gw, gh] = skin.grid;
  const flick = Math.floor(pet.modeTime * 24) % 3;
  if (flick === 2) return;
  for (const side of [-1, 1]) {
    // 从身体上方往下的一道闪电：每段横着错开一点
    let x = side < 0 ? -2 : gw * 3 + 1;
    let y = Math.round(skin.bodyBox.y * 3) - 2 + flick * 2;
    const len = Math.round(gh * 3 * 0.7);
    for (let i = 0; i < len; i += 2) {
      out.push({ x: x * PX, y: (y + i) * PX, w: PX, h: 2 * PX, rgba: i % 4 === 0 ? C.bolt : C.boltCore });
      x += ((i / 2 + flick) % 3 === 0 ? 1 : -1) * side;
    }
  }
}

/** 扫帚：从手里斜着拄到地上，扫帚头跟着来回扫 */
function broomProps(pet: Pet, skin: Skin, swing: number, out: Prop[]) {
  const [gw, gh] = skin.grid;
  const d = pet.dir;
  // 道具像素坐标：手在身体靠 dir 那侧的中间高度，扫帚头落在身体外面的地上
  const hx = Math.round((gw / 2 + d * (gw / 2 - 1)) * 3);
  const hy = Math.round(gh * 3 * 0.45);
  const bx = Math.round(hx + d * (10 + swing * 3));
  const by = gh * 3 - 4;
  const steps = Math.max(Math.abs(bx - hx), by - hy);
  for (let i = 0; i <= steps; i++) {
    const x = Math.round(hx + ((bx - hx) * i) / steps);
    const y = Math.round(hy + ((by - hy) * i) / steps);
    out.push({ x: x * PX, y: y * PX, w: PX, h: PX, rgba: C.stick });
  }
  // 扫帚头：上窄下宽的一撮
  out.push({ x: (bx - 2) * PX, y: by * PX, w: 5 * PX, h: PX, rgba: C.strawDark });
  out.push({ x: (bx - 3) * PX, y: (by + 1) * PX, w: 7 * PX, h: 2 * PX, rgba: C.straw });
  out.push({ x: (bx - 4) * PX, y: (by + 3) * PX, w: 9 * PX, h: PX, rgba: C.straw });
}

/**
 * 魔法帽（照着 Clawd 毛绒公仔的那顶画的）：44×20 道具像素，蓝色带黄色亮片，
 * 帽尖往 +x 拐过去垂在旁边，底下一圈深色帽带。画的时候让帽尖垂在身后。
 */
const HAT_ART = [
  '.........................dddddd.............',
  '.......................ddppppppdd...........',
  '.....................ddpppyypppppdd.........',
  '...................ddpppppyypppppppdd.......',
  '.............ddddddppppppppppppppdpssdd.....',
  '...........ddpppppppppppppppppppd.dssssd....',
  '..........dpppppppppyypppppppppppd.dssssd...',
  '.........dppppppppppyyppppppppppppd.dsssd...',
  '........dppppppppppppppppppppppppppdssssd...',
  '.......dpppppppppppppppppppyyppppppsssssd...',
  '......dpppppyypppppppppppppyyppppppssssd....',
  '.....dppppppyyppppppppppppppppppppppppd.....',
  '....dppppppppppppppppppppppppppppyyppppd....',
  '...dpppppppppppppppppppppyyppppppyypppppd...',
  '...dppppppppppppyypppppppyypppppppppppppd...',
  '..dpppppyyppppppyypppppppppppppppppppppppd..',
  '.dppppppyypppppppppppppppppppppyypppppppppd.',
  'dppppppppppppppppppppppppppppppyypppppppppd.',
  '.dnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnd.',
  '.dddddddddddddddddddddddddddddddddddddddddd.',
];

/**
 * 魔法帽：从天上掉下来扣到头上，落地弹一下。像公仔那样戴得很深：帽带压在眼睛正上方
 * （没有眼睛、或者眼睛太靠下的形象，最多压到身体的四成高）。
 */
function hatProps(pet: Pet, skin: Skin, out: Prop[]) {
  const tm = pet.modeTime;
  const fall = tm < MAGIC_HAT ? -Math.round((1 - (tm / MAGIC_HAT) ** 2) * 30) : tm < MAGIC_HAT + 0.12 ? -1 : 0;
  const w = HAT_ART[0].length;
  const h = HAT_ART.length;
  const body = skin.bodyBox;
  const bottom = Math.min(skin.eyeBox ? skin.eyeBox.y : Infinity, body.y + body.h * 0.4);
  const x0 = Math.round((body.x + body.w / 2) * 3 - w / 2);
  const y0 = Math.round(bottom * 3) - h + fall;
  const color: Record<string, number> = { p: C.hat, s: C.hatShade, d: C.hatDark, n: C.hatBand, y: C.sequin };
  const flip = pet.dir > 0;
  HAT_ART.forEach((line, r) =>
    [...line].forEach((ch, c) => {
      if (ch === '.') return;
      const x = x0 + (flip ? w - 1 - c : c);
      out.push({ x: x * PX, y: (y0 + r) * PX, w: PX, h: PX, rgba: color[ch], torso: true });
    }),
  );
}

/** 魔杖：从手里指向 pet.aim，杖尖一颗星；前摇时越聚越大、一闪一闪，放激光时最亮 */
function wandProps(pet: Pet, skin: Skin, out: Prop[]) {
  const tm = pet.modeTime;
  const g = wandGeom(skin.grid, pet.dir, pet.aim, wandLift(tm));
  const steps = Math.ceil(Math.max(Math.abs(g.tx - g.hx), Math.abs(g.ty - g.hy)));
  for (let i = 0; i < steps; i++) {
    const x = Math.round(g.hx + ((g.tx - g.hx) * i) / steps);
    const y = Math.round(g.hy + ((g.ty - g.hy) * i) / steps);
    out.push({ x: x * PX, y: y * PX, w: PX, h: PX, rgba: C.wand });
  }
  const firing = tm >= MAGIC_FIRE && tm < MAGIC_FIRE_END;
  const charging = tm >= MAGIC_DRAW && tm < MAGIC_FIRE;
  // 前摇越到后面闪得越快、星星越大
  const charge = charging ? (tm - MAGIC_DRAW) / (MAGIC_FIRE - MAGIC_DRAW) : 0;
  const pulse = Math.floor(pet.t * (8 + 16 * charge)) % 2 === 0;
  const arm = firing ? 3 : charging ? 1 + Math.round(charge * 2) - (pulse ? 0 : 1) : 1;
  const tx = Math.round(g.tx);
  const ty = Math.round(g.ty);
  const tipColor = charging && pulse ? C.starHot : C.star;
  for (let k = 1; k <= Math.max(1, arm); k++) {
    for (const [dx, dy] of [
      [k, 0],
      [-k, 0],
      [0, k],
      [0, -k],
    ]) {
      out.push({ x: (tx + dx) * PX, y: (ty + dy) * PX, w: PX, h: PX, rgba: k === 1 ? C.starCore : tipColor });
    }
  }
  // 大星星补上斜角，看起来更圆
  if (arm >= 2) {
    for (const [dx, dy] of [
      [1, 1],
      [-1, 1],
      [1, -1],
      [-1, -1],
    ]) {
      out.push({ x: (tx + dx) * PX, y: (ty + dy) * PX, w: PX, h: PX, rgba: tipColor });
    }
  }
  out.push({ x: tx * PX, y: ty * PX, w: PX, h: PX, rgba: C.starCore });
}

interface Run {
  x: number;
  y: number;
  w: number;
  tone: 'a' | 'b' | 'edge';
}
const domes = new Map<string, Run[]>();
/**
 * 伞面：w×h 道具像素的半个椭圆，竖着分成 gores 片、两色相间，底边一片一个小圆弧，外面描一圈深色边。
 * 同一行里颜色相同的像素并成一段，少画几个矩形。坐标以底边中点为原点，y 向上是负的。
 */
function domeRuns(w: number, h: number, gores: number): Run[] {
  const key = `${w},${h},${gores}`;
  const old = domes.get(key);
  if (old) return old;
  const toneAt = (x: number, y: number): 'a' | 'b' | null => {
    if (x < 0 || x >= w || y < 0 || y >= h) return null;
    const half = (w / 2) * Math.sqrt(1 - ((h - y - 0.5) / h) ** 2);
    const u = (x + 0.5 - w / 2) / half;
    if (Math.abs(u) > 1) return null;
    // 越靠边的片越窄，看着是鼓的
    const g = ((Math.asin(u) / Math.PI + 0.5) * gores) % gores;
    if (h - y - 0.5 < Math.sin((g % 1) * Math.PI) * 2.4) return null;
    return Math.floor(g) % 2 ? 'b' : 'a';
  };
  const runs: Run[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tone = toneAt(x, y);
      if (!tone) continue;
      const rim = !toneAt(x - 1, y) || !toneAt(x + 1, y) || !toneAt(x, y - 1) || !toneAt(x, y + 1);
      const t = rim ? 'edge' : tone;
      const last = runs[runs.length - 1];
      if (last && last.y === y - h && last.tone === t && last.x + last.w === x - w / 2) last.w++;
      else runs.push({ x: x - w / 2, y: y - h, w: 1, tone: t });
    }
  }
  // 撑开、塌下来的过程会用到好些尺寸，攒太多就清掉
  if (domes.size > 120) domes.clear();
  domes.set(key, runs);
  return runs;
}

/** 一根 1 像素粗的线，竖着连在一起的并成一段 */
function lineProps(x0: number, y0: number, x1: number, y1: number, rgba: number, out: Prop[]) {
  const n = Math.max(1, Math.abs(Math.round(y1 - y0)));
  let from = 0;
  for (let i = 1; i <= n + 1; i++) {
    const at = (k: number) => Math.round(x0 + ((x1 - x0) * k) / n);
    if (i <= n && at(i) === at(from)) continue;
    const top = Math.round(Math.min(y0 + (Math.sign(y1 - y0) * from), y0 + Math.sign(y1 - y0) * (i - 1)));
    out.push({ x: at(from) * PX, y: top * PX, w: PX, h: (i - from) * PX, rgba });
    from = i;
  }
}

/** 偶数宽度，伞面才左右对称 */
const even = (v: number) => Math.max(2, Math.round(v / 2) * 2);

/** 降落伞和小雨伞。尺寸按身体宽度算，换个体型也撑得住 */
function chuteProps(pet: Pet, skin: Skin, out: Prop[]) {
  const c = pet.chute;
  if (!c) return;
  const body = skin.bodyBox;
  const cx = Math.round((body.x + body.w / 2) * 3);
  const head = Math.round(body.y * 3);
  const hand = Math.round((body.w / 2 + 1) * 3);
  const dome = (x: number, bottom: number, w: number, h: number, gores: number, pal: Record<Run['tone'], number>, flip = false) => {
    for (const r of domeRuns(even(w), Math.max(3, Math.round(h)), gores)) {
      const y = flip ? bottom - Math.round(h) - r.y - 1 : bottom + r.y;
      out.push({ x: (x + r.x) * PX, y: y * PX, w: r.w * PX, h: PX, rgba: pal[r.tone] });
    }
  };
  if (c.kind === 'umbrella') {
    const pal = { a: C.umbrellaA, b: C.umbrellaB, edge: C.umbrellaEdge };
    const open = c.state === 'open' ? smoothstep(c.t / 0.14) : 1;
    const x = cx + pet.dir * hand;
    const bottom = head - 8;
    const w = body.w * (1 + 1.5 * open);
    const flipped = c.state === 'flipped';
    // 掀翻以后被风吹得直抖
    const shake = flipped ? Math.round(Math.sin(pet.t * 42)) : 0;
    const top = bottom - 11;
    out.push({ x: x * PX, y: (top - 2) * PX, w: PX, h: (head + 6 - top) * PX, rgba: C.umbrellaEdge });
    dome(x + shake, bottom, w, 11, 5, pal, flipped);
    return;
  }
  const pal = { a: C.chuteA, b: C.chuteB, edge: C.chuteEdge };
  const full = body.w * 6.5;
  if (c.state === 'fold') {
    // 伞布塌下来：先落到地上把它整个盖住，它在底下拱来拱去
    const floor = skin.grid[1] * 3;
    const k = smoothstep(c.t / 0.4);
    const wiggle = k >= 1 ? Math.round(Math.sin(c.t * 26) * 1.4) : 0;
    const breathe = k >= 1 ? Math.round(Math.sin(c.t * 19)) : 0;
    const bottom = Math.round(head - 13 + (floor - head + 13) * k);
    dome(cx + wiggle, bottom, full, 23 + (floor - head + 5 - 23) * k + breathe, 7, pal);
    return;
  }
  const open = clamp(c.t / CHUTE_OPEN, 0, 1);
  // 撑开时冲过头一点再弹回来
  const pop = open < 1 ? smoothstep(open) * 1.08 : 1 + 0.08 * Math.exp(-(c.t - CHUTE_OPEN) * 7) * Math.cos((c.t - CHUTE_OPEN) * 22);
  const w = full * (0.2 + 0.8 * pop);
  const bottom = head - 13;
  for (const side of [-1, 1]) {
    for (const f of [0.14, 0.46]) lineProps(cx + side * hand, head + 2, cx + side * w * f, bottom - (f < 0.3 ? 1 : 4), C.rope, out);
  }
  dome(cx, bottom, w, 23 * (0.45 + 0.55 * pop), 7, pal);
}

/** 睡觉的鼻涕泡：跟着呼吸一鼓一缩 */
function snotProps(pet: Pet, skin: Skin, breath: number, out: Prop[]) {
  const face = skin.eyeBox ?? skin.bodyBox;
  const r = 1 + Math.round(3 * breath);
  const x0 = Math.round((face.x + face.w / 2) * 3) + pet.dir * (2 + r);
  const y0 = Math.round((face.y + face.h) * 3) + 2;
  for (let y = -r; y <= r; y++) {
    const half = Math.floor(Math.sqrt((r + 0.4) ** 2 - y * y));
    const inner = Math.floor(Math.sqrt(Math.max(0, (r - 0.6) ** 2 - y * y)));
    out.push({ x: (x0 - half) * PX, y: (y0 + y) * PX, w: (half * 2 + 1) * PX, h: PX, rgba: C.snotEdge, torso: true });
    if (Math.abs(y) < r) out.push({ x: (x0 - inner) * PX, y: (y0 + y) * PX, w: (inner * 2 + 1) * PX, h: PX, rgba: C.snot, torso: true });
  }
  if (r >= 3) out.push({ x: (x0 - 1) * PX, y: (y0 - 1) * PX, w: PX, h: PX, rgba: C.spark, torso: true });
}

/** 脸红：每只眼睛下面一小块，稍微偏外 */
function blushProps(skin: Skin, out: Prop[]) {
  for (const part of skin.parts) {
    if (part.role !== 'eye') continue;
    const [x, y, w, h] = part.rect;
    // Faces can sit to one side of the body (for example the onigiri).
    // Place cheeks relative to the face, not the body's center line.
    const faceCenter = skin.eyeBox ? skin.eyeBox.x + skin.eyeBox.w / 2 : skin.grid[0] / 2;
    const side = Math.sign(x + w / 2 - faceCenter);
    const cx = (x + w / 2) * 3 + side * 2;
    out.push({
      x: (cx - 2.5) * PX,
      y: ((y + h) * 3 + 1) * PX,
      w: 5 * PX,
      h: 2 * PX,
      rgba: C.blush,
      torso: true,
      soft: true,
    });
  }
}

// ---------- 像素四神兽 & 多宠剧场精修道具 ----------

// 剥开一半的 Nano Banana 大香蕉（13×14 单道具像素精度，带深棕轮廓、白嫩蕉肉与两侧翻开的黄蕉皮）
const PEELED_BANANA = [
  '.....KKK.....',
  '.....KSK.....',
  '....KYYYK....',
  '....KCCCY....',
  '...KKCCCKK...',
  '..KYYCCCKYK..',
  '.KYYKCCCKYYK.',
  'KYYK.KCK.KYYK',
  'KYK..KYYK.KYK',
  '.K..KYYYYK.K.',
  '...KYYYYYK...',
  '..KYYYYYK....',
  '..KYYYYK.....',
  '...KKKK......',
];
// 吃完后掉在地板上的经典三瓣香蕉皮
const BANANA_PEEL_FLOOR = [
  '....KKK......',
  '...KYYYK.....',
  '..KYYYYYK....',
  '.KYYKKKYYK...',
  'KYYK...KYYKK.',
  'KKK.....KYYYK',
  '.........KKKK',
];
const BANANA_PAL: Record<string, number> = {
  K: parseHex('#3b2507'),
  S: parseHex('#7cb342'),
  Y: parseHex('#ffd60a'),
  C: parseHex('#fffbeb'),
};

function bananaProps(pet: Pet, skin: Skin, out: Prop[]) {
  const tm = pet.modeTime;
  const [gw, gh] = skin.grid;
  if (pet.bites >= 2) {
    // 吃完把香蕉皮往脚边地上一丢！
    const dropK = smoothstep((tm - BANANA_BITES[1]) / 0.25);
    const px0 = Math.round((gw / 2 + pet.dir * (4 + dropK * 5)) * 3);
    const py0 = Math.round((gh * 3 - 7) * dropK + (gh * 1.5) * (1 - dropK));
    BANANA_PEEL_FLOOR.forEach((row, r) =>
      [...row].forEach((ch, c) => {
        if (ch === '.') return;
        out.push({ x: (px0 + c) * PX, y: (py0 + r) * PX, w: PX, h: PX, rgba: BANANA_PAL[ch] });
      }),
    );
    return;
  }
  const followTorso = !!skin.sdf;
  const headY = skin.bodyBox.y - (skin.floatWalk && !followTorso ? 5.2 : 3.6);
  const eatY = skin.sdf ? gh * 0.55 + 0.5
    : skin.eyeBox ? skin.eyeBox.y + skin.eyeBox.h + 1.2 : skin.floatWalk ? gh * 0.35 : gh * 0.45;
  const cy = tm < 1.45 ? headY + Math.sin(tm * 9) * 0.3 : headY + (eatY - headY) * smoothstep((tm - 1.45) / 0.3);
  const x0 = Math.round(gw * 1.5) - 6;
  const y0 = Math.round(cy * 3) - 7;
  PEELED_BANANA.forEach((row, r) => {
    // 第一口咬掉上半截白嫩蕉肉
    if (pet.bites === 1 && r < 6 && row.includes('C')) return;
    [...row].forEach((ch, c) => {
      if (ch === '.') return;
      out.push({ x: (x0 + c) * PX, y: (y0 + r) * PX, w: PX, h: PX, rgba: BANANA_PAL[ch], ...(followTorso ? { torso: true } : {}) });
    });
  });
  if (tm < 1.45 && Math.floor(tm * 8) % 2 === 0) {
    out.push({ x: (x0 + 13) * PX, y: (y0 + 1) * PX, w: 2 * PX, h: PX, rgba: C.spark, ...(followTorso ? { torso: true } : {}) });
    out.push({ x: (x0 - 2) * PX, y: (y0 + 3) * PX, w: PX, h: 2 * PX, rgba: C.spark, ...(followTorso ? { torso: true } : {}) });
  }
}

const PT_COLORS = [
  parseHex('#ff6b8a'),
  parseHex('#ffa94d'),
  parseHex('#4dabf7'),
  parseHex('#38d9a9'),
  parseHex('#ffe066'),
  parseHex('#b197fc'),
];

function alchemyProps(pet: Pet, skin: Skin, out: Prop[]) {
  const tm = pet.modeTime;
  const [gw, gh] = skin.grid;
  const baseCx = (gw / 2 + pet.dir * (gw / 2 + 4.2)) * 3;
  const baseCy = (gh * 0.38) * 3;
  const floorPx = gh * 3;

  if (tm < 2.05) {
    // 6号元素 Carbon 碳原子：完整双交叉椭圆虚线轨道 + 发光碳核 + 6 颗高速运转电子
    const orbitCol = parseHex('#8ab4f8');
    for (const tilt of [-0.66, 0.66]) {
      for (let s = 0; s < 20; s += 2) {
        const a = (s / 20) * Math.PI * 2;
        const ox = Math.cos(a) * 11;
        const oy = Math.sin(a) * 4.4;
        const rx = baseCx + ox * Math.cos(tilt) - oy * Math.sin(tilt);
        const ry = baseCy + ox * Math.sin(tilt) + oy * Math.cos(tilt);
        out.push({ x: Math.round(rx) * PX, y: Math.round(ry) * PX, w: PX, h: PX, rgba: orbitCol });
      }
    }
    // 原子核（外圈深边 + 金粉双色质子中子簇）
    out.push({ x: (baseCx - 3) * PX, y: (baseCy - 3) * PX, w: 6 * PX, h: 6 * PX, rgba: C.ink });
    out.push({ x: (baseCx - 2) * PX, y: (baseCy - 2) * PX, w: 4 * PX, h: 4 * PX, rgba: parseHex('#fbbc05') });
    out.push({ x: (baseCx - 1) * PX, y: (baseCy - 1) * PX, w: 2 * PX, h: 2 * PX, rgba: parseHex('#ea4335') });
    const eCols = [parseHex('#4285f4'), parseHex('#34a853'), parseHex('#fbbc05')];
    for (let k = 0; k < 6; k++) {
      const ang = tm * 9.2 + (k * Math.PI) / 3;
      const tilt = (k % 2 === 0 ? 1 : -1) * 0.66;
      const ox = Math.cos(ang) * 11;
      const oy = Math.sin(ang) * 4.4;
      const rx = baseCx + ox * Math.cos(tilt) - oy * Math.sin(tilt);
      const ry = baseCy + ox * Math.sin(tilt) + oy * Math.cos(tilt);
      out.push({ x: Math.round(rx - 1) * PX, y: Math.round(ry - 1) * PX, w: 2 * PX, h: 2 * PX, rgba: eCols[k % 3] });
    }
    return;
  }

  // 2.05s..3.9s：展开带镧系/锕系下岛的标准元素周期表，并在 2.8s 沿真实抛物线甩出去砸在地上弹跳！
  let cx = baseCx;
  let cy = baseCy;
  if (tm > ALCHEMY_THROW) {
    const dt = tm - ALCHEMY_THROW;
    cx = baseCx + pet.dir * dt * 52;
    const rawY = baseCy - 18 * dt + 95 * dt * dt;
    const maxCenterY = floorPx - 9;
    if (rawY > maxCenterY) {
      const over = dt - 0.52;
      cy = maxCenterY - Math.max(0, Math.abs(Math.sin(over * 9)) * 7 * Math.exp(-over * 3));
    } else {
      cy = rawY;
    }
  }
  const w = 30;
  const h = 19;
  const x0 = Math.round(cx - w / 2);
  const y0 = Math.round(cy - h / 2);
  out.push({ x: (x0 - 1) * PX, y: (y0 - 1) * PX, w: (w + 2) * PX, h: (h + 2) * PX, rgba: C.ink });
  out.push({ x: x0 * PX, y: y0 * PX, w: w * PX, h: h * PX, rgba: C.paper });
  // 主表 4 行 × 9 列（保留 H/He 塔尖凹槽与 s/d/p 分区，高亮第 6 号元素 Carbon！）
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 9; c++) {
      if (r === 0 && c > 0 && c < 8) continue;
      if (r === 1 && c > 1 && c < 5) continue;
      const isCarbon = r === 1 && c === 5;
      const col = isCarbon ? parseHex('#111318') : PT_COLORS[(c + r * 2) % PT_COLORS.length];
      out.push({ x: (x0 + 2 + c * 3) * PX, y: (y0 + 2 + r * 3) * PX, w: 2 * PX, h: 2 * PX, rgba: col });
    }
  }
  // 底部独立分离的镧系/锕系 f 区长条（一眼认出是元素周期表的灵魂特征！）
  for (let c = 2; c < 8; c++) {
    out.push({ x: (x0 + 2 + c * 3) * PX, y: (y0 + 15) * PX, w: 2 * PX, h: 2 * PX, rgba: parseHex('#38d9a9') });
  }
}

function scrollProps(pet: Pet, skin: Skin, open: number, out: Prop[]) {
  if (open <= 0.05) return;
  const [gw, gh] = skin.grid;
  const d = pet.dir;
  const progress = clamp((pet.modeTime - 0.2) / 2.3, 0.14, 1) * open;
  const len = Math.max(12, Math.round(84 * progress));
  const floorPx = gh * 3;
  const y0 = floorPx - 9;
  const anchorX = d > 0 ? gw * 3 + 1 : -1;
  const startX = d > 0 ? anchorX : anchorX - len;

  const border = parseHex('#5c4018');
  const cream = parseHex('#fff8e6');
  const parch = parseHex('#edd7a4');
  const rod = parseHex('#e09f24');
  const knob = parseHex('#b86f0f');
  const laser = parseHex('#4285f4');

  // 近身处手持的立式金轴卷筒 + 垂落到地面的 S 型纸带
  const nearX = d > 0 ? anchorX - 3 : anchorX;
  out.push({ x: nearX * PX, y: (y0 - 8) * PX, w: 4 * PX, h: 10 * PX, rgba: rod });
  out.push({ x: (nearX + 1) * PX, y: (y0 - 10) * PX, w: 2 * PX, h: 2 * PX, rgba: knob });
  out.push({ x: nearX * PX, y: (y0 - 2) * PX, w: 4 * PX, h: 4 * PX, rgba: parch });

  // 铺满地板的超长羊皮卷地毯（带深棕描边、双行彩色代码/段落与迷你柱状图）
  out.push({ x: (startX - 1) * PX, y: (y0 - 1) * PX, w: (len + 2) * PX, h: 9 * PX, rgba: border });
  out.push({ x: startX * PX, y: y0 * PX, w: len * PX, h: 7 * PX, rgba: cream });
  out.push({ x: startX * PX, y: (y0 + 6) * PX, w: len * PX, h: PX, rgba: parch });
  for (let x = 4; x < len - 6; x += 6) {
    const colTop = x % 18 === 4 ? C.red : x % 12 === 4 ? parseHex('#4285f4') : C.ink;
    out.push({ x: (startX + x) * PX, y: (y0 + 1) * PX, w: 4 * PX, h: PX, rgba: colTop });
    out.push({ x: (startX + x) * PX, y: (y0 + 3) * PX, w: 3 * PX, h: PX, rgba: C.faint });
    out.push({ x: (startX + x + 1) * PX, y: (y0 + 5) * PX, w: 3 * PX, h: PX, rgba: parseHex('#34a853') });
  }
  // 高速扫过 1M Token 卷轴的蓝色阅读激光束
  if (len > 20) {
    const scanPos = Math.floor(((Math.sin(pet.t * 7.5) + 1) / 2) * (len - 10)) + 4;
    out.push({ x: (startX + scanPos) * PX, y: y0 * PX, w: 2 * PX, h: 7 * PX, rgba: laser });
  }
  // 远端滚轴（带上下金轴头）
  const tipX = d > 0 ? startX + len - 3 : startX - 1;
  out.push({ x: (tipX + 1) * PX, y: (y0 - 3) * PX, w: 2 * PX, h: 12 * PX, rgba: knob });
  out.push({ x: tipX * PX, y: (y0 - 1) * PX, w: 4 * PX, h: 9 * PX, rgba: border });
  out.push({ x: (tipX + 1) * PX, y: y0 * PX, w: 2 * PX, h: 7 * PX, rgba: rod });
}

// 四色正统圆形 Google 'G' 徽标（13×13 像素：上红、左黄、下绿、右横梁蓝，彻底告别微软四宫格！）
const GOOGLE_G_BADGE = [
  '....KKKKK....',
  '..KKRRRRRKK..',
  '.KRRRRRRRRRK.',
  '.KYYKKKKKRRK.',
  'KYYKWWWWKKKK.',
  'KYYKWWWWWWWW.',
  'KYYKWWWKKKKKK',
  'KYYKWWWKBBBBK',
  'KGGKWWWWWKBBK',
  '.KGGKKKKKBBK.',
  '.KGGGGGGGGBK.',
  '..KKGGGGGBK..',
  '....KKKKKK...',
];
// 6 个一眼可辨的真·Google 全家桶迷你像素图标（Gmail 红M信封、Docs 蓝文档、Sheets 绿表格、Slides 黄幻灯、YouTube 红播放键、Drive 三色三角）
const WORKSPACE_APP_ICONS: string[][] = [
  // 0. Gmail (11×8)
  [
    '.KKKKKKKKK.',
    'KRRWWWWWRRK',
    'KRWRWWWRWRK',
    'KRWWRWRWWRK',
    'KRWWWRWWWRK',
    'KRWWWWWWWWR',
    'KRWWWWWWWWR',
    '.KKKKKKKKK.',
  ],
  // 1. Google Docs (8×10)
  [
    'KKKKKK..',
    'KBBBBBK.',
    'KBBBBWWK',
    'KBBBBBBK',
    'KBWWWWBK',
    'KBBBBBBK',
    'KBWWWWBK',
    'KBBBBBBK',
    'KBWWWBK.',
    'KKKKKKK.',
  ],
  // 2. Google Sheets (8×10)
  [
    'KKKKKKK.',
    'KGGGGGGK',
    'KGWWWWGK',
    'KGGGGGGK',
    'KGWGWWGK',
    'KGGGGGGK',
    'KGWGWWGK',
    'KGGGGGGK',
    'KGWGWWGK',
    'KKKKKKK.',
  ],
  // 3. Google Slides (9×9)
  [
    'KKKKKKKKK',
    'KYYYYYYYK',
    'KYWWWWWYK',
    'KYWYYYYWK',
    'KYWYYYYWK',
    'KYWWWWWYK',
    'KYYYYYYYK',
    'KYYYYYYYK',
    'KKKKKKKKK',
  ],
  // 4. YouTube (11×8)
  [
    '.KKKKKKKKK.',
    'KRRRRRRRRRK',
    'KRRRWWRRRRK',
    'KRRRWWWRRRK',
    'KRRRWWWWRRK',
    'KRRRWWWRRRK',
    'KRRRRRRRRRK',
    '.KKKKKKKKK.',
  ],
  // 5. Google Drive 三色三角 (10×8)
  [
    '...KKKK...',
    '..KGGYYK..',
    '.KGGKKYYK.',
    '.KGGWWYYK.',
    'KGGWWWWYYK',
    'KBBBBBBBBK',
    '.KBBBBBBK.',
    '..KKKKKK..',
  ],
];
const GOOGLE_PAL: Record<string, number> = {
  K: parseHex('#1e222a'),
  W: parseHex('#ffffff'),
  R: parseHex('#ea4335'),
  Y: parseHex('#fbbc05'),
  G: parseHex('#34a853'),
  B: parseHex('#4285f4'),
};

function mcpProps(pet: Pet, skin: Skin, k: number, shaking: boolean, out: Prop[]) {
  if (k <= 0.05) return;
  const [gw, gh] = skin.grid;
  const tm = pet.modeTime;
  const floorPx = gh * 3;
  const jitX = shaking ? Math.round(Math.sin(pet.t * 34) * 2.5) : 0;
  const jitY = shaking ? Math.round(Math.cos(pet.t * 28) * 2) : 0;
  const gx0 = Math.round(gw * 1.5) - 6 + jitX;
  const gy0 = Math.round(skin.bodyBox.y * 3) - (skin.floatWalk ? 20 : 16) + Math.round((1 - k) * 8) + jitY;

  // 头顶悬浮抖动的圆形四色 Google 'G' 徽标（不跟躯干自转，保持徽标端正）
  GOOGLE_G_BADGE.forEach((row, r) =>
    [...row].forEach((ch, c) => {
      if (ch === '.') return;
      out.push({ x: (gx0 + c) * PX, y: (gy0 + r) * PX, w: PX, h: PX, rgba: GOOGLE_PAL[ch] });
    }),
  );

  // 6 个全家桶真应用图标依次喷出，带抛物线重力在地板上真实弹跳并散落一地！
  const targets = [-36, -22, -9, 12, 26, 40];
  const fade = tm > 3.25 ? 1 - smoothstep((tm - 3.25) / 0.32) : 1;
  if (fade <= 0.1) return;
  WORKSPACE_APP_ICONS.forEach((art, idx) => {
    const t0 = 0.68 + idx * 0.16;
    if (tm < t0) return;
    const dt = tm - t0;
    const iconH = art.length;
    const iconW = art[0].length;
    const startX = gw * 1.5;
    const startY = gy0 + 8;
    const reachT = 0.62;
    const u = Math.min(1, dt / reachT);
    const curX = Math.round(startX + targets[idx] * (u + Math.max(0, dt - reachT) * 0.18));
    let curY: number;
    const groundY = floorPx - iconH;
    if (dt < reachT) {
      // 第一段高抛弧线落向地板
      curY = Math.round(startY + (groundY - startY) * u * u - Math.sin(u * Math.PI) * 14);
    } else {
      // 触地后阻尼弹跳三次停稳在地面上
      const bt = dt - reachT;
      const bounce = Math.abs(Math.sin(bt * 11)) * 9 * Math.exp(-bt * 3.4);
      curY = Math.round(groundY - bounce);
    }
    art.forEach((row, r) =>
      [...row].forEach((ch, c) => {
        if (ch === '.') return;
        out.push({ x: (curX - Math.floor(iconW / 2) + c) * PX, y: (curY + r) * PX, w: PX, h: PX, rgba: GOOGLE_PAL[ch] });
      }),
    );
  });
}

function ponderProps(pet: Pet, skin: Skin, out: Prop[]) {
  const [gw, gh] = skin.grid;
  const cx = Math.round(gw * 1.5);
  const cy = Math.round(gh * 1.5) - (skin.floatWalk ? 4 : 0);
  const topY = Math.round(skin.bodyBox.y * 3) - (skin.floatWalk ? 16 : 12);
  const cyan = parseHex('#10a37f');
  const cyanHi = parseHex('#6ff7d4');
  if (pet.modeTime < PONDER_DING) {
    // 环绕旋转的翡翠思考光点 + 顶部圆角 ChatGPT 风格读秒胶囊（不跟六花结自转，始终水平稳悬）
    for (let k = 0; k < 4; k++) {
      const a = pet.t * 4.2 + (k * Math.PI) / 2;
      const rx = cx + Math.round(Math.cos(a) * (gw * 1.5 + 4));
      const ry = cy + Math.round(Math.sin(a) * (gh * 1.5 + 2));
      out.push({ x: rx * PX, y: ry * PX, w: 2 * PX, h: 2 * PX, rgba: k % 2 ? cyanHi : cyan });
    }
    const fill = clamp(pet.modeTime / PONDER_DING, 0, 1);
    const barW = 24;
    const x0 = cx - 12;
    out.push({ x: x0 * PX, y: (topY - 1) * PX, w: barW * PX, h: 8 * PX, rgba: C.ink });
    out.push({ x: (x0 - 1) * PX, y: topY * PX, w: (barW + 2) * PX, h: 6 * PX, rgba: C.ink });
    out.push({ x: (x0 + 1) * PX, y: (topY + 1) * PX, w: (barW - 2) * PX, h: 4 * PX, rgba: C.screen });
    const lit = Math.max(2, Math.round((barW - 2) * fill));
    out.push({ x: (x0 + 1) * PX, y: (topY + 1) * PX, w: lit * PX, h: 4 * PX, rgba: Math.floor(pet.t * 8) % 2 ? cyanHi : cyan });
    return;
  }
  // 憋完大招：圆形翡翠徽章 + 纯白对勾！
  const badge = [
    '...KKKKK...',
    '.KKCCCCCKK.',
    'KCCCCCCCWWK',
    'KCCCCCCWWCK',
    'KCCWWCWWCCK',
    'KCCCWWWCCCK',
    'KCCCCWCCCCK',
    '.KKCCCCCKK.',
    '...KKKKK...',
  ];
  const pal: Record<string, number> = { K: C.ink, C: cyan, W: parseHex('#ffffff') };
  const x0 = cx - 5;
  const y0 = topY - 3 - Math.round(Math.abs(Math.sin((pet.modeTime - PONDER_DING) * 9)) * 2);
  badge.forEach((row, r) =>
    [...row].forEach((ch, c) => {
      if (ch === '.') return;
      out.push({ x: (x0 + c) * PX, y: (y0 + r) * PX, w: PX, h: PX, rgba: pal[ch] });
    }),
  );
}

function spoutColumnProps(pet: Pet, skin: Skin, out: Prop[]) {
  const tm = pet.modeTime;
  const k = smoothstep(tm / 0.25) * (1 - smoothstep((tm - 2.65) / 0.35));
  if (k <= 0.08) return;
  const [gw] = skin.grid;
  const cx = Math.round(gw * 1.5) - Math.round(pet.dir * 2);
  const baseY = Math.round(skin.bodyBox.y * 3) + 2;
  const colH = Math.max(4, Math.round(16 * k + Math.sin(pet.t * 18) * 2));
  const white = parseHex('#ffffff');
  const sky = parseHex('#74a9ff');
  const blue = parseHex('#4f6dfe');
  // 竖直冲天的双色鲸鱼水柱
  for (let i = 0; i < colH; i++) {
    const w = i > colH - 4 ? 4 : 2;
    out.push({ x: (cx - Math.floor(w / 2)) * PX, y: (baseY - i) * PX, w: w * PX, h: PX, rgba: i % 3 === 0 ? white : sky, torso: true });
  }
  // 顶端向两侧翻卷的浪花冠
  const topY = baseY - colH;
  for (const dir of [-1, 1]) {
    out.push({ x: (cx + dir * 2) * PX, y: topY * PX, w: 3 * PX, h: 2 * PX, rgba: white, torso: true });
    out.push({ x: (cx + dir * 5) * PX, y: (topY + 1) * PX, w: 2 * PX, h: 2 * PX, rgba: sky, torso: true });
    out.push({ x: (cx + dir * 7) * PX, y: (topY + 3) * PX, w: 2 * PX, h: 2 * PX, rgba: blue, torso: true });
  }
}

function pixelReadWriteProps(pet: Pet, skin: Skin, out: Prop[]) {
  const [gw, gh] = skin.grid;
  const d = pet.dir;
  const x0 = Math.round((gw / 2 + d * (gw / 2 + 2.5)) * 3) - 8;
  const y0 = gh * 3 - 7;
  // 摊开在身边的小书本
  out.push({ x: x0 * PX, y: (y0 + 1) * PX, w: 16 * PX, h: 6 * PX, rgba: parseHex('#43322b') });
  out.push({ x: (x0 + 1) * PX, y: y0 * PX, w: 6 * PX, h: 5 * PX, rgba: C.paper });
  out.push({ x: (x0 + 9) * PX, y: y0 * PX, w: 6 * PX, h: 5 * PX, rgba: C.paper });
  out.push({ x: (x0 + 7) * PX, y: y0 * PX, w: 2 * PX, h: 6 * PX, rgba: parseHex('#cba776') });
  if (pet.mode === 'read') {
    const flip = Math.sin(pet.modeTime * 3.2);
    if (flip > 0.2) {
      const fx = x0 + 8 + Math.round((flip - 0.2) * 5);
      out.push({ x: fx * PX, y: (y0 - 2) * PX, w: 3 * PX, h: 2 * PX, rgba: parseHex('#fffdf7') });
    }
  } else {
    // 正在沙沙写字的金色小羽毛笔
    const px = x0 + 9 + Math.round(((pet.modeTime * 5) % 4));
    const py = y0 - 4 + (Math.floor(pet.modeTime * 12) % 2);
    out.push({ x: px * PX, y: py * PX, w: 2 * PX, h: 4 * PX, rgba: parseHex('#f5c542') });
    out.push({ x: px * PX, y: (py + 4) * PX, w: PX, h: PX, rgba: C.ink });
  }
}

function thinkBubbleProps(pet: Pet, skin: Skin, out: Prop[]) {
  const [gw] = skin.grid;
  const cx = Math.round(gw * 1.5) + pet.dir * 8;
  const topY = Math.round(skin.bodyBox.y * 3) - (skin.floatWalk ? 17 : 11);
  // 两颗引导小泡 + 思考云朵 (...)，不随星盘/花结自转翻转
  out.push({ x: (cx - pet.dir * 4) * PX, y: (topY + 8) * PX, w: 2 * PX, h: 2 * PX, rgba: C.paper });
  out.push({ x: (cx - pet.dir * 2) * PX, y: (topY + 5) * PX, w: 3 * PX, h: 3 * PX, rgba: C.paper });
  out.push({ x: (cx - 6) * PX, y: (topY - 3) * PX, w: 13 * PX, h: 8 * PX, rgba: C.ink });
  out.push({ x: (cx - 5) * PX, y: (topY - 2) * PX, w: 11 * PX, h: 6 * PX, rgba: C.paper });
  const dots = (Math.floor(pet.t * 3) % 3) + 1;
  for (let i = 0; i < dots; i++) {
    out.push({ x: (cx - 3 + i * 3) * PX, y: topY * PX, w: 2 * PX, h: 2 * PX, rgba: C.ink });
  }
}

function gossipTeaProps(pet: Pet, skin: Skin, out: Prop[]) {
  const [gw, gh] = skin.grid;
  const x0 = Math.round((gw / 2 + pet.dir * 2.4) * 3) - 4;
  const y0 = Math.round(gh * 0.52 * 3) - (skin.floatWalk ? 4 : 0);
  out.push({ x: x0 * PX, y: y0 * PX, w: 9 * PX, h: 7 * PX, rgba: C.ink });
  out.push({ x: (x0 + 1) * PX, y: (y0 + 1) * PX, w: 7 * PX, h: 5 * PX, rgba: C.paper });
  out.push({ x: (x0 + 3) * PX, y: (y0 + 2) * PX, w: 3 * PX, h: 2 * PX, rgba: parseHex('#c084fc') });
  if (Math.floor(pet.t * 4) % 2 === 0) {
    out.push({ x: (x0 + 4) * PX, y: (y0 - 4) * PX, w: PX, h: 3 * PX, rgba: C.paper });
  }
}

// 竖直露出地面的 DeepSeek 官方 Logo 同款非对称分叉蓝鲸尾巴（深度求索钻地态专用，无黑边纯正品牌蓝）
const DIVE_FLUKE_ART = [
  '..B...............',
  '.BBB..............',
  '.BBBB...........B.',
  '.BBBBBB........BBB',
  '.BBBBBBB..BBBBBBBB',
  '..BBBBBBBBBBBBBBB.',
  '...BBBBBBBBBBBBBB.',
  '....BBBBBBBBBBBB..',
  '.....BBBBBBBBBB...',
  '......BBBBBBBB....',
  '......BBBBBBB.....',
  '.......BBBBBB.....',
  '.......BBBBBB.....',
  '.......BBBBBB.....',
  '........BBBBB.....',
];
const DIVE_COLORS: Record<string, number> = {
  B: parseHex('#4f6dfe'),
};

function diveTailProps(pet: Pet, skin: Skin, out: Prop[]) {
  const [gw, gh] = skin.grid;
  const cx = Math.round(gw * 1.5);
  const floorPx = gh * 3;
  const wag = Math.sin(pet.t * 11.5);
  const foamW = 18 + Math.round(Math.abs(wag) * 4);
  const white = parseHex('#ffffff');
  const sky = parseHex('#9ec8ff');

  // 逐行弯曲摆动的非对称分叉大鲸尾：越往尾梢摆幅越大，像真鲸鱼倒栽葱钻地狂甩尾巴！
  const rows = DIVE_FLUKE_ART.length;
  DIVE_FLUKE_ART.forEach((line, r) => {
    const heightRatio = 1 - r / rows;
    const shift = Math.round(wag * heightRatio * heightRatio * 5.5);
    const y = floorPx - 1 - (rows - r);
    const x0 = cx - Math.floor(line.length / 2) + shift;
    [...line].forEach((ch, c) => {
      if (ch === '.') return;
      const colIdx = pet.dir < 0 ? line.length - 1 - c : c;
      out.push({ x: (x0 + colIdx) * PX, y: y * PX, w: PX, h: PX, rgba: DIVE_COLORS[ch] });
    });
  });

  // 地面洞口翻涌的蓝白水花泡沫圈 + 从地底不断冒出的深潜气泡
  out.push({ x: (cx - Math.floor(foamW / 2)) * PX, y: (floorPx - 2) * PX, w: foamW * PX, h: 2 * PX, rgba: sky });
  out.push({ x: (cx - Math.floor(foamW / 2) + 2) * PX, y: (floorPx - 3) * PX, w: (foamW - 4) * PX, h: 2 * PX, rgba: white });
  const dropSide = wag >= 0 ? 1 : -1;
  out.push({ x: (cx + dropSide * 10) * PX, y: (floorPx - 7) * PX, w: 2 * PX, h: 2 * PX, rgba: sky });
  out.push({ x: (cx - dropSide * 8) * PX, y: (floorPx - 5) * PX, w: PX, h: PX, rgba: white });
  for (let b = 0; b < 2; b++) {
    const rise = (pet.t * 14 + b * 7) % 14;
    const bx = cx + (b === 0 ? -9 : 8) + Math.round(Math.sin(pet.t * 6 + b) * 1.5);
    const by = Math.round(floorPx - 5 - rise);
    const sz = b === 0 ? 2 : 1;
    out.push({ x: bx * PX, y: by * PX, w: sz * PX, h: sz * PX, rgba: b === 0 ? sky : white });
  }
}

function diveGemProps(pet: Pet, skin: Skin, out: Prop[]) {
  const [gw] = skin.grid;
  const cx = Math.round(gw * 1.5);
  const bob = Math.round(Math.sin(pet.t * 10) * 1.5);
  const y0 = Math.round(skin.bodyBox.y * 3) - 13 + bob;
  // 从地底深处求索捞出来的发光蓝晶宝石！
  const gem = [
    '..KKK..',
    '.KWHWK.',
    'KWHBBBK',
    'KHBBBBK',
    '.KBBBK.',
    '..KKK..',
  ];
  const cols: Record<string, number> = {
    K: parseHex('#162660'),
    W: parseHex('#ffffff'),
    H: parseHex('#84b6ff'),
    B: parseHex('#4d6bfe'),
  };
  gem.forEach((row, r) =>
    [...row].forEach((ch, c) => {
      if (ch === '.') return;
      out.push({ x: (cx - 3 + c) * PX, y: (y0 + r) * PX, w: PX, h: PX, rgba: cols[ch], torso: true });
    }),
  );
}

function carryProps(pet: Pet, skin: Skin, out: Prop[]) {
  const [gw, gh] = skin.grid;
  const x0 = Math.round((gw / 2 + pet.dir * (skin.rollWalk ? 3.2 : 2.4)) * 3) - 6;
  const bob = Math.round(Math.sin(pet.t * 10));
  const y0 = Math.round(gh * 0.46 * 3) - (skin.floatWalk ? 4 : 0) + bob;
  out.push({ x: x0 * PX, y: y0 * PX, w: 12 * PX, h: 10 * PX, rgba: C.ink });
  out.push({ x: (x0 + 1) * PX, y: (y0 + 1) * PX, w: 10 * PX, h: 8 * PX, rgba: parseHex('#7ea8ff') });
  out.push({ x: (x0 + 5) * PX, y: (y0 + 1) * PX, w: 2 * PX, h: 8 * PX, rgba: parseHex('#ffd97d') });
}

export function computePose(pet: Pet, skin: Skin): Pose {
  const t = pet.t;
  const torso = ident();
  const parts = skin.parts.map(ident);
  const props: Prop[] = [];
  let look = lookVector(pet);
  const bodyH = skin.bodyBox.h;
  const p = pet.modeDuration > 0 ? clamp(pet.modeTime / pet.modeDuration, 0, 1) : 0;

  let eyeSquint = blinking(t) ? 0.25 : 1;
  let eyeLookScale = 1;
  let clipFloor = false;
  let openEye: -1 | 0 | 1 = 0;

  const each = (fn: (pp: PartPose, part: Skin['parts'][number], i: number) => void) =>
    skin.parts.forEach((part, i) => fn(parts[i], part, i));

  const cloudThink = () => {
    torso.rot = 0.075 * Math.sin(t * 2.1);
    torso.dy = -0.45 * (1 + Math.sin(t * 4.2));
  };

  // 躯干压低 crouch 格（保持底边不动）
  const crouchBy = (amount: number) => {
    torso.sy = (bodyH - amount) / bodyH;
  };

  switch (pet.mode) {
    case 'idle': {
      if (skin.floatWalk) {
        // 四角星：离地悬浮呼吸；AI 思考时如 Gemini 官方加载动画般丝滑自转脉动！
        torso.dy = -1.65 + Math.sin(t * 2.8) * 0.45;
        if (pet.agentMood === 'thinking') {
          torso.rot = t * 2.7 + Math.sin(t * 5.4) * 0.32;
          const pulse = 1 + Math.sin(t * 5.4) * 0.08;
          torso.sx = pulse;
          torso.sy = pulse;
        } else {
          torso.rot = Math.sin(t * 1.8) * 0.07;
        }
      } else if (skin.sdf === 'cloud' && pet.agentMood === 'thinking') {
        cloudThink();
      } else if (skin.rollWalk) {
        // 六花结：AI 思考时像精密星盘一样原地匀速旋转
        if (pet.agentMood === 'thinking') {
          torso.rot = t * 2.2;
        } else {
          const breath = Math.sin(t * 2.4) > 0.55 ? 0.35 : 0;
          crouchBy(breath);
        }
      } else {
        const breath = skin.pixelArt ? (Math.sin(t * 2.4) > 0.55 ? 0.5 : 0) : (1 + Math.sin(t * 2.4)) * 0.18;
        crouchBy(breath);
      }
      if (pet.dizzy > 0) {
        torso.dx = Math.sin(t * 7) * 0.5;
        eyeSquint = 0.5;
      }
      if (pet.groggy > 0) eyeSquint = 0.4;
      break;
    }
    case 'walk': {
      const speed = pet.side === 'floor' ? pet.tuning.walkSpeed : pet.tuning.climbSpeed;
      const phase = (t * speed) / (3 * pet.cell);
      if (skin.floatWalk) {
        // 四角星滑空飞行：全程离地悬浮，朝前进方向优雅微倾，身后飘落小星芒微光
        torso.dy = -1.75 + Math.sin(t * 5.2) * 0.38;
        torso.rot = pet.dir * 0.17 + Math.sin(t * 5.2) * 0.05;
        if (Math.floor(t * 8) % 2 === 0) {
          const gx = Math.round((skin.grid[0] / 2 - pet.dir * (skin.grid[0] / 2 + 1.5)) * 3);
          const gy = Math.round((skin.grid[1] * 0.42 + Math.sin(t * 9) * 1.2) * 3);
          props.push({ x: gx * PX, y: gy * PX, w: 2 * PX, h: PX, rgba: C.spark });
          props.push({ x: gx * PX, y: (gy - 1) * PX, w: PX, h: 3 * PX, rgba: C.spark });
        }
        break;
      }
      if (skin.rollWalk) {
        // 六花结无滑动精准滚动：θ = 位移 / 半径，像真正的六瓣齿轮沿窗台与地面滚过去！
        const along = pet.side === 'floor' || pet.side === 'ceiling' ? pet.pos.x : pet.pos.y;
        const sign = pet.side === 'ceiling' || pet.side === 'left' ? -1 : 1;
        torso.rot = (sign * along) / Math.max(8, pet.halfH * 0.94);
        break;
      }
      if (skin.hopWalk) {
        // 无脚鲸鱼专属：一蹦一跳的果冻弹跳步态！起跳昂头、下落俯冲、落地微扁拍胸鳍
        const u = (phase * 0.9) % 1;
        const hop = Math.sin(u * Math.PI);
        if (hop < 0.22) {
          crouchBy(0.55 * (1 - hop / 0.22));
        } else {
          torso.dy = -2.35 * hop;
          torso.sy = 1 + 0.08 * hop;
          torso.sx = 1 - 0.05 * hop;
          torso.rot = -pet.dir * Math.cos(u * Math.PI) * 0.16;
        }
        each((pp, part) => {
          if (part.role === 'arm') pp.dy = -1.2 * hop;
        });
        break;
      }
      const bob = skin.pixelArt ? (Math.sin(phase * Math.PI * 4) > 0 ? 0.5 : 0) : (1 + Math.sin(phase * Math.PI * 4)) * 0.2;
      torso.dy = -bob;
      each((pp, part) => {
        if (part.role === 'leg') {
          const lift = Math.max(0, Math.sin(phase * Math.PI * 2 + (part.order % 2) * Math.PI));
          pp.dy = -lift;
        } else if (part.role === 'arm') {
          pp.dy = Math.sin(phase * Math.PI * 2 + part.side) * 0.5;
        }
      });
      break;
    }
    case 'held': {
      if (pet.groggy > 0) {
        // 还没睡醒：手脚软趴趴地耷拉着，跟着晃
        each((pp, part, i) => {
          if (part.role === 'leg') pp.dx = Math.sin(t * 3 + i) * 0.3;
          else if (part.role === 'arm') pp.dy = 2;
        });
        eyeSquint = 0.25;
        eyeLookScale = 0;
        break;
      }
      each((pp, part, i) => {
        if (part.role === 'leg') {
          pp.dy = 0.5 + Math.sin(t * 14 + i) * 0.5;
          pp.dx = Math.sin(t * 11 + i * 1.3) * 0.5;
        } else if (part.role === 'arm') {
          pp.dy = -1.5;
          pp.dx = part.side * 0.5 + Math.sin(t * 13 + part.side) * 0.5;
        }
      });
      if (pet.dizzy > 1) eyeSquint = 0.5;
      else if (eyeSquint === 1) eyeSquint = 1.25;
      break;
    }
    case 'air': {
      const sp = Math.hypot(pet.vel.x, pet.vel.y);
      if (pet.groggy > 0) {
        each((pp, part) => {
          if (part.role === 'arm') pp.dy = -1;
        });
        eyeSquint = 0.25;
        eyeLookScale = 0;
        break;
      }
      if (pet.chute?.state === 'open') {
        // 吊在伞下：手往上抓着绳子，腿悠闲地晃
        const umbrella = pet.chute.kind === 'umbrella';
        each((pp, part) => {
          if (part.role === 'arm') {
            const holds = !umbrella || part.side === pet.dir;
            pp.dy = holds ? -3.2 : -0.5 + Math.sin(t * 9) * 0.5;
          } else if (part.role === 'leg') {
            pp.dx = Math.sin(t * 3.4 + part.order * 0.5) * 0.35;
            pp.dy = -0.35 + Math.sin(t * 4.2 + part.order * 1.6) * 0.35;
          }
        });
        chuteProps(pet, skin, props);
        break;
      }
      chuteProps(pet, skin, props);
      each((pp, part, i) => {
        if (part.role === 'leg') {
          pp.dy = Math.sin(t * 18 + i * 1.7) * 0.5;
          pp.dx = Math.sin(t * 15 + i) * 0.5;
        } else if (part.role === 'arm') {
          pp.dy = -1.5 + Math.sin(t * 20 + part.side) * 0.5;
        }
      });
      if (sp > 2500) eyeSquint = 0.5;
      break;
    }
    case 'roll': {
      each((pp, part) => {
        if (part.role === 'leg') pp.dy = -2;
        else if (part.role === 'arm') pp.dx = -part.side * 1.5;
      });
      eyeSquint = 0.5;
      eyeLookScale = 0;
      break;
    }
    case 'land': {
      if (p < 0.5) {
        each((pp, part) => {
          if (part.role === 'leg') pp.dy = -0.5;
        });
      }
      chuteProps(pet, skin, props);
      break;
    }
    case 'sleep': {
      // 打瞌睡：眼皮打架，点两下头，慢慢趴下去；睡着后肚皮贴地、小脚摊开，一鼓一鼓地喘气
      const tm = pet.modeTime;
      const gap = skin.grid[1] - (skin.bodyBox.y + bodyH);
      const down = smoothstep((tm - 0.9) / (SLEEP_DOZE - 0.9));
      const nod = tm < 0.9 ? Math.max(0, Math.sin((tm / 0.9) * Math.PI * 4 - 0.6)) * 0.9 : 0;
      const breath = 0.5 - 0.5 * Math.cos(Math.max(0, tm - SLEEP_DOZE) * 1.85);
      torso.dy = gap * down;
      torso.sy = (bodyH - nod - down * (1.1 - 0.9 * breath)) / bodyH;
      torso.sx = 1 + 0.04 * down;
      each((pp, part) => {
        if (part.role === 'leg') {
          // 外侧两只脚从身子两边露出来一点
          pp.dx = part.side * 2.4 * down;
          pp.sy = 1 - 0.5 * down;
          pp.dy = (part.rect[3] / 4) * down;
        } else if (part.role === 'arm') {
          // 手臂耷拉着，但别平摊到地上，不然整个看着像顶帽子
          pp.dy = 0.7 * down;
          pp.dx = -part.side * 0.5 * down;
        }
      });
      eyeSquint = tm < 0.3 ? 0.7 : 0.4;
      eyeLookScale = 0;
      if (pet.peekedAt !== null) {
        openEye = pet.peekSide;
      } else if (pet.asleep && !skin.sdf) {
        snotProps(pet, skin, breath, props);
      }
      break;
    }
    case 'hero':
    case 'cling': {
      // 超级英雄/蜘蛛侠落地：蹲低、腿岔开、手撑地，最后 30% 慢慢站起来
      const crouch = 1 - smoothstep((p - 0.7) / 0.3);
      crouchBy(1.5 * crouch);
      each((pp, part) => {
        if (part.role === 'leg') {
          pp.dx = part.side * crouch;
        } else if (part.role === 'arm') {
          pp.dx = part.side * crouch;
          pp.dy = 2.5 * crouch;
        }
      });
      eyeSquint = blinking(t) ? 0.25 : 0.5 + 0.5 * (1 - crouch);
      break;
    }
    case 'splat': {
      const flat = 1 - smoothstep((p - 0.75) / 0.25);
      crouchBy(bodyH * 0.45 * flat);
      torso.sx = 1 + 0.15 * flat;
      each((pp, part) => {
        if (part.role === 'leg') {
          pp.dx = part.side * 1.5 * flat;
          pp.dy = -0.5 * flat;
        } else if (part.role === 'arm') {
          pp.dx = part.side * 1.5 * flat;
          pp.dy = 2.5 * flat;
        }
      });
      eyeSquint = 0.4;
      break;
    }
    case 'petted': {
      // 被摸头：四角星浮空转圈脉冲，六花结欢快摇摆，有眼生物眯眼脸红蹭手
      if (skin.floatWalk) {
        torso.dy = -2.0 + Math.sin(t * 9) * 0.4;
        torso.rot = Math.sin(t * 5.5) * 0.48;
        const beat = 1 + Math.sin(t * 14) * 0.08;
        torso.sx = beat;
        torso.sy = beat;
        break;
      }
      if (skin.rollWalk) {
        torso.dy = -Math.abs(Math.sin(t * 8.5)) * 0.75;
        torso.rot = Math.sin(t * 8.5) * 0.35;
        break;
      }
      torso.dx = Math.sin(t * 7) * 0.5;
      crouchBy(0.5 + 0.25 * Math.sin(t * 14));
      each((pp, part, i) => {
        if (part.role === 'arm') pp.dy = -1 + Math.sin(t * 12 + part.side) * 0.5;
        else if (part.role === 'leg') pp.dy = Math.sin(t * 10 + i * Math.PI) > 0.6 ? -0.5 : 0;
      });
      eyeSquint = 0.25;
      eyeLookScale = 0;
      blushProps(skin, props);
      break;
    }
    case 'laptop':
    case 'stocks': {
      if (skin.laptop === 'lap') {
        // 坐下来（身子往下挪一截腿长，不压扁），电脑放腿上，两只手轮流敲
        const open = laptopOpen(pet);
        const mood = pet.mode === 'stocks' ? pet.stockMood : 0;
        const legTop = Math.min(...skin.parts.filter((q) => q.role === 'leg').map((q) => q.rect[1]));
        const drop = Number.isFinite(legTop) ? (skin.grid[1] - legTop) * 0.4 : 1;
        torso.dy = drop * open;
        if (mood < -0.25) {
          crouchBy(0.6 * open);
          torso.dx = Math.sin(t * 40) * 0.25;
        }
        const beat = pet.mode === 'laptop' ? Math.floor(t * 12) % 2 : Math.sin(t * 5) > 0.8 ? 1 : -1;
        each((pp, part) => {
          if (part.role !== 'arm') return;
          if (mood > 0.25 && part.side !== pet.dir) {
            pp.dy = -2.5; // 涨了！挥拳
            return;
          }
          pp.dx = -part.side * 1.5 * open;
          if (open >= 0.95 && beat === (part.side > 0 ? 1 : 0)) pp.dy = -0.5;
        });
        if (open > 0.5) look = { x: 0, y: 0.7 };
        if (mood > 0.25) eyeSquint = blinking(t) ? 0.25 : 1.25;
        else if (mood < -0.25) eyeSquint = 0.5;
        lapLaptopProps(pet, skin, open, drop, props);
        break;
      }
      // 坐下来，靠电脑那只手敲键盘/点鼠标，眼睛盯着屏幕
      const open = laptopOpen(pet);
      const mood = pet.mode === 'stocks' ? pet.stockMood : 0;
      crouchBy(open * (mood < -0.25 ? 1.8 : 1));
      if (mood < -0.25) torso.dx = Math.sin(t * 40) * 0.25;
      let tap = 0;
      if (open >= 0.95) {
        if (pet.mode === 'laptop') tap = (keystrokes(pet) % 2) * 0.67;
        else if (Math.sin(t * 5) > 0.8) tap = 0.67;
      }
      each((pp, part) => {
        if (part.role !== 'arm') return;
        if (part.side === pet.dir) {
          // 手伸到键盘上（键盘在网格底边往上 2/3 格）
          const reach = skin.grid[1] - 0.67 - (part.rect[1] + part.rect[3]);
          pp.dx = part.side * open;
          pp.dy = reach * open + tap;
        } else if (mood > 0.25) {
          pp.dy = -2.5; // 涨了！挥拳
        } else {
          // 闲着的那只手慢慢晃。敲代码时也踩着敲键的节拍挪，不然每帧都差一丁点，整只都得重新采样
          pp.dy = Math.sin((pet.mode === 'laptop' ? t - ((pet.modeTime - 0.5) % (1 / 16)) : t) * 2) * 0.5;
        }
      });
      if (open > 0.5) look = { x: pet.dir, y: 0.6 };
      if (mood > 0.25) eyeSquint = blinking(t) ? 0.25 : 1.25;
      else if (mood < -0.25) eyeSquint = 0.5;
      // 拟人角色的手臂在网格里面，电脑挪过来贴着手臂，不然够不着
      if (skin.floatWalk) {
        torso.dy = -1.25 + Math.sin(t * 6) * 0.25;
        torso.rot = pet.dir * (0.1 + (tap > 0 ? 0.08 : 0));
      } else if (skin.rollWalk && tap > 0) {
        torso.rot = pet.dir * 0.08;
      }
      const hand = skin.parts.find((q) => q.role === 'arm' && q.side === pet.dir && q.pivot);
      const edge = hand ? (pet.dir > 0 ? skin.grid[0] - hand.rect[0] - hand.rect[2] : hand.rect[0]) : 0;
      laptopProps(pet, skin.grid, props, Math.max(0, Math.round(edge * 3) - 2));
      break;
    }
    case 'read':
    case 'write': {
      if (skin.category !== 'humanoid') {
        if (skin.floatWalk) {
          torso.dy = -1.3 + Math.sin(t * 4) * 0.25;
          torso.rot = pet.dir * 0.14;
        } else if (skin.rollWalk && pet.mode === 'write') {
          torso.rot = Math.sin(t * 10) * 0.08;
        } else {
          crouchBy(0.6);
        }
        look = { x: pet.dir * 0.7, y: 0.7 };
        pixelReadWriteProps(pet, skin, props);
      }
      break;
    }
    case 'think': {
      if (skin.category !== 'humanoid') {
        if (skin.floatWalk) {
          torso.dy = -1.9 + Math.sin(t * 3.5) * 0.35;
          torso.rot = t * 2.3 + Math.sin(t * 4.6) * 0.28;
        } else if (skin.sdf === 'cloud') {
          cloudThink();
        } else if (skin.rollWalk) {
          torso.rot = t * 1.9;
        }
        look = { x: pet.dir * 0.3, y: -0.6 };
        thinkBubbleProps(pet, skin, props);
      }
      break;
    }
    case 'coin': {
      const tm = pet.modeTime;
      const lastBite = pet.bites > 0 ? COIN_BITES[pet.bites - 1] : -Infinity;
      const done = pet.bites >= COIN_BITES.length && tm - lastBite > 0.25;
      if (skin.floatWalk) {
        torso.dy = -1.5 + (done ? (Math.sin(t * 9) > 0 ? -0.35 : 0) : Math.sin(t * 6) * 0.25);
        torso.rot = Math.sin(t * 6) * 0.1;
      } else if (skin.rollWalk) {
        if (!done && tm - lastBite < 0.15) {
          torso.dy = -0.45;
          torso.rot = pet.dir * 0.12;
        } else if (done) {
          torso.rot = Math.sin(t * 9) * 0.14;
        }
      }
      each((pp, part) => {
        if (part.role !== 'arm') return;
        if (tm < COIN_S) {
          // 从身后掏出来：一只手先举起来
          if (part.side === pet.dir) pp.dy = -2.5 * smoothstep(tm / COIN_S);
        } else if (tm < COIN_A) {
          pp.dy = -2.5;
          pp.dx = -part.side * 0.5;
        } else if (!done) {
          pp.dy = -0.5;
          pp.dx = -part.side * 0.5;
        } else {
          // 吃饱了拍拍肚子
          pp.dy = 1 + (Math.floor(t * 6) % 2) * 0.5;
          pp.dx = -part.side * 0.5;
        }
      });
      if (tm >= COIN_S && tm < COIN_A) {
        look = { x: 0, y: -1 };
        eyeSquint = 1.25;
      } else if (tm >= COIN_A && !done) {
        look = { x: 0, y: 0.8 };
        if (tm - lastBite < 0.15) eyeSquint = 0.25;
      } else if (done) {
        eyeSquint = 0.25;
        eyeLookScale = 0;
        if (!skin.floatWalk) torso.dy = Math.sin(t * 9) > 0 ? -0.33 : 0;
        blushProps(skin, props);
      }
      coinProps(pet, skin, props);
      break;
    }
    case 'chime': {
      // 一只手把铃铛举过头顶，另一只叉腰；摇一下身子跟着一缩（缩的部分在引擎的果冻弹簧里）
      const raise = smoothstep(pet.modeTime / CHIME_LEAD) * (1 - smoothstep((p - 0.9) / 0.1));
      const since = pet.bites > 0 ? pet.modeTime - (CHIME_LEAD + (pet.bites - 1) * CHIME_GAP) : 1;
      if (skin.floatWalk) {
        torso.dy = -1.55 + (since < 0.15 ? -0.35 : Math.sin(t * 5) * 0.2);
      } else if (skin.rollWalk && since < 0.15) {
        torso.rot = (pet.bites % 2 ? 1 : -1) * 0.12;
      }
      each((pp, part) => {
        if (part.role !== 'arm') return;
        if (part.side === pet.dir) pp.dy = -3 * raise;
        else pp.dy = 0.5 * raise;
      });
      look = { x: pet.dir * 0.4, y: -1 };
      if (since < 0.15) eyeSquint = 0.25;
      bellProps(pet, skin, raise, props);
      break;
    }
    case 'stretch': {
      // 伸懒腰：四角星升空舒展星芒旋转，六花结反向发条盘旋再释放，有手脚生物举手伸长抖一抖
      const tm = pet.modeTime;
      const k = smoothstep(tm / 0.8) * (1 - smoothstep((tm - STRETCH_RELEASE) / 0.25));
      if (skin.floatWalk) {
        torso.dy = -1.6 - 1.2 * k;
        torso.rot = k * Math.PI * 0.5 + (tm > 0.8 && tm < STRETCH_RELEASE ? Math.sin(t * 30) * 0.08 : 0);
        torso.sx = 1 + 0.14 * k;
        torso.sy = 1 + 0.14 * k;
        break;
      }
      if (skin.rollWalk) {
        torso.rot = -pet.dir * k * Math.PI * 1.5;
        torso.sy = 1 + 0.12 * k;
        torso.sx = 1 - 0.06 * k;
        break;
      }
      torso.sy = 1 + 0.18 * k;
      torso.sx = 1 - 0.06 * k;
      if (tm > 0.8 && tm < STRETCH_RELEASE) torso.dx = Math.sin(t * 30) * 0.15;
      each((pp, part) => {
        if (part.role === 'arm') {
          pp.dy = -3.5 * k;
          pp.dx = -part.side * 0.5 * k;
        }
      });
      if (k > 0.4) eyeSquint = 0.25;
      eyeLookScale = 1 - k;
      // 松劲之后满足地眯一会儿
      if (tm > STRETCH_RELEASE + 0.25) eyeSquint = blinking(t) ? 0.25 : 0.6;
      break;
    }
    case 'zap': {
      // 被电：全身绷直乱颤，手脚炸开，眼睛一闪一闪；星盘与六花结高频静电抽搐缩放
      const flick = Math.floor(t * 30) % 2;
      torso.dx = flick ? 0.6 : -0.6;
      torso.sy = 1.06;
      if (skin.floatWalk) torso.dy = -1.6 + (flick ? -0.35 : 0.35);
      if (skin.floatWalk || skin.rollWalk) {
        torso.rot = (flick ? 1 : -1) * 0.26;
        torso.sx = flick ? 1.1 : 0.94;
      }
      each((pp, part, i) => {
        if (part.role === 'arm') {
          pp.dx = part.side * 1.2;
          pp.dy = flick ? -2 : -1;
        } else if (part.role === 'leg') {
          pp.dx = part.side * 0.8;
          pp.dy = (i + flick) % 2 ? -0.6 : 0;
        }
      });
      eyeSquint = flick ? 0.25 : 1.4;
      eyeLookScale = 0;
      zapProps(pet, skin, props);
      break;
    }
    case 'knock': {
      // 跺脚：两手举着往下砸，每一脚之前抬一只脚；无脚图腾则蓄力下顿砸地摇晃
      const tm = pet.modeTime;
      const next = KNOCK_BEATS.find((b) => b > tm) ?? Infinity;
      const prev = [...KNOCK_BEATS].reverse().find((b) => b <= tm) ?? -Infinity;
      const since = tm - prev;
      const until = next - tm;
      const stompSide = pet.bites % 2 ? 1 : -1;
      if (skin.floatWalk) {
        torso.dy = since < 0.12 ? -0.3 : until < 0.2 ? -2.4 : -1.5;
        torso.rot = stompSide * (since < 0.12 ? 0.22 : -0.1);
      } else if (skin.rollWalk) {
        torso.dy = until < 0.2 ? -0.9 : 0;
        torso.rot = stompSide * (since < 0.12 ? 0.28 : -0.14);
      } else {
        crouchBy(since < 0.12 ? 0.6 : 0);
      }
      each((pp, part) => {
        if (part.role === 'arm') {
          pp.dy = since < 0.12 ? 0.5 : -2.5;
          pp.dx = part.side * 0.3;
        } else if (part.role === 'leg' && part.side === stompSide && until < 0.2) {
          pp.dy = -1;
        }
      });
      eyeSquint = blinking(t) ? 0.25 : 0.6;
      break;
    }
    case 'sweep': {
      // 扫地：低着头，两手握扫帚来回扫，身子跟着晃
      const phase = (pet.modeTime % SWEEP_STROKE) / SWEEP_STROKE;
      const swing = Math.sin(phase * Math.PI * 2);
      if (skin.floatWalk) {
        torso.dy = -1.2 + Math.abs(swing) * 0.2;
        torso.rot = swing * 0.18 * pet.dir;
      } else if (skin.rollWalk) {
        torso.rot = swing * 0.35 * pet.dir;
      } else {
        crouchBy(0.5);
      }
      torso.dx = swing * 0.4 * pet.dir;
      each((pp, part) => {
        if (part.role === 'arm') {
          pp.dx = pet.dir * (0.8 + swing * 0.4);
          pp.dy = 0.5;
        }
      });
      look = { x: pet.dir * 0.8, y: 0.8 };
      broomProps(pet, skin, swing, props);
      break;
    }
    case 'magic': {
      // 帽子扣到头上 → 一只手掏出魔杖、另一只叉腰 → 前摇：魔杖举过头顶抡、身子往后仰、
      // 最后往前一戳 → 放激光，被顶得直哆嗦 → 得意地眯眼笑
      const tm = pet.modeTime;
      const holding = tm >= MAGIC_HAT && tm < pet.modeDuration - MAGIC_STOW;
      const lift = wandLift(tm);
      const firing = tm >= MAGIC_FIRE && tm < MAGIC_FIRE_END;
      if (skin.floatWalk) torso.dy = -1.5 - lift * 0.25;
      each((pp, part, i) => {
        if (part.role === 'arm') {
          if (part.side === pet.dir) {
            if (holding) {
              pp.dy = -0.5 - lift;
              pp.dx = part.side * 0.3;
            }
          } else {
            pp.dy = 0.5;
          }
        } else if (part.role === 'leg' && firing) {
          // 被往后推：脚底下蹭着地
          pp.dx = -pet.dir * (Math.sin(t * 40 + i) > 0 ? 0.33 : 0);
        }
      });
      if (lift > 0) {
        // 前摇：身子跟着魔杖往后仰，越往后越蓄力
        torso.dx = -pet.dir * 0.3 * lift;
        if (skin.rollWalk) torso.rot = -pet.dir * 0.22 * lift;
        else if (!skin.floatWalk) crouchBy(0.3 * lift);
      } else if (tm >= MAGIC_FIRE - MAGIC_THRUST && tm < MAGIC_FIRE + 0.1) {
        // 往前一戳
        torso.dx = pet.dir * 0.5;
      } else if (firing) {
        torso.dx = -pet.dir * (Math.floor(t * 30) % 2 ? 0.5 : 0.2);
        if (!skin.floatWalk && !skin.rollWalk) crouchBy(0.5);
      }
      if (tm < MAGIC_HAT) {
        look = { x: 0, y: -1 };
      } else if (tm < MAGIC_FIRE_END) {
        look = { x: pet.dir * Math.cos(pet.aim), y: Math.sin(pet.aim) };
        if (firing) eyeSquint = 0.5;
        else if (tm >= MAGIC_DRAW) eyeSquint = 0.7;
      } else {
        eyeSquint = 0.25;
        eyeLookScale = 0;
      }
      hatProps(pet, skin, props);
      if (holding) wandProps(pet, skin, props);
      break;
    }
    case 'sign': {
      // 双手把牌子举过头顶，一颠一颠的
      const k = smoothstep(pet.modeTime / 0.3);
      if (skin.floatWalk) torso.dy = -1.45 + Math.sin(t * 6) * 0.25;
      else if (skin.rollWalk) torso.dy = Math.sin(t * 8) > 0.5 ? -0.35 : 0;
      each((pp, part, i) => {
        if (part.role === 'arm') {
          pp.dy = -2.5 * k;
          pp.dx = -part.side * 0.5 * k;
        } else if (part.role === 'leg') {
          pp.dy = Math.sin(t * 8 + i * Math.PI) > 0.5 ? -0.5 : 0;
        }
      });
      eyeSquint = blinking(t) ? 0.25 : 1.25;
      signProps(pet, skin, props);
      break;
    }
    case 'banana': {
      // Nano Banana：剥开大黄香蕉悬浮炫耀 → 两口吃掉蕉肉 → 把香蕉皮往脚边一丢再滑个旋儿！
      const tm = pet.modeTime;
      const done = pet.bites >= BANANA_BITES.length && tm - BANANA_BITES[BANANA_BITES.length - 1] > 0.25;
      if (skin.floatWalk) torso.dy = -1.5 + Math.sin(t * 6) * 0.3;
      each((pp, part) => {
        if (part.role !== 'arm') return;
        if (tm < 1.45) {
          pp.dy = -2.6 * smoothstep(tm / 0.35);
          pp.dx = -part.side * 0.4;
        } else if (!done) {
          pp.dy = -0.6;
          pp.dx = -part.side * 0.6;
        } else {
          pp.dy = 0.8 + (Math.floor(t * 6) % 2) * 0.4;
        }
      });
      if (tm >= 0.4 && tm < 1.45) {
        if (!skin.floatWalk) torso.dy = Math.sin(t * 10) > 0 ? -0.35 : 0;
        look = { x: 0, y: -1 };
      } else if (done) {
        eyeSquint = 0.25;
        blushProps(skin, props);
        if (skin.floatWalk) torso.rot = smoothstep((tm - 2.55) / 0.65) * Math.PI * 2;
      }
      bananaProps(pet, skin, props);
      break;
    }
    case 'alchemy': {
      // 搓碳原子（6号元素双轨道电子）→ 展开带镧系下岛的元素周期表 → 抛物线一把砸在地上！
      const tm = pet.modeTime;
      const thrown = tm >= ALCHEMY_THROW;
      if (skin.floatWalk) {
        torso.dy = -1.6 + Math.sin(t * 7) * 0.3;
        torso.rot = thrown ? pet.dir * 0.35 * (1 - smoothstep((tm - ALCHEMY_THROW) / 0.5)) : t * 2.2;
      }
      each((pp, part) => {
        if (part.role !== 'arm') return;
        if (!thrown) {
          pp.dx = pet.dir * (part.side === pet.dir ? 1.3 : 0.6);
          pp.dy = -1.2 + Math.sin(t * 14 + part.side) * 0.4;
        } else {
          pp.dx = part.side === pet.dir ? pet.dir * 2.0 : -pet.dir * 0.5;
          pp.dy = part.side === pet.dir ? -1.8 : 0.4;
        }
      });
      torso.dx = thrown ? pet.dir * 0.6 * (1 - smoothstep((tm - ALCHEMY_THROW) / 0.5)) : Math.sin(t * 12) * 0.2;
      look = { x: pet.dir, y: -0.2 };
      alchemyProps(pet, skin, props);
      break;
    }
    case 'scroll': {
      // 百万 Token 超长卷轴：羊皮长卷沿地面哗啦滚出老远，激光束飞速扫读
      const open = smoothstep(pet.modeTime / 0.35) * (1 - smoothstep((pet.modeTime - (pet.modeDuration - 0.4)) / 0.35));
      if (skin.floatWalk) {
        torso.dy = -1.35 + Math.sin(t * 5) * 0.25;
        torso.rot = pet.dir * (0.12 + 0.08 * Math.sin(t * 7.5));
      } else {
        crouchBy(0.9 * open);
      }
      each((pp, part) => {
        if (part.role === 'arm') {
          pp.dx = pet.dir * 0.9 * open;
          pp.dy = 0.8 * open;
        }
      });
      look = { x: pet.dir * (0.5 + 0.5 * Math.sin(t * 9)), y: 0.7 };
      scrollProps(pet, skin, open, props);
      break;
    }
    case 'mcp': {
      // 顶起圆形四色 Google 'G' 徽标猛抖，Gmail/Docs/Sheets/Slides/YouTube/Drive 真图标弹跳撒满地！
      const tm = pet.modeTime;
      const shaking = tm >= 0.65 && tm < 2.4;
      const k = smoothstep(tm / 0.35) * (1 - smoothstep((tm - 3.2) / 0.35));
      if (skin.floatWalk) torso.dy = -1.5;
      if (shaking) {
        torso.dy += Math.sin(t * 28) * 0.45;
        torso.dx = Math.cos(t * 22) * 0.3;
        if (skin.floatWalk) torso.rot = Math.sin(t * 24) * 0.25;
      }
      each((pp, part) => {
        if (part.role === 'arm') {
          pp.dy = (-2.6 + (shaking ? Math.sin(t * 28) * 0.6 : 0)) * k;
          pp.dx = -part.side * 0.4 * k;
        }
      });
      look = shaking ? { x: pet.dir * 0.5, y: 0.8 } : { x: 0, y: -0.8 };
      mcpProps(pet, skin, k, shaking, props);
      break;
    }
    case 'ponder': {
      // Codex 专属 84s 深度思考：星盘自转 + 环绕翡翠光点 + 圆角进度胶囊 → 圆形对勾徽章！
      const tm = pet.modeTime;
      const done = tm >= PONDER_DING;
      if (!done) {
        const pulse = 0.5 + 0.5 * Math.sin(t * 7);
        if (skin.rollWalk) {
          torso.rot = t * 3.4;
          const s = 1 + (pulse - 0.5) * 0.08;
          torso.sx = s;
          torso.sy = s;
        } else {
          crouchBy(0.7 + pulse * 0.35);
        }
        each((pp, part) => {
          if (part.role === 'arm') {
            pp.dx = -part.side * 0.9;
            pp.dy = -0.4;
          }
        });
        eyeSquint = 0.55;
        eyeLookScale = 0;
      } else {
        if (skin.rollWalk) torso.dy = -Math.abs(Math.sin((tm - PONDER_DING) * 9)) * 0.9;
        each((pp, part) => {
          if (part.role === 'arm' && part.side === pet.dir) pp.dy = -2.6;
        });
      }
      ponderProps(pet, skin, props);
      break;
    }
    case 'spout': {
      // 求索鲸头顶冲天水柱喷泉：拍动胸鳍 + 双卷浪花水柱
      const pulse = Math.abs(Math.sin(t * 10));
      crouchBy(0.5 * pulse);
      each((pp, part) => {
        if (part.role === 'arm') {
          pp.dy = -1.2 * pulse;
          pp.dx = part.side * 0.5;
        }
      });
      eyeSquint = 0.25;
      blushProps(skin, props);
      spoutColumnProps(pet, skin, props);
      break;
    }
    case 'dive': {
      // 深度求索：跃起一猛子扎进地面 → 只露出一截分叉蓝鲸大尾巴在地面狂甩 → 破水跃出顶起蓝晶！
      clipFloor = true;
      const tm = pet.modeTime;
      const breaching = pet.modeDuration < 1e5 && tm >= DIVE_BREACH;
      if (tm < DIVE_PLUNGE) {
        const k = tm / DIVE_PLUNGE;
        torso.dy = -2.8 * Math.sin(k * Math.PI * 0.72) + k * k * (skin.grid[1] * 0.85);
        torso.rot = pet.dir * k * 1.15;
        each((pp, part) => {
          if (part.role === 'arm') pp.dy = -1.2;
        });
      } else if (!breaching) {
        // 整个身子埋在地面下，地面上画左右摇摆的大鲸尾与水花泡沫圈
        torso.dy = skin.grid[1] + 6;
        eyeLookScale = 0;
        diveTailProps(pet, skin, props);
      } else {
        const dur = Math.max(0.2, pet.modeDuration - DIVE_BREACH);
        const u = clamp((tm - DIVE_BREACH) / dur, 0, 1);
        if (u < 0.45) {
          const b = u / 0.45;
          torso.dy = (1 - b) * (skin.grid[1] * 0.65) - Math.sin(b * Math.PI) * 3.0;
          torso.rot = -pet.dir * (1 - b) * 0.45;
        } else {
          torso.dy = -Math.abs(Math.sin(t * 8)) * 0.35;
          blushProps(skin, props);
        }
        diveGemProps(pet, skin, props);
      }
      break;
    }
    case 'shove': {
      // 铁山靠 / 屁股猛顶：先蓄力后仰，再往 dir 方向猛撞一记
      const tm = pet.modeTime;
      const lunge = tm < 0.16 ? -smoothstep(tm / 0.16) * 0.6 : (1 - smoothstep((tm - 0.16) / 0.45)) * 1.5;
      torso.dx = pet.dir * lunge;
      if (skin.floatWalk) {
        torso.dy = -1.4;
        torso.rot = pet.dir * lunge * 0.38;
      } else if (skin.rollWalk) {
        torso.rot = pet.dir * lunge * 0.42;
      } else {
        crouchBy(0.4);
      }
      each((pp, part) => {
        if (part.role === 'arm') {
          pp.dx = -pet.dir * 0.6;
          pp.dy = -0.5;
        }
      });
      look = { x: pet.dir, y: 0 };
      break;
    }
    case 'pout': {
      // 鼓腮帮子吃醋跺脚：气鼓鼓抱臂 + 轮流跺脚；浮空星与六花结气呼呼上下蹦跳摇晃
      torso.sx = 1.1 + Math.sin(t * 16) * 0.04;
      if (skin.floatWalk) {
        torso.dy = -1.5 + (Math.sin(t * 14) > 0.3 ? -0.65 : 0);
        torso.rot = Math.sin(t * 14) * 0.22;
      } else if (skin.rollWalk) {
        torso.dy = Math.sin(t * 14) > 0.3 ? -0.65 : 0;
        torso.rot = Math.sin(t * 14) * 0.28;
      }
      each((pp, part, i) => {
        if (part.role === 'arm') {
          pp.dx = -part.side * 0.8;
          pp.dy = -0.4;
        } else if (part.role === 'leg') {
          pp.dy = Math.sin(t * 14 + i * Math.PI) > 0.35 ? -0.9 : 0;
        }
      });
      blushProps(skin, props);
      break;
    }
    case 'highFive': {
      // 面对面跃起击掌：无手图腾则欢快腾空半周/整周回旋庆祝
      const hop = Math.sin(clamp(pet.modeTime / pet.modeDuration, 0, 1) * Math.PI);
      if (skin.floatWalk) {
        torso.dy = -1.6 - 1.5 * hop;
        torso.rot = pet.dir * hop * Math.PI * 0.5;
      } else {
        torso.dy = -1.6 * hop;
        if (skin.rollWalk) torso.rot = pet.dir * hop * Math.PI;
      }
      each((pp, part) => {
        if (part.role === 'arm' && part.side === pet.dir) {
          pp.dy = -2.8 * hop;
          pp.dx = pet.dir * 1.1 * hop;
        } else if (part.role === 'leg') {
          pp.dy = -0.6 * hop;
        }
      });
      look = { x: pet.dir, y: -0.4 };
      break;
    }
    case 'gossip': {
      // 捧茶吃瓜 / 指指点点看戏
      const pointing = Math.floor(pet.modeTime / 1.2) % 2 === 1;
      if (skin.floatWalk) {
        torso.dy = -1.5 + Math.sin(t * 5) * 0.25;
        torso.rot = pointing ? pet.dir * (0.2 + Math.sin(t * 12) * 0.08) : Math.sin(t * 3) * 0.08;
      } else if (skin.rollWalk) {
        torso.rot = pointing ? pet.dir * (0.22 + Math.sin(t * 12) * 0.1) : Math.sin(t * 3) * 0.08;
      }
      each((pp, part) => {
        if (part.role !== 'arm') return;
        if (pointing && part.side === pet.dir) {
          pp.dx = pet.dir * 1.4;
          pp.dy = -0.8 + Math.sin(t * 12) * 0.25;
        } else {
          pp.dx = -part.side * 0.6;
          pp.dy = -0.6;
        }
      });
      look = { x: pet.dir, y: 0.2 };
      if (!pointing) gossipTeaProps(pet, skin, props);
      break;
    }
    case 'carry': {
      // 抱发光卷轴小跑送货：浮空星前倾滑翔护送，六花结顺滑飞轮滚送
      const speed = pet.tuning.walkSpeed * 1.32;
      const phase = (t * speed) / (3 * pet.cell);
      if (skin.floatWalk) {
        torso.dy = -1.55 + Math.sin(phase * Math.PI * 2) * 0.3;
        torso.rot = pet.dir * 0.16;
      } else if (skin.rollWalk) {
        torso.rot = ((t * speed) / (pet.cell * Math.max(4, skin.grid[0] * 0.45))) * pet.dir;
      } else {
        torso.dy = -(Math.sin(phase * Math.PI * 4) > 0 ? 0.5 : 0);
      }
      each((pp, part) => {
        if (part.role === 'leg') {
          pp.dy = -Math.max(0, Math.sin(phase * Math.PI * 2 + (part.order % 2) * Math.PI));
        } else if (part.role === 'arm') {
          pp.dx = pet.dir * 0.6 - part.side * 0.4;
          pp.dy = -0.5;
        }
      });
      carryProps(pet, skin, props);
      break;
    }
  }

  // "当当~" pose：翻滚收尾落地后举手亮相
  if (pet.taDa > 0 && (pet.mode === 'land' || pet.mode === 'idle')) {
    if (skin.floatWalk || skin.rollWalk) torso.rot += Math.sin(t * 12) * 0.2;
    each((pp, part) => {
      if (part.role === 'arm') {
        pp.dy = -2.5;
        pp.dx = part.side * 0.5;
      }
    });
  }

  jointPoses(pet, skin, parts);

  each((pp, part) => {
    if (part.role !== 'eye') return;
    const gaze = part.gaze ?? 1;
    if (openEye !== 0 && part.side === openEye) {
      // 睁一只眼：眼皮慢慢抬起来一半多，瞟光标一眼，再合上
      const since = t - (pet.peekedAt ?? t);
      const lid = Math.min(smoothstep(since / 0.18), smoothstep((SLEEP_PEEK - since) / 0.25));
      pp.dx += look.x * 0.8 * gaze;
      pp.dy += look.y * 0.5 * gaze;
      pp.sy *= 0.2 + 0.65 * lid;
      return;
    }
    pp.dx += look.x * eyeLookScale * gaze;
    pp.dy += look.y * 0.6 * eyeLookScale * gaze;
    pp.sy *= eyeSquint;
  });

  const pose: Pose = { torso, parts, props, face: faceFor(pet), ...(clipFloor ? { clipFloor: true } : {}), ...(openEye ? { openEye } : {}) };
  if (skin.sdf) pose.gaze = look;
  return skin.category === 'humanoid' ? adaptHumanoidPose(pet, skin, pose) : pose;
}

/** 按状态挑表情：被甩、被电挤成 >_<，被摸、庆祝笑开花，炒股赚了得意、亏了掉眼泪…… */
function faceFor(pet: Pet): Expression {
  const tm = pet.modeTime;
  if (pet.taDa > 0 && (pet.mode === 'land' || pet.mode === 'idle')) return 'happy';
  if (pet.groggy > 0 && (pet.mode === 'held' || pet.mode === 'air' || pet.mode === 'idle')) return 'sleep';
  if (pet.mode === 'air' && pet.chute) {
    if (pet.chute.state === 'flipped') return 'cry';
    return pet.chute.t < 0.35 ? 'surprised' : 'happy';
  }
  switch (pet.mode) {
    case 'idle':
      return pet.dizzy > 0 ? 'wince' : 'smile';
    case 'held':
      return pet.dizzy > 1 ? 'wince' : 'surprised';
    case 'air':
      return Math.hypot(pet.vel.x, pet.vel.y) > 2500 ? 'wince' : 'surprised';
    case 'roll':
    case 'splat':
      return 'wince';
    case 'hero':
    case 'cling':
      return 'smug';
    case 'petted':
    case 'sign':
      return 'happy';
    case 'laptop':
    case 'sweep':
      return 'focus';
    case 'stocks':
      return pet.stockMood > 0.25 ? 'smug' : pet.stockMood < -0.25 ? 'cry' : 'focus';
    case 'coin':
    case 'banana': {
      const schedule = pet.mode === 'banana' ? BANANA_BITES : COIN_BITES;
      if (pet.bites >= schedule.length && tm - schedule[schedule.length - 1] > 0.25) return 'happy';
      if (tm < COIN_A) return tm < COIN_S ? 'smile' : 'smug';
      const lastBite = pet.bites > 0 ? schedule[pet.bites - 1] : -Infinity;
      return tm - lastBite < 0.15 ? 'smile' : 'eat';
    }
    case 'alchemy':
      return tm < ALCHEMY_THROW ? 'focus' : 'smug';
    case 'scroll':
    case 'carry':
      return 'focus';
    case 'mcp':
      return tm < 0.8 ? 'smile' : tm < 2.55 ? 'surprised' : 'smug';
    case 'ponder':
      return tm < PONDER_DING ? 'focus' : 'smug';
    case 'spout':
    case 'highFive':
      return 'happy';
    case 'dive':
      return pet.modeDuration < 1e5 && tm >= DIVE_BREACH ? 'happy' : 'focus';
    case 'shove':
    case 'gossip':
      return 'smug';
    case 'pout':
      return 'wince';
    case 'chime': {
      const since = pet.bites > 0 ? tm - (CHIME_LEAD + (pet.bites - 1) * CHIME_GAP) : 1;
      return since < 0.3 ? 'happy' : 'smile';
    }
    case 'stretch':
      return tm > 0.5 && tm < STRETCH_RELEASE ? 'yawn' : 'smile';
    case 'sleep':
      return tm < 0.9 ? 'smile' : 'sleep';
    case 'zap':
      return Math.floor(pet.t * 30) % 2 ? 'wince' : 'surprised';
    case 'knock':
      return 'surprised';
    case 'magic':
      return tm < MAGIC_HAT ? 'surprised' : tm < MAGIC_FIRE ? 'focus' : tm < MAGIC_FIRE_END ? 'smug' : 'happy';
    default:
      return 'smile';
  }
}

/**
 * 有关节的部件：
 * - 手臂：上面的动作都是按 Clawd 的小短手写的"手往上抬几格、往外伸几格"，
 *   这里换算成绕肩膀的角度（抬 3 格 ≈ 举过头顶），平移清零。这样拟人角色不用另写一套动作。
 * - 带 sway 的部件（尾巴、耳朵、呆毛）：自己慢慢晃，走路、AI 思考时晃得快，飞在空中往后甩。
 */
function jointPoses(pet: Pet, skin: Skin, parts: PartPose[]) {
  const v = pet.mode === 'held' ? pet.holdVel ?? pet.vel : pet.vel;
  const drag = pet.mode === 'air' || pet.mode === 'held' ? clamp(-v.x / 1500, -1, 1) : 0;
  skin.parts.forEach((part, i) => {
    if (!part.pivot) return;
    const pp = parts[i];
    if (part.role === 'arm') {
      const raise = -pp.dy;
      const out = pp.dx * part.side;
      // 最多抬到 135°：Q 版的手臂短，再往上就藏到头后面去了，举成"\o/"才看得见
      const up = raise > 0 ? clamp(raise / 3, 0, 1) * Math.PI * 0.75 : 0;
      pp.rot += -part.side * (up + out * 0.4);
      pp.dx = 0;
      pp.dy = 0;
    }
    if (part.sway) {
      const { amp, speed = 0.5, phase = 0 } = part.sway;
      // 走路晃得快；AI 在思考时甩得更快（DeepSeek Harness 思考时那条尾巴就是这么甩的）
      const rate = pet.mode === 'walk' ? 2.5 : pet.agentMood === 'thinking' ? 4 : 1;
      const deg = amp * Math.sin((pet.t * speed * rate + phase) * Math.PI * 2) + amp * 1.5 * drag;
      pp.rot += (deg * Math.PI) / 180;
    }
  });
}

/**
 * 宠物本地坐标（格子单位，原点在网格中心）→ 世界坐标（CSS px）。
 * unit 由渲染器给出（取整到整数设备像素后的实际格子大小）。
 */
export function bodyTransform(pet: Pet, unit: number, category: SkinCategory = 'creature'): Affine {
  const T = pet.tuning;
  const cx = pet.pos.x + pet.visOffset.x;
  const cy = pet.pos.y + pet.visOffset.y;
  const rot = pet.rot + pet.visRot;
  let m = mul(translate(cx, cy), mul(rotate(rot), scale(unit)));

  let deform: Affine | null = null;
  let px = cx;
  let py = cy;

  if (pet.mode === 'air') {
    const sp = Math.hypot(pet.vel.x, pet.vel.y);
    const k = 1 + Math.min(category === 'humanoid' ? Math.min(T.maxStretch, 0.16) : T.maxStretch, sp * T.stretchPerSpeed);
    if (k > 1.001) deform = squashAlong(Math.atan2(pet.vel.y, pet.vel.x), k);
  } else if (pet.mode === 'held') {
    const pivot = pet.holdPivot;
    if (pivot) {
      px = pivot.x;
      py = pivot.y;
    }
    if (T.holdStretch > 0) deform = squashAlong(rot + Math.PI / 2, 1 + Math.min(T.holdStretch, category === 'humanoid' ? 0.1 : T.holdStretch));
  } else if (pet.grounded) {
    // 贴着面时以接触点为锚，压扁时脚不离地
    const n = NORMAL[pet.side];
    const r = pet.mode === 'roll' ? pet.rollRadius : pet.halfH;
    px = cx - n.x * r;
    py = cy - n.y * r;
  }
  // 站在移动窗口上的惯性后仰，同样绕脚底转
  if (Math.abs(pet.lean) > 1e-3) deform = deform ? mul(deform, rotate(pet.lean)) : rotate(pet.lean);

  // Context 吃撑变胖：绕脚底锚点横向圆润鼓起，压缩上下文后恢复苗条
  if (pet.bloat > 0.005) {
    const fat = pet.bloat * (category === 'humanoid' ? 0.14 : 0.28);
    const bloatMat: Affine = { a: 1 + fat, b: 0, c: 0, d: 1 - fat * 0.18, e: 0, f: 0 };
    deform = deform ? mul(bloatMat, deform) : bloatMat;
  }

  const limit = category === 'humanoid' ? Math.min(T.maxSquash, 0.2) : T.maxSquash;
  const s = clamp(pet.squash, -limit, limit);
  if (Math.abs(s) > 1e-3) {
    const sq = squashAlong(pet.squashAngle, 1 - s);
    deform = deform ? mul(sq, deform) : sq;
  }
  if (deform) m = mul(translate(px, py), mul(deform, mul(translate(-px, -py), m)));
  return m;
}
