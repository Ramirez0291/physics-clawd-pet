import { describe, expect, it } from 'vitest';
import { DEFAULT_TUNING } from '../src/engine/params';
import { Pet } from '../src/engine/pet';
import { computePose } from '../src/engine/pose';
import { isChristmas, wearSantaHat } from '../src/engine/santa';
import { findSkin, SKINS } from '../src/skin/registry';

const clawd = findSkin('clawd');

function makePet(skin = clawd) {
  const pet = new Pet({ ...DEFAULT_TUNING }, skin.grid, { left: 0, top: 0, right: 1600, bottom: 900 }, () => 0.5);
  pet.setGrid(skin.grid, { pixelArt: skin.pixelArt, actions: skin.actions });
  pet.placeOnFloor(800);
  return pet;
}

function dressed(pet: Pet, skin = clawd) {
  const pose = computePose(pet, skin);
  const bare = pose.props.length;
  const worn = wearSantaHat(pet, skin, pose);
  return { pose, worn, hat: pose.props.slice(0, pose.props.length - bare) };
}

describe('圣诞帽', () => {
  it('12 月 24、25 日全天戴，前后都不戴', () => {
    expect([23, 24, 25, 26].map((d) => isChristmas(new Date(2026, 11, d, 12)))).toEqual([false, true, true, false]);
    // 零点准时戴上，25 日最后一秒还戴着
    expect(isChristmas(new Date(2026, 11, 24, 0, 0, 0))).toBe(true);
    expect(isChristmas(new Date(2026, 11, 25, 23, 59, 59))).toBe(true);
    expect(isChristmas(new Date(2026, 9, 24))).toBe(false);
  });

  it('戴在头顶、不挡眼睛，整顶跟着躯干走', () => {
    const { worn, hat } = dressed(makePet());
    expect(worn).toBe(true);
    expect(hat.every((p) => p.torso)).toBe(true);
    expect(Math.min(...hat.map((p) => p.y))).toBeLessThan(clawd.bodyBox.y - 3);
    expect(Math.max(...hat.map((p) => p.y + p.h))).toBeLessThanOrEqual(clawd.eyeBox!.y);
  });

  it('帽尖垂在身后，转身就换边', () => {
    const pet = makePet();
    const mid = clawd.grid[0] / 2;
    const reach = (dir: 1 | -1) => {
      pet.dir = dir;
      const { hat } = dressed(pet);
      return { left: mid - Math.min(...hat.map((p) => p.x)), right: Math.max(...hat.map((p) => p.x + p.w)) - mid };
    };
    const r = reach(1);
    const l = reach(-1);
    expect(r.left).toBeGreaterThan(r.right);
    expect(l.right).toBeCloseTo(r.left);
    expect(l.left).toBeCloseTo(r.right);
  });

  it('施魔法时让给魔法帽；没开 santaHat 的形象不戴', () => {
    const pet = makePet();
    pet.cue('magic');
    expect(pet.mode).toBe('magic');
    expect(dressed(pet).worn).toBe(false);
    for (const skin of SKINS.filter((s) => !s.santaHat)) expect(dressed(makePet(skin), skin).worn, skin.id).toBe(false);
  });
});
