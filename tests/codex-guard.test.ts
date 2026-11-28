import { describe, expect, it } from 'vitest';
import { computePose } from '../src/engine/pose';
import { DEFAULT_TUNING } from '../src/engine/params';
import { GUARD_READY, Pet, type PetEvent } from '../src/engine/pet';
import { motionForSide, motionMirrored } from '../src/render/motions';
import { findSkin } from '../src/skin/registry';

const skin = findSkin('codex');
const step = 1 / 120;
const platform = { id: 1, x0: 200, x1: 1100, y: 650 };

function standingOnWindow() {
  const pet = new Pet({ ...DEFAULT_TUNING, activityChance: 0, idleMin: 100, idleMax: 100 }, skin.grid,
    { left: 0, top: 0, right: 2400, bottom: 1000 }, () => 0.5);
  pet.setGrid(skin.grid, { pixelArt: skin.pixelArt, actions: skin.actions, windowPlay: skin.windowPlay });
  pet.setPlatforms([{ ...platform }]);
  pet.dropFrom(650, platform.y - pet.halfH - 8);
  for (let i = 0; i < 200; i++) pet.step(step, null);
  pet.updateCarrier(1, platform.x0, platform.y, 0, 0);
  pet.consumeEvents();
  expect(pet.support?.id).toBe(1);
  return pet;
}

function moveAndStop(pet: Pet, speed: number, seconds: number): PetEvent[] {
  let x = pet.carrier.left;
  const events: PetEvent[] = [];
  for (let i = 0; i < seconds / step; i++) {
    const velocity = speed * Math.min(1, i * step / 0.12);
    x += velocity * step;
    pet.updateCarrier(1, x, platform.y, velocity, 0);
    pet.step(step, null);
    events.push(...pet.consumeEvents());
  }
  pet.updateCarrier(1, x, platform.y, 0, 0);
  pet.step(step, null);
  return [...events, ...pet.consumeEvents()];
}

describe('白盾', () => {
  it('举盾准备好后挡住一次横向急停，同一回合的第二次照样甩飞', () => {
    const pet = standingOnWindow();
    expect(pet.perform('guard')).toBe(true);
    expect(computePose(pet, skin).motion).toBe('guard');
    const first = moveAndStop(pet, 760, GUARD_READY + 0.16);
    expect(first.filter(event => event.type === 'spark')).toHaveLength(1);
    expect(first.some(event => event.type === 'fling')).toBe(false);
    expect(pet.support?.id).toBe(1);
    expect(pet.pos.y + pet.halfH).toBeCloseTo(platform.y);
    expect(computePose(pet, skin).motion).toBe('guardSpent');
    expect(pet.perform('guard')).toBe(false);
    const second = moveAndStop(pet, 760, 0.4);
    expect(second.some(event => event.type === 'fling')).toBe(true);
    expect(pet.mode).toBe('air');
  });

  it('盾未举稳、惯性过大或窗口关闭时仍会失去支撑', () => {
    const early = standingOnWindow();
    early.perform('guard');
    expect(moveAndStop(early, 760, GUARD_READY / 2).some(event => event.type === 'fling')).toBe(true);
    const hard = standingOnWindow();
    hard.perform('guard');
    expect(moveAndStop(hard, 1250, GUARD_READY + 0.16).some(event => event.type === 'fling')).toBe(true);
    const closed = standingOnWindow();
    closed.perform('guard');
    closed.carrierGone(1);
    expect(closed.mode).toBe('air');
    expect(computePose(closed, skin).motion).toBe('windowDrop');
  });

  it('换皮肤时结束举盾，双向移动使用各自的盾面原画', () => {
    const pet = standingOnWindow();
    pet.perform('guard');
    const name = motionForSide(skin, 'walk', 'right', -1);
    expect(name).toBe('walkRight');
    expect(motionMirrored(skin.motions![name]!, 'right', -1)).toBe(false);
    const claude = findSkin('miss-claude');
    pet.setGrid(claude.grid, { actions: claude.actions, windowPlay: claude.windowPlay });
    expect(pet.mode).toBe('idle');
    expect(pet.perform('guard')).toBe(false);
  });
});
