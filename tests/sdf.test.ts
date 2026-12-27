import { describe, expect, it } from 'vitest';
import { DEFAULT_TUNING } from '../src/engine/params';
import { Pet, SLEEP_DOZE } from '../src/engine/pet';
import { computePose } from '../src/engine/pose';
import { drawIcon, IconAnimator, iconTarget } from '../src/render/icon';
import { createField } from '../src/render/sdf';
import { findSkin } from '../src/skin/registry';
import { EXPRESSIONS } from '../src/skin/types';

function icon(id: string) {
  const skin = findSkin(id);
  const pet = new Pet(DEFAULT_TUNING, skin.grid, { left: 0, top: 0, right: 800, bottom: 600 });
  pet.setGrid(skin.grid, skin);
  pet.placeOnFloor(400);
  const animator = new IconAnimator();
  const sample = () => animator.sample(pet, computePose(pet, skin), skin.sdf!);
  const target = () => iconTarget(pet, computePose(pet, skin), skin.sdf!);
  return { pet, skin, sample, target };
}

function makeStubContext() {
  let depth = 0;
  let maxNaN = false;
  const check = (...nums: number[]) => {
    for (const v of nums) if (!Number.isFinite(v)) maxNaN = true;
  };
  const noop = () => {};
  const ctx = {
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    lineCap: 'round',
    lineJoin: 'round',
    globalAlpha: 1,
    imageSmoothingQuality: 'high',
    save: () => { depth++; },
    restore: () => { depth--; },
    translate: (x: number, y: number) => check(x, y),
    rotate: (a: number) => check(a),
    transform: (...m: number[]) => m.forEach((v) => check(v)),
    scale: (x: number, y: number) => check(x, y),
    drawImage: (_img: unknown, x: number, y: number, w: number, h: number) => check(x, y, w, h),
    createRadialGradient: () => ({ addColorStop: noop }),
    beginPath: noop,
    closePath: noop,
    clip: noop,
    fill: noop,
    stroke: noop,
    moveTo: (x: number, y: number) => check(x, y),
    lineTo: (x: number, y: number) => check(x, y),
    quadraticCurveTo: (cx: number, cy: number, x: number, y: number) => check(cx, cy, x, y),
    bezierCurveTo: (c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number) => check(c1x, c1y, c2x, c2y, x, y),
    arc: (x: number, y: number, r: number, a0: number, a1: number) => {
      check(x, y, r, a0, a1);
      if (r < 0) maxNaN = true;
    },
    ellipse: (x: number, y: number, rx: number, ry: number) => {
      check(x, y, rx, ry);
      if (rx < 0 || ry < 0) maxNaN = true;
    },
  };
  return {
    ctx: ctx as unknown as CanvasRenderingContext2D,
    get depth() { return depth; },
    get hasInvalid() { return maxNaN; },
  };
}

describe('图标轮廓', () => {
  it('星尖收起、两脚长出，脸部始终实心，变化可逆且夹紧越界 morph', () => {
    const field = createField('star', 101);
    const start = field(0).slice();
    const alpha = (data: Uint8ClampedArray, x: number, y: number) => data[(101 * y + x) * 4 + 3];
    expect(alpha(start, 50, 96)).toBe(255);
    expect(alpha(start, 82, 74)).toBe(0);
    for (let i = 0; i <= 20; i++) {
      const frame = field(i / 20);
      expect(alpha(frame, 50, 50)).toBe(255);
      expect(alpha(frame, 0, 0)).toBe(0);
    }
    const arch = field(1).slice();
    expect(alpha(arch, 50, 96)).toBe(0);
    expect(alpha(arch, 82, 74)).toBe(255);
    expect(field(-0.5)).toEqual(start);
    expect(field(1.5)).toEqual(arch);
    expect(field(0)).toEqual(start);
  });

  it('终端云为白底贴纸配深灰描边，四角透明', () => {
    const pixels = createField('cloud', 96)(0);
    const alpha = pixels.filter((_, i) => i % 4 === 3);
    expect(alpha[0]).toBe(0);
    const center = (48 * 96 + 48) * 4;
    expect(pixels[center + 3]).toBe(255);
    expect(pixels[center]).toBeGreaterThan(240);
    expect(pixels[center + 1]).toBeGreaterThan(240);
    expect(pixels[center + 2]).toBeGreaterThan(240);
    for (let i = 0; i < 6; i++) {
      const angle = Math.PI / 12 + i * Math.PI / 3;
      const x = Math.floor(48 + 43 * Math.cos(angle));
      const y = Math.floor(48 + 43 * Math.sin(angle));
      const idx = (y * 96 + x) * 4;
      expect(pixels[idx + 3]).toBe(255);
      expect(pixels[idx]).toBeLessThan(120);
    }
    expect(alpha.some(a => a > 0 && a < 255)).toBe(true);
  });
});

