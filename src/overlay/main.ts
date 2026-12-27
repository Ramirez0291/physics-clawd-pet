import { type Vec2, clamp } from '../engine/math';
import { DEFAULT_TUNING, PARAM_DEFS, cellSize, mergeTuning, type Tuning } from '../engine/params';
import { ParticleSystem } from '../engine/particles';
import {
  ACTIVITIES,
  type Activity,
  type Bounds,
  CUES,
  type Cue,
  type LaunchState,
  Pet,
  type Platform,
} from '../engine/pet';
import { isChristmas } from '../engine/santa';
import { VelocitySampler } from '../engine/throw';
import { buildWorld, clipToScreens, type Display, screenAt } from '../engine/world';
import {
  type CarrierSample,
  createBus,
  type HitRect,
  createOverlayHost,
  isTauri,
  loadTuning,
  openDebugPanel,
  idleMs,
  saveTuning,
  type ScreenInfo,
  syncLang,
} from '../platform/host';
import { M, onLang, skinName } from '../i18n';
import { type Clip, loadClip } from '../render/clips';
import { Renderer } from '../render/renderer';
import { SKINS, findSkin } from '../skin/registry';
import { Bubbles } from './bubbles';
import { ClaudeLink } from './claude';
import { Companion } from './companion';
import { CompanionSpace, MIN_PLATFORM } from './companion-space';
import { Minis } from './minis';
import { FactionSquad, type SquadRosterItem } from './squad';

/** 这些状态下动作幅度小，可以降帧省电 */
const CALM_MODES = new Set(['idle', 'walk', 'laptop', 'stocks', 'coin', 'sign', 'read', 'write', 'guard', 'think', 'perch', 'peek', 'scroll', 'gossip', 'sleep']);

/** 这只宠物动作幅度小，没有正在回弹、弹跳的地方 */
const petCalm = (p: Pet) =>
  CALM_MODES.has(p.mode) &&
  p.emote === null &&
  p.hitstop <= 0 &&
  Math.abs(p.squash) < 0.01 &&
  Math.abs(p.visRot) < 0.01 &&
  Math.hypot(p.visOffset.x, p.visOffset.y) < 0.5;

/** 固定物理步长：与显示器刷新率无关 */
const STEP = 1 / 120;
const MAX_STEPS = 24;

/** 大小的范围和步进，与调教面板的"大小"滑块一致 */
const SCALE_DEF = PARAM_DEFS.find((d) => d.key === 'petScale')!;

export interface Telemetry {
  mode: string;
  side: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  speed: number;
  rot: number;
  angVel: number;
  dizzy: number;
  lastImpact: { tier: string; speed: number } | null;
  hasLaunch: boolean;
  fps: number;
  paused: boolean;
  /** 光标是否在宠物上（= 覆盖层此刻不穿透） */
  hover: boolean;
  cursor: Vec2 | null;
  /** 站在哪个窗口上（窗口句柄），null = 屏幕边框 */
  support: number | null;
  canWindowHop: boolean;
  /** 脚下窗口的速度 */
  carrierSpeed: number;
  platforms: number;
  /** 宠物在第几块屏幕上（从 1 数）/ 一共几块 */
  screen: number;
  screens: number;
  /** 正在输入的输入框 [left, top, right, bottom]，没有为 null */
  input: [number, number, number, number] | null;
  fleeing: boolean;
  /** 当前同屏驻场的搭档花名册与子代理数量 */
  squad: SquadRosterItem[];
  minis: number;
}

/**
 * 调试"模拟双屏"：把一块屏幕切成一高一矮两块假屏幕（右边那块上下都缩进去一截），
 * 拼出台阶、边沿和屏幕之间的空当，不用第二块显示器也能试跨屏。
 */
function simulateScreens(s: Bounds): Bounds[] {
  const w = s.right - s.left;
  const h = s.bottom - s.top;
  const mid = Math.round(s.left + w * 0.55);
  return [
    { left: s.left, top: s.top, right: mid, bottom: s.bottom },
    { left: mid, top: s.top + Math.round(h * 0.18), right: s.right, bottom: s.bottom - Math.round(h * 0.25) },
  ];
}

