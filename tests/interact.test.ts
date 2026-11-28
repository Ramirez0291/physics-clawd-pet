import { describe, expect, it } from 'vitest';
import { DuoDirector } from '../src/engine/interact';
import { DEFAULT_TUNING } from '../src/engine/params';
import { Pet, type Platform } from '../src/engine/pet';
import { findSkin } from '../src/skin/registry';

const STEP = 1 / 120;
const BOUNDS = { left: 0, top: 0, right: 1200, bottom: 720 };

function makePair() {
  const gemini = findSkin('gemini');
  const claude = findSkin('miss-claude');
  const tuning = { ...DEFAULT_TUNING, activityChance: 0, idleMin: 30, idleMax: 30, platformJumpChance: 0 };
  const a = new Pet(tuning, gemini.grid, BOUNDS, () => 0.5);
  const b = new Pet(tuning, claude.grid, BOUNDS, () => 0.5);
  a.setGrid(gemini.grid, { pixelArt: gemini.pixelArt, actions: gemini.actions, windowPlay: gemini.windowPlay });
  b.setGrid(claude.grid, { pixelArt: claude.pixelArt, actions: claude.actions, windowPlay: claude.windowPlay });
  a.placeOnFloor(400);
  b.placeOnFloor(800);
  return { a, b, dir: new DuoDirector(() => 0.5) };
}

function advance(seconds: number, a: Pet, b: Pet, dir: DuoDirector) {
  const all = [];
  for (let i = 0; i < Math.round(seconds / STEP); i++) {
    a.step(STEP, null);
    b.step(STEP, null);
    dir.step(STEP, a, b);
    a.consumeEvents();
    b.consumeEvents();
    dir.consumeFx();
    all.push(...dir.consumeEvents());
  }
  return all;
}

describe('双宠同屏互动（DuoDirector）', () => {
  it('保龄球互砸：高速飞向另一只时会撞飞对方并传递动量', () => {
    const { a, b, dir } = makePair();
    b.placeOnFloor(700);
    a.launch({ x: 520, y: b.pos.y - 20, vx: 1100, vy: -120, rot: 0, angVel: 8 });
    const events = advance(0.5, a, b, dir);
    expect(events.some((e) => e.kind === 'bowling' && e.actor === 0 && e.target === 1)).toBe(true);
    expect(b.dizzy).toBeGreaterThan(0);
  });

  it('窗台狭路相逢：同一窗口顶边迎面相遇会把靠边缘的一只挤下窗台', () => {
    const { a, b, dir } = makePair();
    const plat: Platform = { id: 1, x0: 200, x1: 560, y: 300 };
    a.setPlatforms([plat]);
    b.setPlatforms([plat]);
    a.side = 'floor';
    b.side = 'floor';
    a.support = plat;
    b.support = plat;
    a.pos = { x: 350, y: plat.y - a.halfH };
    b.pos = { x: 480, y: plat.y - b.halfH };
    a.dir = 1;
    b.dir = -1;
    a.mode = 'walk';
    b.mode = 'walk';
    a.modeDuration = 4;
    b.modeDuration = 4;

    const events = advance(1.8, a, b, dir);
    expect(events.some((e) => e.kind === 'shove' && e.actor === 0 && e.target === 1)).toBe(true);
    expect(b.support).toBeNull();
  });

  it('AI 结对围观：一方敲代码时，另一方走近并切入围观状态', () => {
    const { a, b, dir } = makePair();
    a.placeOnFloor(420);
    b.placeOnFloor(720);
    expect(a.perform('laptop')).toBe(true);
    dir.triggerSpectate(0, a, b);
    const events = advance(3.5, a, b, dir);
    expect(events.some((e) => e.kind === 'spectate' && e.actor === 1 && e.target === 0)).toBe(true);
    expect(Math.abs(b.pos.x - a.pos.x)).toBeLessThan(260);
  });

  it('报错连带漏电：一方近距离被电时，另一方也会被电到', () => {
    const { a, b, dir } = makePair();
    a.placeOnFloor(540);
    b.placeOnFloor(650);
    a.cue('zap');
    const events = advance(0.4, a, b, dir);
    expect(events.some((e) => e.kind === 'chain-zap' && e.actor === 0 && e.target === 1)).toBe(true);
    expect(b.mode).toBe('zap');
  });

  it('双人同步庆祝：一方庆祝起跳撒彩纸，旁边的一方延迟跟着一起庆祝', () => {
    const { a, b, dir } = makePair();
    a.placeOnFloor(520);
    b.placeOnFloor(660);
    a.cue('celebrate');
    const events = advance(0.5, a, b, dir);
    expect(events.some((e) => e.kind === 'dual-celebrate' && e.actor === 0 && e.target === 1)).toBe(true);
    expect(b.mode === 'air' || b.taDa > 0).toBe(true);
  });

  it('摸头争宠：一方被摸头时，另一方冲过来跺脚求摸', () => {
    const { a, b, dir } = makePair();
    a.placeOnFloor(420);
    b.placeOnFloor(640);
    a.perform('petted');
    a.modeDuration = 4;
    dir.triggerJealous(0, a, b);
    const events = advance(2.5, a, b, dir);
    expect(events.some((e) => e.kind === 'jealous' && e.actor === 1 && e.target === 0)).toBe(true);
    expect(b.mode).toBe('knock');
  });
});
