import { DuoDirector, type InteractionEvent } from '../engine/interact';
import { clamp } from '../engine/math';
import { DEFAULT_TUNING, mergeTuning, type Tuning } from '../engine/params';
import { ParticleSystem } from '../engine/particles';
import { Pet, type Platform } from '../engine/pet';
import { VelocitySampler } from '../engine/throw';
import { Renderer } from '../render/renderer';
import { SKINS, findSkin } from '../skin/registry';
import type { Skin } from '../skin/types';

const STEP = 1 / 120;
const MAX_STEPS = 24;

interface MockWin {
  id: number;
  el: HTMLElement;
  x: number;
  y: number;
  w: number;
  h: number;
}

function setupToolbarFallback(bar: HTMLElement) {
  if ('focusGroup' in HTMLElement.prototype) return;
  const items = Array.from(bar.querySelectorAll<HTMLElement>('button, select'));
  if (!items.length) return;
  items.forEach((el, i) => (el.tabIndex = i ? -1 : 0));
  bar.addEventListener('focusin', ({ target }) => {
    if (target instanceof HTMLElement && items.includes(target)) {
      items.forEach((el) => (el.tabIndex = el === target ? 0 : -1));
    }
  });
  bar.addEventListener('keydown', (e) => {
    const cur = document.activeElement;
    if (!(cur instanceof HTMLElement)) return;
    const idx = items.indexOf(cur);
    if (idx < 0) return;
    const rtl = getComputedStyle(bar).direction === 'rtl';
    let next = -1;
    if (e.key === 'ArrowRight') next = (idx + (rtl ? -1 : 1) + items.length) % items.length;
    else if (e.key === 'ArrowLeft') next = (idx + (rtl ? 1 : -1) + items.length) % items.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = items.length - 1;
    if (next < 0) return;
    // select 展开或需要左右微调时保留自身行为，仅在非 select 时切焦点
    if (cur.tagName === 'SELECT' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return;
    e.preventDefault();
    items[next].focus();
  });
}

function main() {
  const desktop = document.getElementById('desktop') as HTMLElement;
  const canvas = document.getElementById('stage') as HTMLCanvasElement;
  const callouts = document.getElementById('callouts') as HTMLElement;
  const statusEl = document.getElementById('status') as HTMLElement;
  const selA = document.getElementById('skinA') as HTMLSelectElement;
  const selB = document.getElementById('skinB') as HTMLSelectElement;
  const dotA = document.getElementById('dotA') as HTMLElement;
  const dotB = document.getElementById('dotB') as HTMLElement;
  const toolbar = document.querySelector<HTMLElement>('[role="toolbar"]');
  if (toolbar) setupToolbarFallback(toolbar);

  // 填充所有可用皮肤（包括刚加入的 Gemini）
  for (const s of SKINS) {
    selA.add(new Option(s.name, s.id));
    selB.add(new Option(s.name, s.id));
  }
  const hasGemini = SKINS.some((s) => s.id === 'gemini');
  const hasMissClaude = SKINS.some((s) => s.id === 'miss-claude');
  selA.value = hasGemini ? 'gemini' : SKINS[0].id;
  selB.value = hasMissClaude ? 'miss-claude' : SKINS.find((s) => s.id !== selA.value)?.id ?? SKINS[0].id;

  let skinA: Skin = findSkin(selA.value);
  let skinB: Skin = findSkin(selB.value);

  const tuning: Tuning = mergeTuning(DEFAULT_TUNING, {
    petScale: 6.2,
    activityChance: 0.45,
    idleMin: 1.4,
    idleMax: 3.4,
    platformJumpChance: 0.35,
  });

  const stageRect = () => ({ left: 0, top: 0, right: desktop.clientWidth || 1200, bottom: desktop.clientHeight || 720 });
  const bounds = stageRect();

  const petA = new Pet(tuning, skinA.grid, bounds);
  const petB = new Pet(tuning, skinB.grid, bounds);
  const particles = new ParticleSystem();
  const renderer = new Renderer(canvas, skinA);
  const director = new DuoDirector();

  const applySkins = () => {
    skinA = findSkin(selA.value);
    skinB = findSkin(selB.value);
    dotA.style.background = skinA.palette.body ?? '#8373ce';
    dotB.style.background = skinB.palette.body ?? '#f39360';
    renderer.setSkin(skinA);
    petA.setGrid(skinA.grid, { pixelArt: skinA.pixelArt, actions: skinA.actions, windowPlay: skinA.windowPlay });
    petB.setGrid(skinB.grid, { pixelArt: skinB.pixelArt, actions: skinB.actions, windowPlay: skinB.windowPlay });
  };
  applySkins();

  // 模拟窗口列表（顶边作为真实 Platform，拖动时会带动物体惯性）
  const winEls = [
    { id: 1, el: document.getElementById('win1') as HTMLElement },
    { id: 2, el: document.getElementById('win2') as HTMLElement },
  ];
  const wins: MockWin[] = [];

  const syncWindows = () => {
    const dr = desktop.getBoundingClientRect();
    wins.length = 0;
    for (const { id, el } of winEls) {
      const r = el.getBoundingClientRect();
      wins.push({ id, el, x: r.left - dr.left, y: r.top - dr.top, w: r.width, h: r.height });
    }
    const plats: Platform[] = wins.map((w) => ({ id: w.id, x0: w.x, x1: w.x + w.w, y: w.y }));
    petA.setPlatforms(plats);
    petB.setPlatforms(plats);
  };

  const resize = () => {
    const b = stageRect();
    const dpr = window.devicePixelRatio || 1;
    renderer.resize(b.right, b.bottom, dpr);
    petA.setPixelRatio(dpr);
    petB.setPixelRatio(dpr);
    petA.setBounds(b);
    petB.setBounds(b);
    syncWindows();
  };
  resize();
  window.addEventListener('resize', resize);

  const resetPositions = () => {
    const b = stageRect();
    director.reset();
    particles.clear();
    petA.support = null;
    petB.support = null;
    petA.dizzy = 0;
    petB.dizzy = 0;
    petA.taDa = 0;
    petB.taDa = 0;
    petA.emote = null;
    petB.emote = null;
    petA.placeOnFloor(b.right * 0.34);
    petB.placeOnFloor(b.right * 0.66);
    petA.dir = 1;
    petB.dir = -1;
    petA.mode = 'idle';
    petB.mode = 'idle';
    petA.modeTime = 0;
    petB.modeTime = 0;
    petA.modeDuration = 2.5;
    petB.modeDuration = 2.5;
  };
  resetPositions();

  // ---------- 事件播报与浮动漫画提示 ----------

  const showCallout = (text: string, x: number, y: number) => {
    const b = stageRect();
    const el = document.createElement('div');
    el.className = 'callout';
    el.textContent = text;
    el.style.left = `${clamp(x, 120, b.right - 120)}px`;
    el.style.top = `${clamp(y - 70, 56, b.bottom - 30)}px`;
    callouts.append(el);
    window.setTimeout(() => el.remove(), 2200);
  };

  const describeEvent = (ev: InteractionEvent): string => {
    const names: [string, string] = [skinA.name, skinB.name];
    const actor = names[ev.actor];
    const target = names[ev.target];
    switch (ev.kind) {
      case 'bowling':
        return `🎳 保龄球全中！${actor} 一记冲撞把 ${target} 撞飞了`;
      case 'shove':
        return `🪟 狭路相逢！${actor} 把 ${target} 挤下了窗台`;
      case 'bump':
        return `💥 撞个满怀！${actor} 和 ${target} 迎面撞到了一起`;
      case 'spectate':
        return `🍵 捧茶吃瓜：${actor} 凑到 ${target} 旁边边喝茶边指点代码`;
      case 'high-five':
        return `🤝 默契击掌！${actor} 和 ${target} 跃起击掌爆出火花`;
      case 'dual-celebrate':
        return `🎉 双人庆祝！${target} 跟着 ${actor} 一起起跳撒彩纸`;
      case 'chain-zap':
        return `⚡ 连带漏电！${actor} 报错被电炸毛，电弧顺带电翻了 ${target}`;
      case 'gawk-zap':
        return `⚡ 吃瓜看戏：${actor} 惊呆地看着 ${target} 被电`;
      case 'jealous':
        return `💢 吃醋跺脚！${actor} 鼓起包子脸冲到 ${target} 旁边求摸`;
      case 'delivery':
        return `📦 卷轴送达！${actor} 抱着上下文包裹交给了 ${target}`;
    }
  };

  const report = (msg: string, x?: number, y?: number) => {
    statusEl.textContent = msg;
    if (x !== undefined && y !== undefined) showCallout(msg, x, y);
  };

  // ---------- 一键互动场景 ----------

  const runScene = (scene: string) => {
    const b = stageRect();
    syncWindows();
    if (scene === 'reset') {
      resetPositions();
      report(`已重置：${skinA.name} 和 ${skinB.name} 回到舞台两侧`);
      return;
    }

    if (scene === 'bowling') {
      director.reset();
      petB.support = null;
      petB.placeOnFloor(b.right * 0.66);
      petB.dir = -1;
      petB.mode = 'idle';
      petB.modeTime = 0;
      petB.modeDuration = 4;

      petA.support = null;
      const startX = b.right * 0.24;
      const dist = petB.pos.x - startX;
      petA.launch({
        x: startX,
        y: petB.pos.y - 36,
        vx: Math.max(950, dist * 2.1),
        vy: -360,
        rot: 0,
        angVel: 10,
      });
      report(`🎳 发射 ${skinA.name}！直冲 ${skinB.name} 飞去……`);
      return;
    }

    if (scene === 'shove') {
      director.reset();
      const w = wins[0];
      const plat: Platform = { id: w.id, x0: w.x, x1: w.x + w.w, y: w.y };
      // 让 A 靠窗口内侧，B 靠窗口右边缘，迎面走过去触发挤下窗台
      petA.side = 'floor';
      petB.side = 'floor';
      petA.support = plat;
      petB.support = plat;
      petA.pos = { x: plat.x0 + w.w * 0.38, y: plat.y - petA.halfH };
      petB.pos = { x: plat.x0 + w.w * 0.78, y: plat.y - petB.halfH };
      petA.vel = { x: 0, y: 0 };
      petB.vel = { x: 0, y: 0 };
      petA.rot = 0;
      petB.rot = 0;
      petA.dir = 1;
      petB.dir = -1;
      petA.mode = 'walk';
      petB.mode = 'walk';
      petA.modeTime = 0;
      petB.modeTime = 0;
      petA.modeDuration = 4;
      petB.modeDuration = 4;
      report(`🪟 ${skinA.name} 和 ${skinB.name} 在窗口顶边迎面相遇……`);
      return;
    }

    if (scene === 'spectate') {
      director.reset();
      petA.support = null;
      petB.support = null;
      petA.placeOnFloor(b.right * 0.38);
      petB.placeOnFloor(b.right * 0.72);
      petA.dir = 1;
      petB.dir = -1;
      petA.perform('laptop');
      petB.mode = 'idle';
      petB.modeTime = 0;
      petB.modeDuration = 4;
      director.triggerSpectate(0, petA, petB);
      report(`💻 ${skinA.name} 开始敲代码，${skinB.name} 正凑过来围观……`);
      return;
    }

    if (scene === 'celebrate') {
      director.reset();
      petA.support = null;
      petB.support = null;
      petA.placeOnFloor(b.right * 0.44);
      petB.placeOnFloor(b.right * 0.56);
      petA.dir = 1;
      petB.dir = -1;
      petA.mode = 'idle';
      petB.mode = 'idle';
      petA.cue('celebrate');
      report(`🎉 ${skinA.name} 完成任务起跳撒彩纸！`);
      return;
    }

    if (scene === 'zap') {
      director.reset();
      petA.support = null;
      petB.support = null;
      petA.placeOnFloor(b.right * 0.45);
      petB.placeOnFloor(b.right * 0.55);
      petA.dir = 1;
      petB.dir = -1;
      petA.mode = 'idle';
      petB.mode = 'idle';
      petA.cue('zap');
      report(`⚡ ${skinA.name} 工具报错被电！小心漏电……`);
      return;
    }

    if (scene === 'jealous') {
      director.reset();
      petA.support = null;
      petB.support = null;
      petA.placeOnFloor(b.right * 0.36);
      petB.placeOnFloor(b.right * 0.68);
      petA.dir = 1;
      petB.dir = -1;
      petA.perform('petted');
      petA.modeDuration = 3.5;
      petB.mode = 'idle';
      petB.modeTime = 0;
      petB.modeDuration = 3;
      director.triggerJealous(0, petA, petB);
      report(`❤️ ${skinA.name} 正在享受摸头，${skinB.name} 注意到了……`);
      return;
    }

    if (scene === 'delivery') {
      director.reset();
      petA.support = null;
      petB.support = null;
      petA.placeOnFloor(b.right * 0.34);
      petB.placeOnFloor(b.right * 0.72);
      petA.dir = 1;
      petB.dir = -1;
      petA.mode = 'idle';
      petA.modeTime = 0;
      petA.modeDuration = 6;
      director.triggerDelivery(1, 0, [petA, petB]);
      report(`📦 ${skinB.name} 抱起发光上下文卷轴，正在给 ${skinA.name} 送货……`);
      return;
    }

    if (scene === 'gag') {
      director.reset();
      petA.support = null;
      petB.support = null;
      petA.placeOnFloor(b.right * 0.36);
      petB.placeOnFloor(b.right * 0.66);
      const pickGag = (p: Pet) => {
        for (const act of ['dive', 'mcp', 'banana', 'alchemy', 'scroll', 'ponder', 'spout', 'coin'] as const) {
          if (p.actions.has(act) && p.perform(act)) return act;
        }
        return 'celebrate';
      };
      const gA = pickGag(petA);
      const gB = pickGag(petB);
      if (gA === 'celebrate') petA.cue('celebrate');
      if (gB === 'celebrate') petB.cue('celebrate');
      report(`🍌 整活大秀：${skinA.name}（${gA}） × ${skinB.name}（${gB}）！`);
    }
  };

  selA.addEventListener('change', () => {
    applySkins();
    report(`角色 A 已切换为 ${skinA.name}`);
  });
  selB.addEventListener('change', () => {
    applySkins();
    report(`角色 B 已切换为 ${skinB.name}`);
  });
  document.querySelectorAll<HTMLButtonElement>('[data-scene]').forEach((btn) => {
    btn.addEventListener('click', () => runScene(btn.dataset.scene!));
  });

  // ---------- 鼠标交互：双宠抓取投掷 + 摸头 + 拖动模拟窗口 ----------

  let cursor: { x: number; y: number } | null = null;
  let draggingPet: Pet | null = null;
  let dragPointerId = -1;
  const sampler = new VelocitySampler();
  const winSampler = new VelocitySampler(300);

  let draggingWin: { win: MockWin; ox: number; oy: number } | null = null;

  const toStage = (e: PointerEvent) => {
    const r = desktop.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const pickPet = (x: number, y: number): Pet | null => {
    const pad = tuning.hitPadding;
    // 后画的 petB 在最上层，优先拾取
    if (renderer.hitTestFor(petB, x, y, pad)) return petB;
    if (renderer.hitTest(x, y, pad)) return petA;
    return null;
  };

  desktop.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const p = toStage(e);
    const hit = pickPet(p.x, p.y);
    if (hit) {
      e.preventDefault();
      draggingPet = hit;
      dragPointerId = e.pointerId;
      desktop.setPointerCapture(e.pointerId);
      hit.grab(p.x, p.y);
      sampler.clear();
      sampler.add(performance.now(), p.x, p.y);
      desktop.style.cursor = 'grabbing';
      const who = hit === petA ? skinA.name : skinB.name;
      report(`拎起了 ${who}！朝另一只甩出去试试保龄球撞击`);
      return;
    }

    const bar = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-drag-win]');
    if (bar) {
      const id = bar.dataset.dragWin === 'win1' ? 1 : 2;
      const win = wins.find((w) => w.id === id);
      if (win) {
        draggingWin = { win, ox: p.x - win.x, oy: p.y - win.y };
        dragPointerId = e.pointerId;
        desktop.setPointerCapture(e.pointerId);
        winSampler.clear();
        winSampler.add(performance.now(), win.x, win.y);
      }
    }
  });

  desktop.addEventListener('pointermove', (e) => {
    const p = toStage(e);
    cursor = p;
    const now = performance.now();

    if (draggingPet && e.pointerId === dragPointerId) {
      sampler.add(now, p.x, p.y);
      const v = sampler.velocity(now, tuning.throwWindowMs);
      draggingPet.moveHold(p.x, p.y, v.x, v.y);
      return;
    }

    if (draggingWin && e.pointerId === dragPointerId) {
      const b = stageRect();
      const nx = clamp(p.x - draggingWin.ox, 12, b.right - draggingWin.win.w - 12);
      const ny = clamp(p.y - draggingWin.oy, 12, b.bottom - draggingWin.win.h - 12);
      draggingWin.win.el.style.left = `${nx}px`;
      draggingWin.win.el.style.right = 'auto';
      draggingWin.win.el.style.top = `${ny}px`;
      syncWindows();
      winSampler.add(now, nx, ny);
      const v = winSampler.velocity(now, tuning.carrierWindowMs);
      petA.updateCarrier(draggingWin.win.id, nx, ny, v.x, v.y);
      petB.updateCarrier(draggingWin.win.id, nx, ny, v.x, v.y);
      return;
    }

    desktop.style.cursor = pickPet(p.x, p.y) ? 'grab' : '';
  });

  const endDrag = (e: PointerEvent) => {
    if (e.pointerId !== dragPointerId) return;
    const now = performance.now();
    if (draggingPet) {
      const v = sampler.idleMs(now) > 50 ? { x: 0, y: 0 } : sampler.velocity(now, tuning.throwWindowMs);
      draggingPet.release(v.x, v.y, false);
      draggingPet = null;
      desktop.style.cursor = '';
    }
    if (draggingWin) {
      petA.updateCarrier(draggingWin.win.id, draggingWin.win.x, draggingWin.win.y, 0, 0);
      petB.updateCarrier(draggingWin.win.id, draggingWin.win.x, draggingWin.win.y, 0, 0);
      draggingWin = null;
    }
    dragPointerId = -1;
  };

  desktop.addEventListener('pointerup', endDrag);
  desktop.addEventListener('pointercancel', endDrag);
  desktop.addEventListener('pointerleave', () => {
    if (!draggingPet && !draggingWin) cursor = null;
  });

  // ---------- 主循环 ----------

  let last = performance.now();
  let acc = 0;

  const frame = (now: number) => {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now;
    acc += dt;

    let steps = 0;
    while (acc >= STEP && steps < MAX_STEPS) {
      petA.step(STEP, draggingPet === petB ? null : cursor);
      petB.step(STEP, draggingPet === petA ? null : cursor);
      director.step(STEP, petA, petB);
      for (const ev of petA.consumeEvents()) particles.handle(ev);
      for (const ev of petB.consumeEvents()) particles.handle(ev);
      for (const ev of director.consumeFx()) particles.handle(ev);
      for (const ev of director.consumeEvents()) report(describeEvent(ev), ev.x, ev.y);
      particles.step(STEP);
      acc -= STEP;
      steps++;
    }

    renderer.draw(petA, particles, tuning, dt, [{ pet: petB, skin: skinB }]);
  };

  requestAnimationFrame(frame);
}

main();
