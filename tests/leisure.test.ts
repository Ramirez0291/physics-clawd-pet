// Clawd 的休闲动作：高处掉下来撑伞，没人用电脑时睡觉
import { describe, expect, it } from 'vitest';
import { DEFAULT_TUNING, type Tuning } from '../src/engine/params';
import { type ImpactTier, Pet, SLEEP_DOZE, SLEEP_PEEK } from '../src/engine/pet';
import { computePose } from '../src/engine/pose';
import { findSkin } from '../src/skin/registry';

const STEP = 1 / 120;
const W = 1600;
const H = 900;
const skin = findSkin('clawd');

function makePet(over: Partial<Tuning> = {}, seed = 7, id = 'clawd') {
  const rng = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const s = findSkin(id);
  const pet = new Pet({ ...DEFAULT_TUNING, ...over }, s.grid, { left: 0, top: 0, right: W, bottom: H }, rng);
  pet.setGrid(s.grid, { pixelArt: s.pixelArt, actions: s.actions });
  return pet;
}

/** 跑到 until 成立或超时，返回途中的冲击和事件类型 */
function run(pet: Pet, seconds: number, until?: (p: Pet) => boolean, cursor: { x: number; y: number } | null = null) {
  const tiers: ImpactTier[] = [];
  const events: string[] = [];
  for (let i = 0; i < seconds / STEP; i++) {
    pet.step(STEP, cursor);
    for (const e of pet.consumeEvents()) {
      events.push(e.type);
      if (e.type === 'impact') tiers.push(e.tier);
    }
    if (until?.(pet)) break;
  }
  return { tiers, events };
}