/** 可重复的测试投掷（相对宠物所在那块屏幕的尺寸），调参时用来做 A/B 对比，所以不会半路开伞 */
const PRESETS: Record<string, (w: number, h: number) => LaunchState> = {
  drop: (w, h) => ({ x: w * 0.5, y: h * 0.08, vx: 0, vy: 0, rot: 0, angVel: 0 }),
  throwRight: (w, h) => ({ x: w * 0.25, y: h * 0.55, vx: 3200, vy: -900, rot: 0, angVel: 6 }),
  wallLeft: (w, h) => ({ x: w * 0.6, y: h * 0.45, vx: -3400, vy: -300, rot: 0, angVel: -4 }),
  ceiling: (w, h) => ({ x: w * 0.5, y: h * 0.75, vx: 150, vy: -3000, rot: 0, angVel: 0 }),
  slam: (w, h) => ({ x: w * 0.4, y: h * 0.25, vx: 500, vy: 3600, rot: 0, angVel: 3 }),
  roll: (w, h) => ({ x: w * 0.15, y: h - 220, vx: 2600, vy: 300, rot: 0, angVel: 0 }),
};

async function main() {
  if (!isTauri) setupBrowserPreview();

  const canvas = document.getElementById('stage') as HTMLCanvasElement;
  const bus = await createBus();
  await syncLang(bus);
  const host = await createOverlayHost();
  const saved = await loadTuning();
  let tuning: Tuning = mergeTuning(DEFAULT_TUNING, saved);
  let skin = findSkin(saved?.skin);

  // 屏幕：原生侧推过来之前先当整个覆盖层是一块
  let screens: ScreenInfo[] = [
    { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight, primary: true },
  ];
  const pet = new Pet(tuning, skin.grid, screens);
  const space = new CompanionSpace(pet);
  const particles = new ParticleSystem();
  const renderer = new Renderer(canvas, skin, document.getElementById('layers')!);
  /** Claude Code 的子代理：迷你 Clawd */
  const minis = new Minis(pet, particles, () => ({
    pixelArt: skin.pixelArt,
    dpr: window.devicePixelRatio || 1,
    particles: !!tuning.particles,
  }), space);
  /** 多阵营同屏驻场伙伴（支持像素四神兽与拟人组自动/手动集结互殴） */
  const squad = new FactionSquad(
    pet,
    () => skin,
    particles,
    () => ({ dpr: window.devicePixelRatio || 1, particles: !!tuning.particles }),
    space,
  );
  /** 当前皮肤解码好了的播片（解码是异步的，没解好的点了也不播） */
  let clips = new Map<string, Clip>();
  const loadClips = () => {
    const mine = skin;
    clips = new Map();
    for (const [id, url] of Object.entries(mine.clips ?? {})) {
      void loadClip(url).then((c) => {
        if (!c || skin !== mine) return;
        clips.set(id, c);
        renderer.setClip(id, c);
      });
    }
  };
  const playClip = (id: string) => {
    const c = clips.get(id);
    return !!c && pet.playClip(id, c.duration);
  };
  /** 皮肤决定碰撞盒、画风（像素会量化大小）和会做的小动作 */
  const applySkin = () => {
    renderer.setSkin(skin);
    loadClips();
    pet.setGrid(skin.grid, { pixelArt: skin.pixelArt, actions: skin.actions, windowPlay: skin.windowPlay });
    minis.restyle();
    squad.restyle();
  };
  applySkin();
  const sampler = new VelocitySampler();

  // 屏幕范围由 onScreens 管，这里只管画布大小和像素比
  const resize = () => {
    const dpr = window.devicePixelRatio || 1;
    renderer.resize(window.innerWidth, window.innerHeight, dpr);
    pet.setPixelRatio(dpr);
    for (const mini of minis.pets) mini.setPixelRatio(dpr);
    for (const peer of squad.peers) peer.setPixelRatio(dpr);
  };
  const watchDpr = () => {
    matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener(
      'change',
      () => {
        resize();
        host.setViewScale(window.devicePixelRatio || 1);
        watchDpr();
      },
      { once: true },
    );
  };
  resize();
  watchDpr();
  window.addEventListener('resize', resize);

  // 开场：从天上掉下来
  pet.dropFrom(window.innerWidth * 0.5, window.innerHeight * 0.1);
  if (import.meta.env.DEV) Object.assign(window, { __clawd: { pet, particles, renderer, minis, squad } });

  // ---------- 桌面：屏幕、窗口平台、脚下窗口追踪、全屏免打扰 ----------

  /** 宠物活动的屏幕（模拟双屏时是切出来的假屏幕），第一块是主屏 */
  let world: Display[] = screens;
  let rawPlatforms: Platform[] = [];
  let simLayer: SVGSVGElement | null = null;
  const home = () => world[0];

  const dropHome = () => {
    const s = home();
    particles.clear();
    pet.dropFrom((s.left + s.right) / 2, s.top + (s.bottom - s.top) * 0.1);
  };

  /** 模拟双屏：屏幕之间的空当画成灰色斜线，假屏幕画虚线框 */
  const drawSimScreens = (list: Bounds[] | null) => {
    if (!list) {
      simLayer?.remove();
      simLayer = null;
      return;
    }
    const ns = 'http://www.w3.org/2000/svg';
    if (!simLayer) {
      simLayer = document.createElementNS(ns, 'svg');
      simLayer.classList.add('sim-screens');
      document.body.prepend(simLayer);
    }
    const W = window.innerWidth;
    const H = window.innerHeight;
    const holes = list.map((s) => `M${s.left} ${s.top}H${s.right}V${s.bottom}H${s.left}Z`).join('');
    simLayer.setAttribute('viewBox', `0 0 ${W} ${H}`);
    simLayer.innerHTML =
      '<defs><pattern id="sim-hatch" width="14" height="14" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">' +
      '<rect width="14" height="14" fill="rgba(20,20,19,0.28)"/><rect width="5" height="14" fill="rgba(20,20,19,0.22)"/>' +
      '</pattern></defs>' +
      `<path d="M0 0H${W}V${H}H0Z${holes}" fill="url(#sim-hatch)" fill-rule="evenodd"/>` +
      list
        .map(
          (s, i) =>
            `<rect x="${s.left + 1}" y="${s.top + 1}" width="${s.right - s.left - 2}" height="${s.bottom - s.top - 2}" ` +
            'fill="none" stroke="#d77757" stroke-width="2" stroke-dasharray="8 6"/>' +
            `<text x="${s.left + 10}" y="${s.top + 22}">${M.preview.simScreen(i + 1)}</text>`,
        )
        .join('');
  };

  /** 按 screens（和"模拟双屏"开关）重新拼世界 */
  const applyScreens = (previousDisplayCenter?: { x: number; y: number }) => {
    const primary = screens.find((s) => s.primary) ?? screens[0];
    const sim = !!tuning.simScreens && screens.length === 1;
    world = sim ? simulateScreens(primary) : [primary, ...screens.filter((s) => s !== primary)];
    const w = buildWorld(world);
    // 任务栏展开时，宠物可能暂时在工作区外。屏幕还在就让 setWorld 把它推回边界。
    const displayRemains = previousDisplayCenter && screenAt(w, previousDisplayCenter.x, previousDisplayCenter.y);
    const lost = !displayRemains && !screenAt(w, pet.pos.x, pet.pos.y) && pet.mode !== 'held';
    pet.setWorld(w);
    space.setViewport(sim ? undefined : screens.find((s) => s.viewport));
    pet.setPlatforms(clipToScreens(rawPlatforms, world, MIN_PLATFORM));
    if (lost) dropHome();
    drawSimScreens(sim ? world : null);
  };
  onLang(() => simLayer && drawSimScreens(world));

  let gotScreens = false;
  host.onScreens((msg) => {
    const { left, right, top, bottom } = pet.screen;
    const displayCenter = { x: (left + right) / 2, y: (top + bottom) / 2 };
    if (msg.remap) {
      // 覆盖层挪了：所有东西换到新坐标
      const { k, dx, dy } = msg.remap;
      displayCenter.x = displayCenter.x * k + dx;
      displayCenter.y = displayCenter.y * k + dy;
      pet.remap(k, dx, dy);
      minis.remap(k, dx, dy);
      squad.remap(k, dx, dy);
      particles.clear();
      rawPlatforms = rawPlatforms.map((p) => ({ ...p, x0: p.x0 * k + dx, x1: p.x1 * k + dx, y: p.y * k + dy }));
      carrierLatest = null;
      carrierSampler.clear();
      sampler.clear();
      if (drag) {
        drag.x0 = drag.x0 * k + dx;
        drag.y0 = drag.y0 * k + dy;
      }
    }
    if (msg.screens.length) screens = msg.screens;
    applyScreens(displayCenter);
    if (!gotScreens) {
      // 开场：从主屏上空掉下来（覆盖层可能横跨好几块屏幕，正中间不一定是主屏）
      gotScreens = true;
      dropHome();
    }
  });
  host.onPlatforms((list) => {
    rawPlatforms = list;
    pet.setPlatforms(clipToScreens(list, world, MIN_PLATFORM));
  });
  host.onInput((zone) => pet.setInputZone(zone));
  // 键鼠多久没动了：决定它睡不睡觉
  window.setInterval(() => {
    if (!skin.actions.includes('sleep') && !squad.active) return;
    void idleMs().then((ms) => {
      pet.setUserIdle(ms);
      for (const peer of squad.peers) peer.setUserIdle(ms);
    });
  }, 2000);

  const carrierSampler = new VelocitySampler(300);
  let carrierLatest: CarrierSample | null = null;
  let trackedId: number | null = null;
  /** 离开窗口后再追踪一会儿：被抛起来的宠物还能落回正在移动的窗口 */
  let trackUntil = 0;
  host.onCarrier((s) => {
    if (s.gone) {
      pet.carrierGone(s.id);
      squad.carrierGone(s.id);
      if (trackedId === s.id) carrierLatest = null;
      return;
    }
    if (s.id !== trackedId) return;
    carrierLatest = s;
    carrierSampler.add(s.t, s.left, s.top);
  });
  const carrierMoving = () => carrierLatest !== null && carrierSampler.idleMs(host.clock()) < 150;

  let dndHidden = false;
  host.onDnd((hidden) => {
    if (hidden === dndHidden) return;
    dndHidden = hidden;
    if (!hidden) {
      // 全屏程序退出后：从天上掉回来
      const s = pet.screen;
      particles.clear();
      pet.dropFrom(clamp(pet.pos.x, s.left + 100, s.right - 100), s.top + (s.bottom - s.top) * 0.05);
    }
  });
  host.ready();

  // ---------- 小助手：报时、休息、日程、待办 ----------

  const bubbles = new Bubbles(pet, () => renderer.hitRect(0), () => dndHidden, () => pet.screen);
  const companion = new Companion(bus, pet, bubbles);
  void companion.start();
  new ClaudeLink(bus, pet, bubbles, minis, () => companion.data.claude, squad).start();

  // ---------- 万圣节彩蛋：10 月 31 日，闲着的时候时不时戴上魔法帽放激光，或者披床单扮鬼 ----------

  setInterval(() => {
    const d = new Date();
    if (d.getMonth() !== 9 || d.getDate() !== 31 || dndHidden || Math.random() > 1 / 20) return;
    // 只在没事干的时候：不打断提醒、不抢 Claude Code 联动的戏
    if (pet.mode !== 'idle' || pet.side !== 'floor' || pet.attentive || pet.agentMood !== 'idle') return;
    if (clips.has('ghost') && Math.random() < 0.4) playClip('ghost');
    else pet.cue('magic');
  }, 30_000);

  // ---------- 平安夜和圣诞节：两天一直戴着圣诞帽。电脑不关机也要到日子戴上、过完摘掉 ----------

  const dressUp = () => (renderer.christmas = isChristmas(new Date()));
  dressUp();
  setInterval(dressUp, 60_000);

  // ---------- 鼠标（支持主宠与所有驻场阵营伙伴独立抓取、抛掷、右键面板） ----------

  let drag: { pet: Pet; id: number; downAt: number; x0: number; y0: number; moved: number } | null = null;
  const pickPetAt = (x: number, y: number): Pet | null => {
    const pad = tuning.hitPadding;
    const peers = squad.peers;
    for (let i = peers.length - 1; i >= 0; i--) {
      if (renderer.hitTestFor(peers[i], x, y, pad)) return peers[i];
    }
    return renderer.hitTest(x, y, pad) ? pet : null;
  };

  canvas.addEventListener('contextmenu', (e) => {
    if (!isTauri || drag || !pickPetAt(e.clientX, e.clientY)) return;
    e.preventDefault();
    void openDebugPanel().catch((error) => console.error('Could not open the tuning panel', error));
  });

  canvas.addEventListener('pointerdown', (e) => {
    if (drag) return;
    const target = pickPetAt(e.clientX, e.clientY);
    if (!target) return;
    // 中键或 Alt+左键点驻场搭档：直接让这只搭档蹦跳退场回家！
    if (target !== pet && (e.button === 1 || (e.button === 0 && e.altKey))) {
      e.preventDefault();
      squad.dismissPet(target);
      return;
    }
    if (e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    drag = { pet: target, id: e.pointerId, downAt: e.timeStamp, x0: e.clientX, y0: e.clientY, moved: 0 };
    sampler.clear();
    sampler.add(e.timeStamp, e.clientX, e.clientY);
    target.grab(e.clientX, e.clientY);
    host.setDragging(true);
    canvas.style.cursor = 'grabbing';
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const coalesced = e.getCoalescedEvents?.() ?? [];
    for (const ce of coalesced.length ? coalesced : [e]) sampler.add(ce.timeStamp, ce.clientX, ce.clientY);
    drag.moved = Math.max(drag.moved, Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0));
    const v = sampler.velocity(e.timeStamp, 50);
    drag.pet.moveHold(e.clientX, e.clientY, v.x, v.y);
  });

  const endDrag = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return;
    const now = e.timeStamp;
    // 松手前已经停住 → 只是放下，不是甩
    const v = sampler.idleMs(now) > 50 ? { x: 0, y: 0 } : sampler.velocity(now, tuning.throwWindowMs);
    const isClick = now - drag.downAt < 220 && drag.moved < 6;
    const heldPet = drag.pet;
    drag = null;
    heldPet.release(v.x, v.y, isClick);
    host.setDragging(false);
    canvas.style.cursor = '';
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('lostpointercapture', endDrag);

  // ---------- 调教面板通信 ----------

  let paused = false;
  let stepFrames = 0;
  let debugPing = -Infinity;
  const skinList = SKINS.map(({ id, name, category }) => ({ id, name, category: category ?? 'creature' as const }));
  const publishState = () =>
    bus.emit('tuning-state', {
      tuning,
      defaults: DEFAULT_TUNING,
      paused,
      skins: skinList,
      skin: skin.id,
      category: skin.category ?? 'creature',
      actions: skin.actions,
      clips: Object.keys(skin.clips ?? {}),
    });

  bus.on('debug-hello', () => {
    debugPing = performance.now();
    publishState();
  });
  bus.on('debug-ping', () => (debugPing = performance.now()));
  bus.on('tuning-set', (patch: Partial<Tuning>) => {
    const sim = tuning.simScreens;
    tuning = mergeTuning(tuning, patch);
    pet.setTuning(tuning);
    if (tuning.simScreens !== sim) applyScreens();
  });
  bus.on('debug-cmd', (msg: { cmd: string; arg?: string }) => {
    // 预设投掷相对宠物现在所在的那块屏幕
    const scr = pet.screen;
    const w = scr.right - scr.left;
    const h = scr.bottom - scr.top;
    switch (msg.cmd) {
      case 'reset': {
        // 托盘"把 Clawd 叫回来"：回到主屏地面中间
        const s = home();
        particles.clear();
        pet.placeOnFloor((s.left + s.right) / 2, (s.top + s.bottom) / 2);
        break;
      }
      case 'dismiss-extras':
        squad.clear();
        minis.clear();
        break;
      case 'squad-dismiss':
        if (msg.arg) squad.dismiss(msg.arg);
        break;
      case 'next-screen': {
        // 调试：从下一块屏幕上空掉下来
        const s = world[(world.indexOf(scr) + 1) % world.length];
        particles.clear();
        pet.dropFrom((s.left + s.right) / 2, s.top + (s.bottom - s.top) * 0.1);
        break;
      }
      case 'pause':
        paused = !paused;
        publishState();
        break;
      case 'step':
        paused = true;
        stepFrames++;
        publishState();
        break;
      case 'replay':
        if (pet.lastLaunch) pet.launch(pet.lastLaunch);
        break;
      case 'preset': {
        const make = msg.arg ? PRESETS[msg.arg] : undefined;
        if (make) {
          const l = make(w, h);
          pet.launch({ ...l, x: l.x + scr.left, y: l.y + scr.top, chute: null });
        }
        break;
      }
      case 'act':
        // 当前皮肤不会的小动作，perform 会拒绝
        if (msg.arg === 'petted' || ACTIVITIES.includes(msg.arg as Activity)) {
          pet.perform(msg.arg as 'petted' | Activity);
        } else if (CUES.includes(msg.arg as Cue)) {
          pet.cue(msg.arg as Cue, { count: new Date().getHours() % 12 || 12 });
        } else if (msg.arg === 'mini') {
          minis.spawn(`debug-${performance.now()}`);
        } else if (msg.arg === 'mini-clear') {
          minis.clear();
        } else if (msg.arg === 'squad-one') {
          squad.summonPartner();
        } else if (msg.arg === 'squad-all') {
          squad.summonAll();
        } else if (msg.arg === 'squad-delivery') {
          squad.triggerDelivery();
        } else if (msg.arg === 'squad-clear') {
          squad.clear();
        } else if (msg.arg?.startsWith('clip:')) {
          playClip(msg.arg.slice(5));
        }
        break;
    }
  });

  // ---------- 托盘菜单直接改的设置：只写回这几项，调教面板里没保存的改动不跟着落盘 ----------

  let saveTimer = 0;
  let unsaved: Record<string, unknown> = {};
  const persist = (patch: Record<string, unknown>) => {
    Object.assign(unsaved, patch);
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(async () => {
      const changes = unsaved;
      unsaved = {};
      try {
        await saveTuning({ ...(await loadTuning()), ...changes });
      } catch (e) {
        console.warn('保存设置失败', e);
      }
    }, 500);
  };

  // ---------- 形象 ----------

  /** 托盘"形象"菜单：名字跟着界面语言走 */
  const sendSkins = () => host.setSkins(skinList.map((s) => ({ ...s, name: skinName(s) })), skin.id);
  sendSkins();
  onLang(sendSkins);
  bus.on('pet-skin', (msg: { id: string }) => {
    const next = SKINS.find((s) => s.id === msg.id);
    if (next && next.id !== skin.id) {
      skin = next;
      applySkin();
      publishState();
      persist({ skin: skin.id });
    }
    // 点的是已选中的那项时，菜单会把勾去掉，所以总是重发一遍
    sendSkins();
  });

  // ---------- 大小：托盘菜单 / 在宠物上滚滚轮（调教面板里开启） ----------

  const setScale = (v: number) => {
    const s = clamp(v, SCALE_DEF.min, SCALE_DEF.max);
    if (s === tuning.petScale) return;
    tuning = mergeTuning(tuning, { petScale: s });
    pet.setTuning(tuning);
    publishState();
    persist({ petScale: s });
  };

  /**
   * 放大/缩小一档：画出来的大小是量化的（见 cellSize），往 dir 方向找下一个看得出变化的大小，
   * 存成它实际画出来的值，这样调教面板滑块显示的就是真实大小。
   */
  const stepScale = (dir: number) => {
    if (!skin.pixelArt) {
      // 平滑画风什么大小都画得出来：每档放大/缩小约 25%
      setScale(Math.round(tuning.petScale * (dir > 0 ? 1.25 : 0.8) * 2) / 2);
      return;
    }
    const dpr = window.devicePixelRatio || 1;
    const cur = cellSize(tuning, dpr, skin.pixelArt);
    const d = Math.sign(dir) * SCALE_DEF.step;
    for (let s = tuning.petScale + d; s >= SCALE_DEF.min && s <= SCALE_DEF.max; s += d) {
      const c = cellSize({ ...tuning, petScale: s }, dpr, skin.pixelArt);
      if (c !== cur) {
        setScale(c >= SCALE_DEF.min && c <= SCALE_DEF.max ? c : s);
        return;
      }
    }
  };

  // 触控板会连续发很小的 delta，攒够一格再变
  let wheelAcc = 0;
  canvas.addEventListener(
    'wheel',
    (e) => {
      if (!tuning.wheelResize) return;
      if (!drag && !renderer.hitTest(e.clientX, e.clientY, tuning.hitPadding)) return;
      e.preventDefault();
      wheelAcc += e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 33 : e.deltaY;
      const notches = Math.trunc(wheelAcc / 100);
      if (!notches) return;
      wheelAcc -= notches * 100;
      for (let i = 0; i < Math.abs(notches); i++) stepScale(-notches);
    },
    { passive: false },
  );

  bus.on('pet-size', (msg: { scale?: number; delta?: number }) => {
    if (typeof msg.scale === 'number') setScale(msg.scale);
    else if (typeof msg.delta === 'number') stepScale(msg.delta);
  });

  // ---------- 主循环 ----------

  let acc = 0;
  let last = performance.now();
  let fps = 0;
  let fpsFrames = 0;
  let fpsT = last;
  let teleT = 0;
  let hover = false;
  let hitSentAt = 0;

  /** 没有任何东西在动：可以降帧省电。搭档和迷你 Clawd 也按同样的标准看：Claude 干活时它们一待就是半天 */
  const calm = () =>
    !drag &&
    !carrierMoving() &&
    // 睡觉一直在冒 Z，飘得很慢，不用为它满帧跑
    particles.list.every((p) => p.kind === 'zzz') &&
    !renderer.animating &&
    petCalm(pet) &&
    squad.pets.every(petCalm) &&
    minis.pets.every(petCalm);

  const schedule = () => {
    if (calm() && tuning.idleFps < 100) {
      setTimeout(() => frame(performance.now()), 1000 / Math.max(1, tuning.idleFps));
    } else {
      requestAnimationFrame(frame);
    }
  };

  // ---------- 走丢自救 ----------

  const describe = () => {
    try {
      return JSON.stringify({
        mode: pet.mode,
        side: pet.side,
        pos: pet.pos,
        vel: pet.vel,
        rot: pet.rot,
        support: pet.support?.id ?? null,
        screens: pet.screens,
        view: [window.innerWidth, window.innerHeight, window.devicePixelRatio],
      });
    } catch {
      return '(state unavailable)';
    }
  };

  // 一帧里抛了异常：以前整个循环就停了，宠物定住或者消失。现在记下来接着跑；
  // 连着出错多半是宠物状态坏了，叫回来重置一下
  let frameErrors = 0;
  let errorStreak = 0;
  const guarded = (fn: () => void) => {
    try {
      fn();
      errorStreak = 0;
    } catch (e) {
      console.error(e);
      if (++frameErrors <= 5) host.log(`frame error: ${e instanceof Error ? (e.stack ?? e.message) : String(e)} state=${describe()}`);
      if (++errorStreak % 30 === 0) dropHome();
    }
  };

  // 宠物跑到所有屏幕外面 2 秒还没回来，或者坐标成了 NaN：自动"叫回来"，记一笔诊断日志。
  // 在屏幕里却在画布外面（覆盖层的坐标换算对不上）叫回来也没用，只记日志。
  let outSince: number | null = null;
  let offViewSince: number | null = null;
  let watchT = 0;
  let recalls = 0;
  let offViewLogs = 0;
  const watchdog = (now: number) => {
    if (now - watchT < 250) return;
    watchT = now;
    if (pet.mode === 'held') {
      outSince = offViewSince = null;
      return;
    }
    const { x, y } = pet.pos;
    const finite = [x, y, pet.vel.x, pet.vel.y, pet.rot].every(Number.isFinite);
    const m = Math.max(pet.halfW, pet.halfH);
    const onScreen = finite && pet.world.areas.some((s) => x >= s.left - m && x <= s.right + m && y >= s.top - m && y <= s.bottom + m);
    if (!onScreen) {
      outSince ??= now;
      if (finite && now - outSince < 2000) return;
      if (recalls++ < 20) host.log(`pet left every screen, recalled it: ${describe()}`);
      outSince = null;
      dropHome();
      return;
    }
    outSince = null;
    const inView = x >= -m && x <= window.innerWidth + m && y >= -m && y <= window.innerHeight + m;
    if (inView) {
      offViewSince = null;
      return;
    }
    offViewSince ??= now;
    if (now - offViewSince >= 2000 && offViewLogs < 3) {
      offViewLogs++;
      offViewSince = null;
      host.log(`pet is on a screen but outside the overlay canvas: ${describe()}`);
    }
  };

  const frame = (now: number) => {
    if (dndHidden) {
      last = now;
      // 覆盖层已被隐藏：什么都不算，低频等待恢复
      setTimeout(() => frame(performance.now()), 250);
      guarded(() => bubbles.frame(now));
      return;
    }
    guarded(() => {
      update(now);
      watchdog(now);
    });
    try {
      schedule();
    } catch {
      requestAnimationFrame(frame);
    }
  };

  /** 一帧：算物理、画出来、告诉原生侧可点击区域 */
  const update = (now: number) => {
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now;

    const cursor: Vec2 | null = host.cursor();
    if (!drag) {
      hover = host.hovering();
      const style = hover ? 'grab' : '';
      if (canvas.style.cursor !== style) canvas.style.cursor = style;
    }

    // 追踪脚下的窗口（主宠优先，否则追踪驻场搭档脚下的窗口；离开后再追 0.6 秒）
    const supportId = pet.support?.id ?? squad.peers.find((p) => p.support)?.support?.id ?? null;
    if (supportId !== null) trackUntil = now + 600;
    const wantId = supportId ?? (now < trackUntil ? trackedId : null);
    if (wantId !== trackedId) {
      trackedId = wantId;
      carrierLatest = null;
      carrierSampler.clear();
      pet.resetCarrier();
      squad.resetCarrier();
      host.setCarrier(wantId);
    }
    if (carrierLatest) {
      const t = host.clock();
      const v =
        carrierSampler.idleMs(t) > 50 ? { x: 0, y: 0 } : carrierSampler.velocity(t, tuning.carrierWindowMs);
      pet.updateCarrier(carrierLatest.id, carrierLatest.left, carrierLatest.top, v.x, v.y);
      squad.updateCarrier(carrierLatest.id, carrierLatest.left, carrierLatest.top, v.x, v.y);
    }

    let simDt = 0;
    if (!paused) acc += dt * tuning.timeScale;
    else if (stepFrames > 0) {
      acc += 1 / 60;
      stepFrames--;
    }
    let n = 0;
    while (acc >= STEP && n < MAX_STEPS) {
      pet.step(STEP, cursor);
      for (const ev of pet.consumeEvents()) if (tuning.particles) particles.handle(ev);
      squad.step(STEP, cursor);
      minis.step(STEP, cursor);
      if (pet.hitstop <= 0) particles.step(STEP);
      acc -= STEP;
      simDt += STEP;
      n++;
    }
    if (n >= MAX_STEPS) acc = 0;

    renderer.draw(pet, particles, tuning, simDt, [...squad.extras, ...minis.pets]);
    const bubble = bubbles.frame(now);

    // 把可点击区域告诉原生侧（它负责悬停判定和点击穿透）。平静时 10Hz 就够。
    if (!calm() || now - hitSentAt >= 100) {
      hitSentAt = now;
      const hits: HitRect[] = [];
      const body = renderer.hitRect(tuning.hitPadding);
      if (body) hits.push(body);
      for (const peer of squad.peers) {
        const pb = renderer.hitRectFor(peer, tuning.hitPadding);
        if (pb) hits.push(pb);
      }
      if (bubble) hits.push(bubble);
      host.setHitRects(hits);
    }

    fpsFrames++;
    if (now - fpsT >= 500) {
      fps = (fpsFrames * 1000) / (now - fpsT);
      fpsFrames = 0;
      fpsT = now;
    }
    // 只有调教面板开着（最近发过 ping）才发遥测
    if (now - teleT >= 100 && now - debugPing < 5000) {
      teleT = now;
      const t: Telemetry = {
        mode: pet.mode,
        side: pet.side,
        x: pet.pos.x,
        y: pet.pos.y,
        vx: pet.vel.x,
        vy: pet.vel.y,
        speed: Math.hypot(pet.vel.x, pet.vel.y),
        rot: pet.rot,
        angVel: pet.angVel,
        dizzy: pet.dizzy,
        lastImpact: pet.lastImpact,
        hasLaunch: pet.lastLaunch !== null,
        fps,
        paused,
        hover: hover || drag !== null,
        cursor,
        support: pet.support?.id ?? null,
        canWindowHop: pet.canWindowHop,
        carrierSpeed: Math.hypot(pet.carrier.vx, pet.carrier.vy),
        platforms: pet.platforms.length,
        screen: world.indexOf(pet.screen) + 1,
        screens: world.length,
        input: pet.inputZone
          ? [pet.inputZone.left, pet.inputZone.top, pet.inputZone.right, pet.inputZone.bottom]
          : null,
        fleeing: pet.fleeing,
        squad: squad.roster(),
        minis: minis.pets.length,
      };
      bus.emit('telemetry', t);
    }
  };
  requestAnimationFrame(frame);
  // 开发时：浏览器预览面板在后台没有 rAF，用 __clawd.advance(秒) 手动往前推几帧
  if (import.meta.env.DEV) {
    let fakeNow = performance.now();
    Object.assign((window as unknown as { __clawd: object }).__clawd, {
      advance: (sec: number) => {
        for (let i = 0; i < sec * 60; i++) update((fakeNow = Math.max(fakeNow + 1000 / 60, performance.now())));
      },
    });
  }
}

/** 浏览器预览：给个桌面似的背景和打开调教面板的入口 */
function setupBrowserPreview() {
  document.body.classList.add('browser');
  const bar = document.createElement('div');
  bar.className = 'preview-bar';
  const btn = document.createElement('button');
  btn.onclick = () => void openDebugPanel();
  // 测试"避让输入框"：点进去打字，Clawd 会让开
  const input = document.createElement('textarea');
  input.className = 'preview-input';
  const localize = () => {
    btn.textContent = M.preview.openPanel;
    bar.replaceChildren(M.preview.bar, btn);
    input.placeholder = M.preview.input;
  };
  localize();
  onLang(localize);
  document.body.append(bar, input);
  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLTextAreaElement) return;
    if (e.key === 'd' || e.key === 'D') void openDebugPanel();
  });
}

void main();
