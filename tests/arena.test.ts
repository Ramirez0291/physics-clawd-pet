import { describe, expect, it } from 'vitest';
import { AgentTracker } from '../src/claude/agent';
import { DuoDirector } from '../src/engine/interact';
import { DEFAULT_TUNING } from '../src/engine/params';
import { ParticleSystem } from '../src/engine/particles';
import { Pet, type Platform } from '../src/engine/pet';
import { bodyTransform, computePose } from '../src/engine/pose';
import { championSkinId, FactionSquad, skinProvider } from '../src/overlay/squad';
import { findSkin, SKINS } from '../src/skin/registry';

const SCREEN = { left: 0, top: 0, right: 1200, bottom: 800 };

describe('Pixel Four-Gods & Gag Activities', () => {
  it('registers Starlet, Knotty, and Mini-Whale as creature skins with signature gag actions', () => {
    const starlet = findSkin('gemini-star');
    const knotty = findSkin('knotty');
    const whale = findSkin('mini-whale');

    expect(SKINS.map((s) => s.id)).toEqual(expect.arrayContaining(['clawd', 'gemini-star', 'knotty', 'mini-whale']));
    expect(starlet.pixelArt).toBe(true);
    expect(starlet.floatWalk).toBe(true);
    expect(starlet.eyeBox).toBeNull();
    expect(starlet.actions).toEqual(expect.arrayContaining(['banana', 'alchemy', 'scroll', 'mcp']));
    expect(knotty.pixelArt).toBe(true);
    expect(knotty.rollWalk).toBe(true);
    expect(knotty.eyeBox).toBeNull();
    expect(knotty.actions).toEqual(expect.arrayContaining(['ponder']));
    expect(whale.actions).toEqual(expect.arrayContaining(['dive', 'spout']));
    expect(whale.hopWalk).toBe(true);
    expect(whale.facing).toBe(1);

    expect(championSkinId('agy', 'creature')).toBe('gemini-star');
    expect(championSkinId('codex', 'creature')).toBe('knotty');
    expect(championSkinId('dsh', 'creature')).toBe('mini-whale');
    expect(skinProvider('knotty')).toBe('codex');
    expect(skinProvider('gemini-star')).toBe('agy');
  });

  it('executes Google Workspace MCP scatter, Carbon/Periodic Table alchemy, Nano Banana, Scroll, Ponder, and Spout', () => {
    const starlet = findSkin('gemini-star');
    const pet = new Pet(DEFAULT_TUNING, starlet.grid, SCREEN, () => 0.5);
    const particles = new ParticleSystem(() => 0.5);
    pet.setGrid(starlet.grid, { pixelArt: true, actions: starlet.actions });
    pet.placeOnFloor(500);

    // 1. Google 全家桶撒一地：圆形四色 Google 'G' 徽标 + 6 个弹跳应用像素真图标 + 地面粒子
    expect(pet.perform('mcp')).toBe(true);
    let maxMcpProps = 0;
    for (let i = 0; i < 240; i++) {
      pet.step(1 / 120, null);
      maxMcpProps = Math.max(maxMcpProps, computePose(pet, starlet).props.length);
      for (const ev of pet.consumeEvents()) particles.handle(ev);
      particles.step(1 / 120);
    }
    expect(maxMcpProps).toBeGreaterThan(150);
    expect(particles.list.some((p) => p.floorY !== undefined)).toBe(true);

    // 2. 搓碳原子轨道 & 丢元素周期表
    pet.placeOnFloor(500);
    expect(pet.perform('alchemy')).toBe(true);
    const earlyPose = computePose(pet, starlet);
    expect(earlyPose.props.length).toBeGreaterThan(4);
    let burst = false;
    for (let i = 0; i < 400; i++) {
      pet.step(1 / 120, null);
      for (const ev of pet.consumeEvents()) {
        if (ev.type === 'elements') burst = true;
      }
    }
    expect(burst).toBe(true);

    // 3. 滚地百万长卷轴：宽度随时间展开
    pet.placeOnFloor(300);
    expect(pet.perform('scroll')).toBe(true);
    pet.step(0.4, null);
    const p1 = computePose(pet, starlet).props;
    pet.step(2.0, null);
    const p2 = computePose(pet, starlet).props;
    expect(p2.length).toBeGreaterThan(p1.length);

    // 4. Knotty 84s 憋大招：结束时叮的一声弹出对勾
    const knotty = findSkin('knotty');
    pet.setGrid(knotty.grid, { pixelArt: true, actions: knotty.actions });
    pet.placeOnFloor(500);
    expect(pet.perform('ponder')).toBe(true);
    let dinged = false;
    for (let i = 0; i < 450; i++) {
      pet.step(1 / 120, null);
      if (pet.consumeEvents().some((e) => e.type === 'ding')) dinged = true;
    }
    expect(dinged).toBe(true);

    // 5. DeepSeek 求索鲸：地上蹦跶（hopWalk）+ 钻进地底只露出尾巴「深度求索」（dive）
    const whale = findSkin('mini-whale');
    pet.setGrid(whale.grid, { pixelArt: true, actions: whale.actions });
    pet.placeOnFloor(500);
    pet.mode = 'walk';
    pet.modeDuration = 3;
    let maxHopLift = 0;
    for (let i = 0; i < 90; i++) {
      pet.step(1 / 120, null);
      maxHopLift = Math.min(maxHopLift, computePose(pet, whale).torso.dy);
    }
    expect(maxHopLift).toBeLessThan(-1.5);

    // AI thinking 时自动一猛子钻进地下深度求索，只露尾巴（clipFloor = true）
    pet.placeOnFloor(500);
    pet.setAgentMood('thinking');
    for (let i = 0; i < 120; i++) pet.step(1 / 120, null);
    expect(pet.mode).toBe('dive');
    const divePose = computePose(pet, whale);
    expect(divePose.clipFloor).toBe(true);
    expect(divePose.torso.dy).toBeGreaterThan(whale.grid[1]);
    expect(divePose.props.length).toBeGreaterThan(10); // 地面摇摆的分叉鲸尾与水花泡沫

    // 思考结束 → 破水跃出
    pet.setAgentMood('idle');
    pet.step(1 / 120, null);
    expect(pet.consumeEvents().some((e) => e.type === 'spout')).toBe(true);
  });
});

