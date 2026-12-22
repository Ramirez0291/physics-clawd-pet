import { expect, it } from 'vitest';
import { DEFAULT_TUNING } from '../src/engine/params';
import { ParticleSystem } from '../src/engine/particles';
import { Pet } from '../src/engine/pet';
import { CompanionSpace } from '../src/overlay/companion-space';
import { Minis } from '../src/overlay/minis';
import { FactionSquad } from '../src/overlay/squad';
import { findSkin } from '../src/skin/registry';

it('单屏覆盖时搭档和分身跟随切屏，主宠保留跨屏能力', () => {
  const a = { left: 0, top: 0, right: 1200, bottom: 800 };
  const b = { ...a, left: 1200, right: 2400 };
  const skin = findSkin('clawd');
  const main = new Pet(DEFAULT_TUNING, skin.grid, [a, b]);
  main.placeOnFloor(600);
  main.setPlatforms([{ id: 1, x0: 900, x1: 1500, y: 500 }]);
  const particles = new ParticleSystem();
  const space = new CompanionSpace(main);
  const look = () => ({ dpr: 1, particles: false, pixelArt: true });
  const squad = new FactionSquad(main, () => skin, particles, look, space);
  const minis = new Minis(main, particles, look, space);
  space.setViewport(a);
  squad.summonPartner();
  minis.spawn('sub');
  const pets = [...squad.peers, ...minis.pets];
  expect(pets).toHaveLength(2);
  for (const pet of pets) {
    expect(pet.screens).toEqual([a]);
    expect(pet.platforms[0].x1).toBe(1200);
    pet.placeOnFloor(600);
  }

  main.placeOnFloor(1800);
  for (const pet of [main, ...pets]) pet.remap(1, -1200, 0);
  main.setScreens([{ ...a, left: -1200, right: 0 }, a]);
  space.setViewport(a);
  const step = () => {
    squad.step(1 / 120, null);
    minis.step(1 / 120, null);
  };
  step();
  expect(main.screens).toHaveLength(2);
  for (const pet of pets) {
    expect(pet.screens).toEqual([a]);
    expect(pet.pos.x).toBeGreaterThan(0);
    expect(pet.pos.x).toBeLessThan(1200);
    expect(pet.platforms[0]).toMatchObject({ x0: 0, x1: 300 });
  }
  space.setViewport();
  step();
  for (const pet of pets) {
    expect(pet.world).toBe(main.world);
    expect(pet.platforms).toBe(main.platforms);
  }
});