describe.each(['gemini-star', 'knotty'])('%s 表情与绘制', (id) => {
  it('跟踪光标，思考时抬眼，被拎起时张嘴，摸头时笑', () => {
    const { pet, target } = icon(id);
    pet.t = 3;
    pet.cursor = { x: 200, y: pet.pos.y };
    expect(target().x).toBeLessThan(0);
    pet.cursor.x = 600;
    expect(target().x).toBeGreaterThan(0);
    pet.setAgentMood('thinking');
    expect(target().y).toBeLessThan(0);
    pet.mode = 'held';
    expect(target().mouth).toBeGreaterThan(0.1);
    pet.mode = 'petted';
    expect(target()).toMatchObject({ left: 0, right: 0, arc: 1 });
  });

  it('睡着以后只睁开光标一侧的眼睛', () => {
    const { pet, target } = icon(id);
    pet.setUserIdle(300000);
    expect(pet.perform('sleep')).toBe(true);
    for (let i = 0; i <= SLEEP_DOZE * 120; i++) pet.step(1 / 120, null);
    expect(target()).toMatchObject({ left: 0, right: 0 });
    pet.step(1 / 120, { x: pet.pos.x + 25, y: pet.pos.y });
    expect(target().right).toBeGreaterThan(0);
    expect(target().left).toBe(0);
  });

  it('进入工作时逐渐变形，离开后还原', () => {
    const { pet, sample } = icon(id);
    const key = id === 'knotty' ? 'terminal' : 'morph';
    pet.t = 1.4;
    expect(sample()[key]).toBe(0);
    pet.setAgentMood('working');
    pet.step(1 / 30, null);
    const changing = sample()[key];
    expect(changing).toBeGreaterThan(0);
    expect(changing).toBeLessThan(1);
    for (let i = 0; i < 30; i++) {
      pet.step(1 / 30, null);
      sample();
    }
    expect(sample()[key]).toBeGreaterThan(0.99);
    pet.placeOnFloor(400);
    pet.setAgentMood('idle');
    pet.step(1 / 30, null);
    expect(sample()[key]).toBeLessThan(0.99);
  });

  it('全部表情在 Canvas 上绘制无 NaN 且 save/restore 配平', () => {
    const origDoc = globalThis.document;
    const origImg = globalThis.ImageData;
    globalThis.document = {
      createElement: () => ({ width: 0, height: 0, getContext: () => ({ putImageData() {} }) }),
    } as unknown as Document;
    globalThis.ImageData = class {
      constructor(public data: Uint8ClampedArray, public width: number, public height: number) {}
    } as unknown as typeof ImageData;
    try {
      const { pet, skin } = icon(id);
      const animator = new IconAnimator();
      const stub = makeStubContext();
      const pose = computePose(pet, skin);
      for (const face of EXPRESSIONS) {
        const frame = animator.sample(pet, { ...pose, face }, skin.sdf!);
        drawIcon(stub.ctx, skin.sdf!, frame);
        expect(stub.depth).toBe(0);
        expect(stub.hasInvalid).toBe(false);
        pet.t += 1 / 60;
      }
    } finally {
      globalThis.document = origDoc;
      globalThis.ImageData = origImg;
    }
  });
});

it('四角星思考自转临近 ±π 时触发变身不会跨边界单帧跳变', () => {
  const { pet, skin } = icon('gemini-star');
  const animator = new IconAnimator();
  const basePose = computePose(pet, skin);
  pet.t = 1.0;
  // 先把旋转稳到接近 +π（模拟思考自转经过半圈）
  const spinPose = { ...basePose, torso: { ...basePose.torso, rot: Math.PI - 0.05 } };
  let prev = animator.sample(pet, spinPose, 'star').rotation;
  expect(prev).toBeGreaterThan(3.0);

  // 摸头触发 morph → 1，同时物理躯干带负向微倾：应单向平滑收束回正，绝不跨 ±π 跳到负半周
  pet.mode = 'petted';
  const petPose = { ...basePose, face: 'happy' as const, torso: { ...basePose.torso, rot: -0.45 } };
  for (let i = 0; i < 40; i++) {
    pet.t += 1 / 60;
    const cur = animator.sample(pet, petPose, 'star').rotation;
    expect(Math.abs(cur - prev)).toBeLessThan(1.0);
    if (prev > 0) expect(cur).toBeLessThanOrEqual(prev);
    prev = cur;
  }
  expect(Math.abs(prev)).toBeLessThan(0.1);
});

it('四角星吃香蕉道具跟随悬浮躯干，对齐小脸嘴位', () => {
  const { pet, skin } = icon('gemini-star');
  pet.mode = 'banana';
  pet.modeTime = 2.0;
  const pose = computePose(pet, skin);
  expect(pose.props.length).toBeGreaterThan(0);
  expect(pose.props.every((p) => p.torso)).toBe(true);
});

it('Codex 默认显示 >_，左右看时变成小脸，随后回到提示符', () => {
  const { pet, target } = icon('knotty');
  expect(target().terminal).toBe(1);
  pet.t = 1.5;
  expect(target().terminal).toBe(0);
  pet.t = 4;
  expect(target().terminal).toBe(1);
});

it('连眨两次，中间睁眼，待机视线会左右移动', () => {
  const { pet, sample, target } = icon('knotty');
  expect([0.78, 0.96, 1.11].map(t => { pet.t = t; return sample().blink; })).toEqual([1, 0, 1]);
  pet.t = 1.5;
  expect(target().x).toBeLessThan(0);
  pet.t = 2.1;
  expect(target().x).toBeGreaterThan(0);
});