describe('Gemini Social Atlas & N-Pet Arena Interactions', () => {
  it('wires all 6 social.png motions on humanoid Gemini skin', () => {
    const gemini = findSkin('gemini');
    for (const m of ['zap', 'shove', 'pout', 'highFive', 'gossip', 'carry'] as const) {
      expect(gemini.motions?.[m]?.frames.length).toBeGreaterThanOrEqual(2);
    }
    const pet = new Pet(DEFAULT_TUNING, gemini.grid, SCREEN);
    pet.setGrid(gemini.grid, { pixelArt: false, actions: gemini.actions, windowPlay: true });
    pet.placeOnFloor(400);
    pet.cue('zap');
    expect(computePose(pet, gemini).motion).toBe('zap');
    pet.placeOnFloor(400);
    pet.social('shove', 0.65, -1);
    expect(computePose(pet, gemini).motion).toBe('shove');
    pet.social('pout', 2.0, -1);
    expect(computePose(pet, gemini).motion).toBe('pout');
    pet.social('highFive', 1.0, -1);
    expect(computePose(pet, gemini).motion).toBe('highFive');
    pet.social('gossip', 3.0, -1);
    expect(computePose(pet, gemini).motion).toBe('gossip');
    pet.social('carry', 3.0, -1);
    expect(computePose(pet, gemini).motion).toBe('carry');
  });

  it('triggers shove, high-five, jealous pout, and context delivery across multi-pet arena', () => {
    const sA = findSkin('gemini');
    const sB = findSkin('miss-claude');
    const sC = findSkin('codex');
    const a = new Pet(DEFAULT_TUNING, sA.grid, SCREEN, () => 0.4);
    const b = new Pet(DEFAULT_TUNING, sB.grid, SCREEN, () => 0.4);
    const c = new Pet(DEFAULT_TUNING, sC.grid, SCREEN, () => 0.4);
    const director = new DuoDirector(() => 0.4);

    // 窗台狭路相逢 → bully 进入 shove，victim 被顶下窗台
    const ledge: Platform = { id: 42, x0: 200, x1: 600, y: 400 };
    a.setPlatforms([ledge]);
    b.setPlatforms([ledge]);
    a.side = b.side = 'floor';
    a.support = { ...ledge };
    b.support = { ...ledge };
    a.pos = { x: 350, y: 400 - a.halfH };
    b.pos = { x: 560, y: 400 - b.halfH };
    a.dir = 1;
    b.dir = -1;
    a.mode = 'walk';
    b.mode = 'walk';
    a.modeDuration = b.modeDuration = 4;

    let shoved = false;
    for (let i = 0; i < 360 && !shoved; i++) {
      a.step(1 / 120, null);
      b.step(1 / 120, null);
      director.stepAll(1 / 120, [a, b, c]);
      if (director.consumeEvents().some((e) => e.kind === 'shove')) shoved = true;
    }
    expect(shoved).toBe(true);
    expect(a.mode).toBe('shove');
    expect(b.support).toBeNull();

    // 近距离完成任务落地摆 pose（taDa）→ 双人面对面跃起击掌（high-five）
    director.reset();
    a.placeOnFloor(460);
    b.placeOnFloor(560);
    c.placeOnFloor(900);
    a.taDa = 0.7;
    let highFived = false;
    for (let i = 0; i < 90; i++) {
      a.step(1 / 120, null);
      b.step(1 / 120, null);
      c.step(1 / 120, null);
      director.stepAll(1 / 120, [a, b, c]);
      a.consumeEvents();
      b.consumeEvents();
      c.consumeEvents();
      if (director.consumeEvents().some((e) => e.kind === 'high-five')) highFived = true;
    }
    expect(highFived).toBe(true);

    // 跨宠递送上下文卷轴 → carry 跑到目标面前触发 delivery
    director.reset();
    a.placeOnFloor(400);
    c.placeOnFloor(620);
    director.triggerDelivery(2, 0, [a, b, c]);
    expect(c.mode).toBe('carry');
    let delivered = false;
    for (let i = 0; i < 480 && !delivered; i++) {
      a.step(1 / 120, null);
      b.step(1 / 120, null);
      c.step(1 / 120, null);
      director.stepAll(1 / 120, [a, b, c]);
      if (director.consumeEvents().some((e) => e.kind === 'delivery')) delivered = true;
    }
    expect(delivered).toBe(true);
  });

  it('tracks per-provider Context Bloat and deflates on PostCompact', () => {
    const tracker = new AgentTracker();
    const now = 1000;
    for (let i = 0; i < 18; i++) {
      tracker.handle({ event: 'PreToolUse', session_id: 's1', provider: 'codex', cwd: '/repo', t: now + i * 10 });
    }
    const map1 = tracker.byProvider(now + 500);
    expect(map1.get('codex')?.mood).toBe('working');
    expect(map1.get('codex')?.bloat).toBeCloseTo(18 / 24, 3);

    const pet = new Pet(DEFAULT_TUNING, [16, 13], SCREEN);
    pet.placeOnFloor(300);
    pet.setBloat(1);
    for (let i = 0; i < 120; i++) pet.step(1 / 60, null);
    expect(pet.bloat).toBeGreaterThan(0.9);
    const fatMat = bodyTransform(pet, 6, 'creature');
    expect(fatMat.a).toBeGreaterThan(6.5);

    // 压缩上下文完成：肥胖度清零，宠物噗地冒烟瘦身
    tracker.handle({ event: 'PreCompact', session_id: 's1', provider: 'codex', cwd: '/repo', t: now + 600 });
    tracker.handle({ event: 'PostCompact', session_id: 's1', provider: 'codex', cwd: '/repo', t: now + 700 });
    expect(tracker.byProvider(now + 700).get('codex')?.bloat).toBe(0);
    pet.consumeEvents();
    pet.setBloat(0);
    expect(pet.consumeEvents().some((e) => e.type === 'poof')).toBe(true);
  });

  it('auto-dismisses 2nd partner pet after arenaStaySec when its AI turn stops, and supports direct dismissPet', () => {
    const mainSkin = findSkin('clawd');
    const tuning = { ...DEFAULT_TUNING, arenaAuto: 1, arenaStaySec: 2 };
    const main = new Pet(tuning, mainSkin.grid, SCREEN, () => 0.5);
    main.placeOnFloor(400);
    const particles = new ParticleSystem(() => 0.5);
    const squad = new FactionSquad(main, () => mainSkin, particles, () => ({ dpr: 1, particles: true }));
    const tracker = new AgentTracker();

    // 另一阵营（Antigravity）开始干活 → 自动召唤二号宠（Gemini · 四角星）
    tracker.handle({ event: 'PreToolUse', session_id: 'agy-1', provider: 'agy', cwd: '/app', t: 1000 });
    squad.syncProviders(tracker.byProvider(1000));
    expect(squad.peers.length).toBe(1);
    expect(squad.roster()[0].skinId).toBe('gemini-star');
    expect(squad.roster()[0].leaveIn).toBeNull();

    // 先落地站稳
    for (let i = 0; i < 180; i++) squad.step(1 / 60, null);
    expect(squad.peers.length).toBe(1);

    // 任务结束收到 Stop（注意没有发 SessionEnd，模拟真实 CLI/IDE 保持打开）
    tracker.handle({ event: 'Stop', session_id: 'agy-1', provider: 'agy', cwd: '/app', t: 5000 });
    squad.syncProviders(tracker.byProvider(5000));
    expect(squad.roster()[0].leaveIn).toBe(2);

    // 经过 arenaStaySec (2s) + 退场动画 (0.35s) 后，二号桌宠自动蹦跳退场清零！
    for (let i = 0; i < 160; i++) squad.step(1 / 60, null);
    expect(squad.peers.length).toBe(0);
    expect(squad.active).toBe(false);

    // 手动召唤的常驻搭档不会因超时自动消失，但可通过 dismissPet 直接一键送回
    const manualPet = squad.summonPartner()!;
    expect(manualPet).toBeTruthy();
    for (let i = 0; i < 240; i++) squad.step(1 / 60, null);
    expect(squad.peers.length).toBe(1);
    expect(squad.dismissPet(manualPet)).toBe(true);
    for (let i = 0; i < 30; i++) squad.step(1 / 60, null);
    expect(squad.active).toBe(false);
  });

  it('keeps one squad pet per Claude session and follows the main skin', () => {
    let mainSkin = findSkin('clawd');
    const tuning = { ...DEFAULT_TUNING, arenaAuto: 1, contextBloat: 1 };
    const main = new Pet(tuning, mainSkin.grid, SCREEN, () => 0.5);
    main.placeOnFloor(400);
    const particles = new ParticleSystem(() => 0.5);
    const squad = new FactionSquad(main, () => mainSkin, particles, () => ({ dpr: 1, particles: true }));

    const a = squad.spawnSession('sess-a');
    const b = squad.spawnSession('sess-b');
    expect(a).toBeTruthy();
    expect(b).toBeTruthy();
    expect(squad.spawnSession('sess-a')).toBe(a); // 同一个会话不会重复生成
    expect(squad.sessionIds().sort()).toEqual(['sess-a', 'sess-b']);
    expect(squad.sessionPet('sess-a')).toBe(a);
    expect(squad.peers.length).toBe(2);
    expect(squad.roster().every((r) => r.skinId === 'clawd' && r.sessionId)).toBe(true);
    expect(squad.roster().every((r) => r.leaveIn === null)).toBe(true); // 会话宠物不会超时自动退场

    // 切换主宠皮肤 → 会话宠物跟着换
    mainSkin = findSkin('miss-claude');
    squad.restyle();
    expect(squad.roster().every((r) => r.skinId === 'miss-claude')).toBe(true);

    // 会话结束 → 只送走对应那一只
    expect(squad.dismissSession('sess-a')).toBe(true);
    expect(squad.sessionIds()).toEqual(['sess-b']);
    for (let i = 0; i < 30; i++) squad.step(1 / 60, null);
    expect(squad.sessionIds()).toEqual(['sess-b']);
    expect(squad.sessionPet('sess-a')).toBeNull();
  });

  it('reports per-session mood and bloat for one window per pet', () => {
    const tracker = new AgentTracker();
    tracker.handle({ event: 'PreToolUse', session_id: 'a', cwd: '/a', t: 1000 });
    tracker.handle({ event: 'PreToolUse', session_id: 'b', cwd: '/b', t: 2000 });
    const stats = tracker.activeSessions(2500);
    expect(stats.map((s) => s.id)).toEqual(['a', 'b']);
    expect(stats[0].cwd).toBe('/a');
    expect(stats[0].mood).toBe('working');
    expect(stats[0].bloat).toBeCloseTo(1 / 24, 3);

    tracker.handle({ event: 'SessionEnd', session_id: 'a', cwd: '/a', t: 3000 });
    expect(tracker.activeSessions(3500).map((s) => s.id)).toEqual(['b']);
  });
});
