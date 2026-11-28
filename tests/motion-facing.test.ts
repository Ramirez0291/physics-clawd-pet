import { describe, expect, it } from 'vitest';
import { DEFAULT_TUNING } from '../src/engine/params';
import { Pet, UPRIGHT, type Side } from '../src/engine/pet';
import { bodyTransform } from '../src/engine/pose';
import { motionFrameIndex, motionMirrored } from '../src/render/motions';
import { findSkin } from '../src/skin/registry';

const skin = findSkin('miss-claude');
const walk = skin.motions!.walk!;
const sides: Side[] = ['floor', 'left', 'right', 'ceiling'];
function make() {
  const pet = new Pet({ ...DEFAULT_TUNING, walkSpeed: 40, climbSpeed: 50, activityChance: 0 }, skin.grid,
    [{ left: -1000, top: 0, right: 0, bottom: 700 }, { left: 0, top: 0, right: 1000, bottom: 700 }], () => 0.5);
  pet.setGrid(skin.grid, { pixelArt: skin.pixelArt, actions: skin.actions });
  pet.placeOnFloor(500);
  return pet;
}

describe('拟人贴图沿面朝向', () => {
  for (const side of sides) for (const dir of [-1, 1] as const) {
    it(`${side} / ${dir}：画面面向与真实移动方向一致`, () => {
      const pet = make();
      pet.mode = 'walk'; pet.modeDuration = 100; pet.side = side; pet.dir = dir;
      pet.surfaceStay = 100; pet.rot = UPRIGHT[side]; pet.visRot = 0;
      pet.pos = side === 'right' ? { x: 1000 - pet.halfH, y: 350 }
        : side === 'left' ? { x: -1000 + pet.halfH, y: 350 }
        : { x: 500, y: side === 'floor' ? 700 - pet.halfH : pet.halfH };
      const before = { ...pet.pos };
      pet.step(1 / 120, null);
      expect(pet.mode).toBe('walk');
      const dx = pet.pos.x - before.x, dy = pet.pos.y - before.y;
      expect(Math.hypot(dx, dy)).toBeGreaterThan(0);
      const m = bodyTransform(pet, 1, skin.category);
      const facing = (walk.facing ?? 1) * (motionMirrored(walk, side, dir) ? -1 : 1);
      // 屏幕上鼻子朝向的矢量与实际位移必须同向，包括右墙向上/向下、倒挂的天花板。
      expect((m.a * facing) * dx + (m.b * facing) * dy).toBeGreaterThan(0);
    });
  }

  it('从左屏走到右屏时不会额外翻转贴图', () => {
    const pet = make(); pet.placeOnFloor(-10); pet.mode = 'walk'; pet.modeDuration = 100; pet.dir = 1;
    for (let i = 0; i < 120; i++) {
      pet.step(1 / 120, null);
      expect(pet.side).toBe('floor');
      expect(motionMirrored(walk, pet.side, pet.dir)).toBe(false);
    }
    expect(pet.pos.x).toBeGreaterThan(0);
    expect(pet.screen.left).toBe(0);
  });

  it('朝左绘制的原始爬墙素材也能正确适配右墙', () => {
    const cling = skin.motions!.cling!;
    const localFacing = (cling.facing ?? 1) * (motionMirrored(cling, 'right', 1) ? -1 : 1);
    expect(Math.sin(UPRIGHT.right) * localFacing).toBeGreaterThan(0);
  });
});

describe('伸懒腰动作序列', () => {
  it.each(['miss-claude', 'gemini', 'codex'])('%s 的中间帧保留伸懒腰的关键帧时点和收尾', (id) => {
    const pet = make(); pet.cue('stretch');
    const motion = findSkin(id).motions!.stretch!;
    const stride = motion.samplesPerFrame!;
    expect(stride).toBeGreaterThan(1);
    expect(motion.frames).toHaveLength(3 * stride + 1);
    expect(motion.frames[1].src).toContain('inbetweens.webp');
    const frames = [0, 0.81, 1.61, 2.41, 3.19, 8].map((t) => {
      pet.modeTime = t;
      return motionFrameIndex(motion, pet);
    });
    expect(frames).toEqual([0, stride, 2 * stride, 3 * stride, 3 * stride, 3 * stride]);
  });

  it.each(['miss-claude', 'gemini', 'codex'])('%s 走路连续循环，补帧保留原步频', (id) => {
    const motion = findSkin(id).motions!.walk!;
    const pet = make(); pet.mode = 'walk'; pet.modeTime = 0.5;
    const stride = motion.samplesPerFrame!;
    const interval = 1 / motion.fps!;
    expect(motion.frames).toHaveLength(4 * stride);
    pet.modeTime = interval * 0.49;
    expect(motionFrameIndex(motion, pet)).toBeGreaterThan(0);
    expect(motionFrameIndex(motion, pet)).toBeLessThan(stride);
    pet.modeTime = interval * 4.01;
    expect(motionFrameIndex(motion, pet)).toBe(0);
  });
});

describe('表情和桌面动作按原画逐帧播放', () => {
  it.each(['codex', 'gemini', 'miss-claude'])('%s 的桌面动作不走自动补帧', (id) => {
    const { motions } = findSkin(id);
    for (const action of ['read', 'write', 'think', 'laptop', 'love', 'celebrate'] as const) {
      const motion = motions?.[action];
      if (!motion) continue;
      expect(motion.samplesPerFrame).toBeUndefined();
      expect(motion.frames.every(frame => !(frame.src ?? motion.src).includes('inbetweens.webp'))).toBe(true);
    }
  });

  it.each([
    ['codex', 'read', 'read-turn.png', 24],
    ['gemini', 'write', 'write-cycle.png', 12],
  ] as const)('%s 的 %s 直接播放八张整帧，停顿也在播放序列里', (id, action, src, frameCount) => {
    const motion = findSkin(id).motions![action]!;
    expect(motion.src).toContain(src);
    expect(motion.fps).toBe(10);
    expect(motion.frames).toHaveLength(frameCount);
    expect(new Set(motion.frames.map(frame => frame.crop.join(','))).size).toBe(8);
    expect(motionFrameIndex(motion, { ...make(), modeTime: frameCount / 10 })).toBe(0);
  });
});
