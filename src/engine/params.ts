// 所有"手感"参数集中在这里。调教面板根据 PARAM_DEFS 自动生成控件。
// 长度单位：逻辑像素 (CSS px)；时间单位：秒；速度：px/s。

export const DEFAULT_TUNING = {
  // 时间
  timeScale: 1,

  // 重力与空气
  gravity: 2600,
  fallGravityMul: 1.35,
  apexSpeed: 220,
  apexGravityMul: 0.45,
  airDrag: 0.12,
  maxSpeed: 6500,

  // 投掷
  throwWindowMs: 80,
  throwMul: 0.95,
  maxThrowSpeed: 5200,
  throwSpin: 0.0035,
  angularDrag: 0.5,
  airRighting: 7,
  rightingDistance: 240,

  // 抓取（钟摆）
  holdPendulumLength: 80,
  holdDamping: 3,
  holdAccelInfluence: 1,
  holdStretch: 0.08,
  dizzySpin: 14,

  // 落地
  bounceSpeed: 650,
  floorRestitution: 0.38,
  floorFriction: 0.7,
  rollSpeed: 850,
  rollBias: 0.55,
  rollFriction: 1300,
  rollEndSpeed: 170,
  rollPopHop: 700,
  heroSpeed: 1900,
  splatSpeed: 3300,
  softLandHold: 0.2,
  heroHold: 0.75,
  splatHold: 1.3,

  // 墙与天花板
  wallClingSpeed: 1500,
  ceilingClingSpeed: 1250,
  wallRestitution: 0.45,
  clingHold: 0.45,
  climbSpeed: 110,
  wallJumpSpeed: 950,
  surfaceStayMin: 3,
  surfaceStayMax: 9,

  // 窗口平台
  gripStart: 30000,
  gripStop: 5000,
  flingSlip: 500,
  flingLift: 260,
  flingBoost: 1.25,
  flingHop: 350,
  carryLean: 0.0006,
  carrierWindowMs: 40,
  stepOffChance: 0.35,
  platformJumpChance: 0.3,
  platformJumpMax: 450,

  // 顿帧
  hitstopHero: 0.09,
  hitstopSplat: 0.14,
  hitstopCling: 0.07,

  // 形变
  stretchPerSpeed: 0.00012,
  maxStretch: 0.45,
  squashStiffness: 520,
  squashDamping: 15,
  impactSquash: 0.00022,
  maxSquash: 0.6,
  snapSmoothing: 16,

  // 行为
  walkSpeed: 70,
  idleMin: 1.5,
  idleMax: 5,
  walkMin: 1.5,
  walkMax: 4,
  climbChance: 0.5,
  ceilingChance: 0.4,

  // 小动作与多宠剧场
  activityChance: 0.35,
  laptopMin: 6,
  laptopMax: 14,
  rubFlips: 3,
  arenaAuto: 1,
  arenaStaySec: 12,
  contextBloat: 1,

  // 跳伞与睡觉
  chuteChance: 0.35,
  umbrellaChance: 0.2,
  chuteMinHeight: 320,
  chuteFallSpeed: 130,
  sleepAfter: 180,

  // 避让输入框
  avoidInput: 1,
  inputMargin: 24,
  fleeSpeedMul: 2.4,

  // 外观
  petScale: 6,
  artRes: 3,
  trail: 1,
  trailSpeed: 1400,
  particles: 1,
  hitPadding: 8,
  wheelResize: 0,
  idleFps: 30,

  // 调试显示
  showHitbox: 0,
  showVelocity: 0,
  simScreens: 0,
};

export type Tuning = typeof DEFAULT_TUNING;
export type TuningKey = keyof Tuning;

/** 参数分组。分组和参数的名字、说明按语言放在 src/i18n/ 里 */
export type ParamGroup =
  | 'time' | 'air' | 'throw' | 'hold' | 'land' | 'wall' | 'window' | 'hitstop' | 'deform'
  | 'behavior' | 'antics' | 'nap' | 'avoid' | 'look' | 'debug';