describe('跳伞', () => {
  const always = { chuteChance: 1, umbrellaChance: 0 };

  it('从高处掉下来撑开伞，轻轻落地，伞布盖一下再收掉', () => {
    const pet = makePet(always);
    pet.dropFrom(800, 60);
    run(pet, 2, (p) => p.chute !== null);
    expect(pet.chute).toMatchObject({ kind: 'canopy', state: 'open' });
    run(pet, 1);
    expect(pet.vel.y).toBeLessThan(DEFAULT_TUNING.chuteFallSpeed * 1.2);
    const { tiers } = run(pet, 12, (p) => p.mode !== 'air');
    expect(tiers).toEqual(['soft']);
    expect(pet.mode).toBe('land');
    expect(pet.chute?.state).toBe('fold');
    expect(Math.abs(pet.visRot)).toBeLessThan(0.5);
    const { events } = run(pet, 2, (p) => p.mode === 'idle');
    expect(pet.chute).toBeNull();
    expect(events).toContain('poof');
  });

  it('掏错成小雨伞：撑一下就翻，脸着地', () => {
    const pet = makePet({ chuteChance: 1, umbrellaChance: 1 });
    pet.dropFrom(800, 60);
    run(pet, 4, (p) => p.chute?.state === 'flipped');
    expect(pet.chute?.state).toBe('flipped');
    expect(pet.mode).toBe('air');
    const { tiers } = run(pet, 4, (p) => p.mode !== 'air');
    expect(tiers).toEqual(['splat']);
    expect(pet.mode).toBe('splat');
    expect(pet.chute).toBeNull();
  });

  it('矮处掉落、往下猛砸都来不及开伞', () => {
    const low = makePet(always);
    low.dropFrom(800, H - low.halfH - 200);
    const slam = makePet(always);
    slam.launch({ x: 800, y: 100, vx: 0, vy: 3600, rot: 0, angVel: 0 });
    for (const pet of [low, slam]) {
      let opened = false;
      run(pet, 3, (p) => (opened ||= p.chute !== null) || p.mode !== 'air');
      expect(opened).toBe(false);
    }
  });

  it('不会跳伞的形象从不开伞', () => {
    const pet = makePet(always, 7, 'blue-whale');
    pet.dropFrom(800, 60);
    let opened = false;
    run(pet, 4, (p) => (opened ||= p.chute !== null) || p.mode !== 'air');
    expect(opened).toBe(false);
    pet.placeOnFloor(800);
    expect(pet.perform('parachute')).toBe(false);
  });

  it('重放上次投掷：开没开伞和上次一样', () => {
    const seen = new Set<string>();
    // 这个随机数发生器种子太小时，头几个数都接近 0
    for (let seed = 1_000_003; seed < 40_000_000; seed += 1_300_021) {
      const pet = makePet({ chuteChance: 0.5, umbrellaChance: 0.5 }, seed);
      const fly = () => {
        let kind = 'none';
        run(pet, 15, (p) => {
          if (p.chute) kind = p.chute.kind;
          return p.mode !== 'air';
        });
        return kind;
      };
      pet.dropFrom(800, 60);
      const first = fly();
      seen.add(first);
      pet.launch(pet.lastLaunch!);
      expect(fly()).toBe(first);
    }
    expect(seen).toEqual(new Set(['none', 'canopy', 'umbrella']));
  });

  it('在面板里点"跳伞"：从地上蹦起来再开伞', () => {
    const pet = makePet(always);
    pet.placeOnFloor(800);
    expect(pet.perform('parachute')).toBe(true);
    run(pet, 3, (p) => p.chute !== null);
    expect(pet.chute?.kind).toBe('canopy');
    expect(pet.pos.y).toBeLessThan(H - 300);
  });

  it('跳上窗口的时候不开伞，照样落在窗口上', () => {
    for (let seed = 1; seed < 60; seed += 7) {
      const pet = makePet({ ...always, platformJumpChance: 1 }, seed);
      pet.placeOnFloor(400);
      pet.setPlatforms([{ id: 1, x0: 700, x1: 1000, y: H - 300 }]);
      run(pet, 12, (p) => p.mode === 'air');
      let opened = false;
      run(pet, 4, (p) => (opened ||= p.chute !== null) || p.mode !== 'air');
      expect(opened).toBe(false);
      expect(pet.support?.id).toBe(1);
    }
  });

  it('飘着的时候揪住伞：身体跟到手边，伞收掉', () => {
    const pet = makePet(always);
    pet.dropFrom(800, 60);
    run(pet, 2, (p) => p.chute !== null);
    run(pet, 0.5);
    const { x, y } = pet.pos;
    pet.grab(x, y - pet.halfH * 2.8);
    expect(pet.chute).toBeNull();
    run(pet, 0.3);
    expect(pet.mode).toBe('held');
    expect(Math.hypot(pet.pos.x - x, pet.pos.y - (y - pet.halfH * 2.8))).toBeLessThan(pet.halfW + pet.halfH);
  });

  it('随机小动作抽不到跳伞和睡觉', () => {
    for (let seed = 1; seed < 60; seed++) {
      const pet = makePet({ activityChance: 1, idleMin: 0.1, idleMax: 0.2, platformJumpChance: 0 }, seed);
      pet.placeOnFloor(800);
      run(pet, 4, (p) => ['laptop', 'stocks', 'coin', 'sleep', 'air'].includes(p.mode));
      expect(['laptop', 'stocks', 'coin']).toContain(pet.mode);
    }
  });
});

describe('睡觉', () => {
  const asleep = (over: Partial<Tuning> = {}) => {
    const pet = makePet({ activityChance: 0, climbChance: 0, ...over });
    pet.placeOnFloor(800);
    pet.setUserIdle(600_000);
    run(pet, 30, (p) => p.asleep);
    expect(pet.mode).toBe('sleep');
    return pet;
  };

  it('有人在用电脑就不睡；好久没动键鼠才睡，一直睡到人回来', () => {
    const pet = makePet({ activityChance: 0, climbChance: 0 });
    pet.placeOnFloor(800);
    pet.setUserIdle(60_000);
    run(pet, 40, (p) => p.mode === 'sleep');
    expect(pet.mode).not.toBe('sleep');
    pet.setUserIdle(DEFAULT_TUNING.sleepAfter * 1000);
    run(pet, 20, (p) => p.asleep);
    expect(pet.asleep).toBe(true);
    const { events } = run(pet, 120);
    expect(pet.asleep).toBe(true);
    expect(events.filter((e) => e === 'zzz').length).toBeGreaterThan(50);
    pet.setUserIdle(0);
    run(pet, 30, (p) => p.mode !== 'sleep');
    expect(pet.mode).toBe('stretch');
  });

  it('设成 0 就从不睡觉', () => {
    const pet = makePet({ activityChance: 0, climbChance: 0, sleepAfter: 0 });
    pet.placeOnFloor(800);
    pet.setUserIdle(3_600_000);
    run(pet, 30, (p) => p.mode === 'sleep');
    expect(pet.mode).not.toBe('sleep');
  });

  it('趴下时不穿到地面以下', () => {
    const pet = asleep();
    const { torso } = computePose(pet, skin);
    expect(skin.torsoAnchor.y + torso.dy).toBeCloseTo(skin.grid[1]);
    expect(pet.pos.y + pet.halfH).toBeCloseTo(H);
  });

  it('光标凑近就睁离光标近的那只眼，看完又闭上，没醒', () => {
    const pet = asleep();
    expect(computePose(pet, skin).openEye).toBeUndefined();
    const left = { x: pet.pos.x - pet.halfW * 1.5, y: pet.pos.y };
    run(pet, 0.4, undefined, left);
    const pose = computePose(pet, skin);
    expect(pose.openEye).toBe(-1);
    expect(pose.face).toBe('sleep');
    run(pet, SLEEP_PEEK, undefined, left);
    expect(computePose(pet, skin).openEye).toBeUndefined();
    expect(pet.asleep).toBe(true);
    // 光标一直不走，也不会反复睁眼
    let again = false;
    run(pet, 8, (p) => (again ||= p.peekedAt !== null), left);
    expect(again).toBe(false);
  });

  it('被拎起来先懵着，过一会儿才吓一跳', () => {
    const pet = asleep();
    pet.grab(pet.pos.x, pet.pos.y);
    expect(pet.emote).toBeNull();
    expect(computePose(pet, skin).face).toBe('sleep');
    run(pet, 3, (p) => p.emote !== null);
    expect(pet.mode).toBe('held');
    expect(pet.groggy).toBe(0);
    expect(computePose(pet, skin).face).toBe('surprised');
  });

  it('睡着被扔出去：在半空中惊醒', () => {
    const pet = asleep();
    pet.grab(pet.pos.x, pet.pos.y);
    run(pet, 0.2);
    pet.release(600, -1500, false);
    expect(pet.emote).toBeNull();
    expect(computePose(pet, skin).face).toBe('sleep');
    run(pet, 0.5, (p) => p.emote !== null);
    expect(pet.mode).toBe('air');
    expect(pet.emote).not.toBeNull();
  });

  it('提醒、Claude 开工、头顶有气泡都会叫醒它', () => {
    const cue = asleep();
    cue.cue('chime', { count: 1 });
    expect(cue.mode).toBe('chime');
    const agent = asleep();
    agent.setAgentMood('working');
    run(agent, 3, (p) => p.mode === 'laptop');
    expect(agent.mode).toBe('laptop');
    const bubble = asleep();
    bubble.attentive = true;
    run(bubble, 5);
    expect(bubble.mode).toBe('idle');
  });

  it('打瞌睡有个过程，不是一下子趴倒', () => {
    const pet = makePet();
    pet.placeOnFloor(800);
    expect(pet.perform('sleep')).toBe(true);
    run(pet, SLEEP_DOZE * 0.4);
    expect(pet.asleep).toBe(false);
    expect(computePose(pet, skin).torso.dy).toBeCloseTo(0);
  });
});