export interface ParamDef {
  key: TuningKey;
  group: ParamGroup;
  min: number;
  max: number;
  step: number;
  kind?: 'range' | 'bool';
}

const r = (group: ParamGroup, key: TuningKey, min: number, max: number, step: number): ParamDef => ({
  group,
  key,
  min,
  max,
  step,
});
const b = (group: ParamGroup, key: TuningKey): ParamDef => ({ group, key, min: 0, max: 1, step: 1, kind: 'bool' });

export const PARAM_DEFS: ParamDef[] = [
  r('time', 'timeScale', 0.05, 2, 0.05),

  r('air', 'gravity', 200, 8000, 50),
  r('air', 'fallGravityMul', 1, 3, 0.05),
  r('air', 'apexSpeed', 0, 800, 10),
  r('air', 'apexGravityMul', 0.05, 1, 0.05),
  r('air', 'airDrag', 0, 3, 0.01),
  r('air', 'maxSpeed', 1000, 15000, 100),

  r('throw', 'throwWindowMs', 16, 250, 4),
  r('throw', 'throwMul', 0.2, 3, 0.05),
  r('throw', 'maxThrowSpeed', 500, 12000, 100),
  r('throw', 'throwSpin', 0, 0.02, 0.0005),
  r('throw', 'angularDrag', 0, 5, 0.05),
  r('throw', 'airRighting', 0, 30, 0.5),
  r('throw', 'rightingDistance', 0, 800, 10),

  r('hold', 'holdPendulumLength', 10, 400, 5),
  r('hold', 'holdDamping', 0, 20, 0.1),
  r('hold', 'holdAccelInfluence', 0, 3, 0.05),
  r('hold', 'holdStretch', 0, 0.4, 0.01),
  r('hold', 'dizzySpin', 2, 40, 0.5),

  r('land', 'bounceSpeed', 0, 3000, 10),
  r('land', 'floorRestitution', 0, 0.95, 0.01),
  r('land', 'floorFriction', 0, 1, 0.01),
  r('land', 'rollSpeed', 100, 4000, 10),
  r('land', 'rollBias', 0, 2, 0.05),
  r('land', 'rollFriction', 100, 6000, 50),
  r('land', 'rollEndSpeed', 20, 800, 10),
  r('land', 'rollPopHop', 0, 2000, 10),
  r('land', 'heroSpeed', 500, 6000, 50),
  r('land', 'splatSpeed', 1000, 10000, 50),
  r('land', 'softLandHold', 0, 1, 0.01),
  r('land', 'heroHold', 0, 3, 0.05),
  r('land', 'splatHold', 0, 4, 0.05),

  r('wall', 'wallClingSpeed', 100, 6000, 50),
  r('wall', 'ceilingClingSpeed', 100, 6000, 50),
  r('wall', 'wallRestitution', 0, 0.95, 0.01),
  r('wall', 'clingHold', 0, 2, 0.05),
  r('wall', 'climbSpeed', 10, 600, 5),
  r('wall', 'wallJumpSpeed', 100, 3000, 25),
  r('wall', 'surfaceStayMin', 0, 30, 0.5),
  r('wall', 'surfaceStayMax', 0, 60, 0.5),

  r('window', 'gripStart', 1000, 100000, 500),
  r('window', 'gripStop', 500, 50000, 250),
  r('window', 'flingSlip', 50, 3000, 10),
  r('window', 'flingLift', 20, 2000, 10),
  r('window', 'flingBoost', 0.5, 3, 0.05),
  r('window', 'flingHop', 0, 1500, 10),
  r('window', 'carryLean', 0, 0.003, 0.0001),
  r('window', 'carrierWindowMs', 16, 200, 4),
  r('window', 'stepOffChance', 0, 1, 0.05),
  r('window', 'platformJumpChance', 0, 1, 0.05),
  r('window', 'platformJumpMax', 50, 1200, 10),

  r('hitstop', 'hitstopHero', 0, 0.4, 0.005),
  r('hitstop', 'hitstopSplat', 0, 0.4, 0.005),
  r('hitstop', 'hitstopCling', 0, 0.4, 0.005),

  r('deform', 'stretchPerSpeed', 0, 0.0006, 0.00001),
  r('deform', 'maxStretch', 0, 1, 0.01),
  r('deform', 'squashStiffness', 50, 2000, 10),
  r('deform', 'squashDamping', 0, 60, 0.5),
  r('deform', 'impactSquash', 0, 0.001, 0.00001),
  r('deform', 'maxSquash', 0, 0.9, 0.01),
  r('deform', 'snapSmoothing', 1, 60, 1),

  r('behavior', 'walkSpeed', 0, 400, 5),
  r('behavior', 'idleMin', 0, 20, 0.5),
  r('behavior', 'idleMax', 0, 30, 0.5),
  r('behavior', 'walkMin', 0, 20, 0.5),
  r('behavior', 'walkMax', 0, 30, 0.5),
  r('behavior', 'climbChance', 0, 1, 0.05),
  r('behavior', 'ceilingChance', 0, 1, 0.05),

  r('antics', 'activityChance', 0, 1, 0.05),
  r('antics', 'laptopMin', 1, 60, 0.5),
  r('antics', 'laptopMax', 1, 120, 0.5),
  r('antics', 'rubFlips', 1, 8, 1),
  b('antics', 'arenaAuto'),
  r('antics', 'arenaStaySec', 0, 120, 1),
  b('antics', 'contextBloat'),

  r('nap', 'chuteChance', 0, 1, 0.05),
  r('nap', 'umbrellaChance', 0, 1, 0.05),
  r('nap', 'chuteMinHeight', 150, 1000, 10),
  r('nap', 'chuteFallSpeed', 40, 600, 10),
  r('nap', 'sleepAfter', 0, 1800, 10),

  b('avoid', 'avoidInput'),
  r('avoid', 'inputMargin', 0, 200, 2),
  r('avoid', 'fleeSpeedMul', 1, 6, 0.1),

  r('look', 'petScale', 2, 16, 0.5),
  r('look', 'artRes', 1, 4, 1),
  b('look', 'trail'),
  r('look', 'trailSpeed', 200, 6000, 50),
  b('look', 'particles'),
  r('look', 'hitPadding', 0, 40, 1),
  b('look', 'wheelResize'),
  r('look', 'idleFps', 5, 120, 1),

  b('debug', 'showHitbox'),
  b('debug', 'showVelocity'),
  b('debug', 'simScreens'),
];

/**
 * 一个精灵像素占多少设备像素。像素风渲染要求它是整数，所以 petScale 实际会被量化。
 */
export function spritePixel(T: Pick<Tuning, 'petScale' | 'artRes'>, dpr: number): number {
  const artRes = Math.max(1, Math.round(T.artRes));
  return Math.max(1, Math.round((T.petScale * dpr) / artRes));
}

/**
 * 一个皮肤格子实际画出来的边长（CSS 像素）。物理碰撞盒也用它，保证和画出来的一样大。
 * 平滑画风的皮肤不用对齐像素，就是 petScale 本身。
 */
export function cellSize(T: Pick<Tuning, 'petScale' | 'artRes'>, dpr: number, pixelArt = true): number {
  if (!pixelArt) return T.petScale;
  return (spritePixel(T, dpr) * Math.max(1, Math.round(T.artRes))) / dpr;
}

export function mergeTuning(base: Tuning, patch: Partial<Record<string, unknown>> | null | undefined): Tuning {
  const out = { ...base };
  if (!patch) return out;
  for (const key of Object.keys(base) as TuningKey[]) {
    const v = patch[key];
    if (typeof v === 'number' && Number.isFinite(v)) out[key] = v;
  }
  return out;
}
