// 桌面多阵营驻场剧场（FactionSquad）：
// 1. 当多个 AI 工具（Claude / Antigravity / Codex / DSH）同时活跃时，自动召唤对应阵营的同画风角色（像素组或拟人组）下场；
// 2. 一轮任务结束后，自动召唤来的搭档留场庆祝片刻（arenaStaySec）便会自动蹦跳退场，不再傻站到天荒地老；
// 3. 也支持从调教面板手动一键「召唤搭档」「全阵营集结」，或随时点 × / Alt+点击 / 中键点击单独送回任意搭档！

import type { AgentProvider } from '../claude/agent';
import { DuoDirector } from '../engine/interact';
import { clamp, rand, type Vec2 } from '../engine/math';
import type { Tuning } from '../engine/params';
import type { ParticleSystem } from '../engine/particles';
import { type AgentMood, type Bounds, Pet, type Platform } from '../engine/pet';
import { CompanionSpace } from './companion-space';
import type { World } from '../engine/world';
import type { ExtraPet } from '../render/renderer';
import { findSkin } from '../skin/registry';
import type { Skin, SkinCategory } from '../skin/types';

const PROVIDERS: readonly AgentProvider[] = ['claude', 'agy', 'codex', 'dsh'];

/** 还没有专属皮肤的阵营：可以联动，但不下场当伙伴（否则会和主宠撞脸） */
const CHAMPIONLESS: ReadonlySet<AgentProvider> = new Set<AgentProvider>(['pi']);

// pi 还没有自己的皮肤，先借用 Clawd 的；CHAMPIONLESS 保证这身皮只会出现在主宠身上
const CREATURE_CHAMPION: Record<AgentProvider, string> = {
  claude: 'clawd',
  agy: 'gemini-star',
  codex: 'knotty',
  dsh: 'mini-whale',
  pi: 'clawd',
};

const HUMANOID_CHAMPION: Record<AgentProvider, string> = {
  claude: 'miss-claude',
  agy: 'gemini',
  codex: 'codex',
  dsh: 'blue-whale',
  pi: 'miss-claude',
};

/** 反查某个皮肤属于哪个 AI 阵营（用于判断主宠物已经代表了哪一家） */
export function skinProvider(skinId: string): AgentProvider {
  if (skinId === 'gemini' || skinId === 'gemini-star') return 'agy';
  if (skinId === 'codex' || skinId === 'knotty') return 'codex';
  if (skinId === 'blue-whale' || skinId === 'mini-whale' || skinId === 'clawd-dsh') return 'dsh';
  return 'claude';
}

export function championSkinId(provider: AgentProvider, category: SkinCategory = 'creature'): string {
  return category === 'humanoid' ? HUMANOID_CHAMPION[provider] : CREATURE_CHAMPION[provider];
}

export interface SquadRosterItem {
  key: string;
  name: string;
  skinId: string;
  provider?: AgentProvider;
  manual: boolean;
  mode: string;
  /** 自动召唤搭档距离退场的剩余秒数（null = 正在干活或手动常驻） */
  leaveIn: number | null;
}

interface Member {
  key: string;
  provider?: AgentProvider;
  manual: boolean;
  skin: Skin;
  pet: Pet;
  leftAt: number | null;
  /** 对应 AI 会话当前是否已回到空闲（用于倒计时自动退场） */
  agentIdle: boolean;
  /** 已连续空闲的秒数 */
  idleElapsed: number;
}

const LEAVE_AFTER = 0.35;
const MAX_PEERS = 3;
/** 正在表演退场前谢幕/社交动作时先等它做完再蹦走 */
const BUSY_FINALE = new Set(['held', 'highFive', 'shove', 'carry']);

export class FactionSquad {
  private list: Member[] = [];
  private t = 0;
  readonly director = new DuoDirector();
  private synced: {
    tuning: Tuning | null;
    world: World | null;
    platforms: Platform[] | null;
    zone: Bounds | null;
    dpr: number;
  } = { tuning: null, world: null, platforms: null, zone: null, dpr: 1 };

  constructor(
    private main: Pet,
    private mainSkin: () => Skin,
    private particles: ParticleSystem,
    private look: () => { dpr: number; particles: boolean },
    private space = new CompanionSpace(main),
  ) {}

  get active(): boolean {
    return this.list.length > 0;
  }

  get peers(): Pet[] {
    return this.list.filter((m) => m.leftAt === null).map((m) => m.pet);
  }

  get extras(): ExtraPet[] {
    return this.list.map((m) => ({ pet: m.pet, skin: m.skin }));
  }

  /** 当前在场搭档花名册（供调教面板实时展示与单独点 × 送回） */
  roster(): SquadRosterItem[] {
    const stay = Math.max(0, this.main.tuning.arenaStaySec ?? 12);
    return this.list
      .filter((m) => m.leftAt === null)
      .map((m) => ({
        key: m.key,
        name: m.skin.name,
        skinId: m.skin.id,
        provider: m.provider,
        manual: m.manual,
        mode: m.pet.mode,
        leaveIn: !m.manual && m.agentIdle ? Math.max(0, Math.ceil(stay - m.idleElapsed)) : null,
      }));
  }

  /** 按阵营查找当前在场的宠物（主宠代表该阵营时直接返回主宠） */
  petFor(provider?: AgentProvider): Pet {
    const p: AgentProvider = provider ?? 'claude';
    if (skinProvider(this.mainSkin().id) === p) return this.main;
    const found = this.list.find((m) => m.leftAt === null && m.provider === p);
    return found ? found.pet : this.main;
  }

  /** 根据活跃会话同步自动召唤的阵营角色，并更新各角色的 mood 与 Context 吃撑肥胖度 */
  syncProviders(states: Map<AgentProvider, { mood: AgentMood; bloat: number }>) {
    const T = this.main.tuning;
    const mainProv = skinProvider(this.mainSkin().id);
    const mainState = states.get(mainProv);
    const useBloat = !!T.contextBloat;

    if (!T.arenaAuto) {
      // 未开启自动召唤：所有状态汇总到主宠，自动召唤过的伙伴退场
      for (const m of this.list) if (!m.manual) this.dismiss(m.key);
      let bestMood: AgentMood = 'idle';
      let maxBloat = 0;
      const rank: Record<AgentMood, number> = { idle: 0, thinking: 1, compacting: 2, working: 3 };
      for (const v of states.values()) {
        if (rank[v.mood] > rank[bestMood]) bestMood = v.mood;
        maxBloat = Math.max(maxBloat, v.bloat);
      }
      this.main.setAgentMood(bestMood);
      this.main.setBloat(useBloat ? maxBloat : 0);
      return;
    }

    // 主宠只管自己所属阵营
    if (mainState) {
      this.main.setAgentMood(mainState.mood);
      this.main.setBloat(useBloat ? mainState.bloat : 0);
    } else {
      this.main.setAgentMood('idle');
      this.main.setBloat(0);
    }

    for (const [prov, st] of states) {
      if (prov === mainProv || CHAMPIONLESS.has(prov)) continue;
      let member = this.list.find((m) => m.leftAt === null && m.provider === prov);
      if (!member && st.mood !== 'idle') {
        member = this.spawnProvider(prov, false) ?? undefined;
      }
      if (member) {
        member.pet.setAgentMood(st.mood);
        member.pet.setBloat(useBloat ? st.bloat : 0);
        if (st.mood === 'idle') {
          member.agentIdle = true;
        } else {
          member.agentIdle = false;
          member.idleElapsed = 0;
        }
      }
    }

    // 会话已彻底关闭（SessionEnd / 断开联动）的非手动伙伴立即功成身退；
    // 仍在 states 里但已 Stop 回到 idle 的，由 step() 按 arenaStaySec 倒计时优雅退场
    for (const m of this.list) {
      if (m.leftAt !== null || !m.provider) continue;
      if (!states.has(m.provider)) {
        m.agentIdle = true;
        if (!m.manual) this.dismiss(m.key);
      }
    }
  }

  /** 主宠物切换画风（比如从像素切到拟人）：在场的阵营伙伴也跟着切换对应画风的皮肤 */
  restyle() {
    const cat = this.mainSkin().category ?? 'creature';
    const mainProv = skinProvider(this.mainSkin().id);
    for (const m of this.list) {
      if (m.leftAt !== null || !m.provider) continue;
      if (m.provider === mainProv && !m.manual) {
        this.dismiss(m.key);
        continue;
      }
      const nextSkin = findSkin(championSkinId(m.provider, cat));
      m.skin = nextSkin;
      m.pet.setGrid(nextSkin.grid, {
        pixelArt: nextSkin.pixelArt,
        actions: nextSkin.actions,
        windowPlay: nextSkin.windowPlay,
      });
    }
  }

  /** 手动召唤一只同画风的死对头/好搭档下场互动 */
  summonPartner(): Pet | null {
    const mainProv = skinProvider(this.mainSkin().id);
    const taken = new Set<AgentProvider>([mainProv]);
    for (const m of this.list) if (m.leftAt === null && m.provider) taken.add(m.provider);
    const nextProv = PROVIDERS.find((p) => !taken.has(p));
    if (!nextProv) {
      // 如果已有自动召唤的在场伙伴，点手动召唤就把它升级为常驻伙伴
      const auto = this.list.find((m) => m.leftAt === null && !m.manual);
      if (auto) {
        auto.manual = true;
        auto.idleElapsed = 0;
        return auto.pet;
      }
      return null;
    }
    const m = this.spawnProvider(nextProv, true);
    return m?.pet ?? null;
  }

  /** 四大阵营全员集结（pi 暂时没有专属皮肤，不带它下场） */
  summonAll() {
    const mainProv = skinProvider(this.mainSkin().id);
    for (const p of PROVIDERS) {
      if (p === mainProv) continue;
      const existing = this.list.find((m) => m.leftAt === null && m.provider === p);
      if (existing) {
        existing.manual = true;
        existing.idleElapsed = 0;
      } else {
        this.spawnProvider(p, true);
      }
    }
  }

  /** 触发一次趣味跨宠递送卷轴演示 */
  triggerDelivery() {
    const active = this.list.filter((m) => m.leftAt === null);
    if (!active.length) {
      const spawned = this.summonPartner();
      if (!spawned) return;
    }
    const all = [this.main, ...this.list.filter((m) => m.leftAt === null).map((m) => m.pet)];
    if (all.length >= 2) this.director.triggerDelivery(1, 0, all);
  }

  private spawnProvider(provider: AgentProvider, manual: boolean): Member | null {
    if (this.list.filter((m) => m.leftAt === null).length >= MAX_PEERS) return null;
    const cat = this.mainSkin().category ?? 'creature';
    const skin = findSkin(championSkinId(provider, cat));
    const dpr = this.look().dpr;
    const pet = new Pet(this.main.tuning, skin.grid, [...this.main.screens]);
    pet.setWorld(this.space.world);
    pet.setPixelRatio(dpr);
    pet.setGrid(skin.grid, { pixelArt: skin.pixelArt, actions: skin.actions, windowPlay: skin.windowPlay });
    pet.setPlatforms(this.space.platforms);
    pet.setInputZone(this.main.inputZone);

    const b = this.space.screen;
    const others = this.list.map((m) => m.pet.pos.x).concat(this.main.pos.x);
    let x = this.main.pos.x;
    let best = -1;
    for (let i = 0; i < 8; i++) {
      const c = clamp(this.main.pos.x + rand(-360, 360), b.left + 60, b.right - 60);
      const gap = Math.min(...others.map((o) => Math.abs(o - c)));
      if (gap > best) {
        best = gap;
        x = c;
      }
    }
    pet.launch({ x, y: b.top + 36, vx: rand(-220, 220), vy: 0, rot: rand(-0.6, 0.6), angVel: rand(-5, 5) });
    const member: Member = {
      key: `${provider}:${Date.now()}:${Math.floor(rand(0, 9999))}`,
      provider,
      manual,
      skin,
      pet,
      leftAt: null,
      agentIdle: manual,
      idleElapsed: 0,
    };
    this.list.push(member);
    return member;
  }

  dismiss(key: string) {
    const m = this.list.find((x) => x.key === key);
    if (!m || m.leftAt !== null) return;
    m.leftAt = this.t;
    m.pet.setAgentMood('idle');
    m.pet.launch({ x: m.pet.pos.x, y: m.pet.pos.y, vx: 0, vy: -820, rot: m.pet.rot, angVel: rand(-8, 8) });
  }

  /** 按宠物实例直接送回（支持桌面上中键 / Alt+左键点哪只搭档就送哪只回家） */
  dismissPet(target: Pet): boolean {
    const m = this.list.find((x) => x.leftAt === null && x.pet === target);
    if (!m) return false;
    this.dismiss(m.key);
    return true;
  }

  clear() {
    for (const m of this.list) this.dismiss(m.key);
  }

  remap(k: number, dx: number, dy: number) {
    for (const m of this.list) m.pet.remap(k, dx, dy);
  }

  carrierGone(id: number) {
    for (const m of this.list) m.pet.carrierGone(id);
  }

  updateCarrier(id: number, left: number, top: number, vx: number, vy: number) {
    for (const m of this.list) m.pet.updateCarrier(id, left, top, vx, vy);
  }

  resetCarrier() {
    for (const m of this.list) m.pet.resetCarrier();
  }

  step(dt: number, cursor: Vec2 | null) {
    const { particles } = this.look();
    if (this.list.length > 0) {
      this.t += dt;
      this.sync();
      const staySec = Math.max(0, this.main.tuning.arenaStaySec ?? 12);
      for (const m of this.list) {
        m.pet.step(dt, cursor);
        for (const ev of m.pet.consumeEvents()) if (particles) this.particles.handle(ev);
        // 自动召唤来的二号/多号搭档：AI 任务结束后等庆祝/击掌演完、留场 staySec 秒即自动蹦跳退场
        if (m.leftAt === null && !m.manual && m.agentIdle) {
          const celebrating = m.pet.taDa > 0 || BUSY_FINALE.has(m.pet.mode) || (!m.pet.grounded && m.pet.mode === 'air');
          if (!celebrating) {
            m.idleElapsed += dt;
            if (m.idleElapsed >= staySec) this.dismiss(m.key);
          }
        }
      }
      this.list = this.list.filter((m) => {
        if (m.leftAt === null || this.t - m.leftAt < LEAVE_AFTER) return true;
        if (particles) this.particles.handle({ type: 'poof', x: m.pet.pos.x, y: m.pet.pos.y });
        return false;
      });
    }

    const activePets = [this.main, ...this.list.filter((m) => m.leftAt === null).map((m) => m.pet)];
    this.director.stepAll(dt, activePets);
    for (const fx of this.director.consumeFx()) if (particles) this.particles.handle(fx);
    this.director.consumeEvents();
  }

  private sync() {
    const main = this.main;
    const s = this.synced;
    const dpr = this.look().dpr;
    if (s.tuning !== main.tuning || s.dpr !== dpr) {
      s.tuning = main.tuning;
      s.dpr = dpr;
      for (const m of this.list) {
        m.pet.setTuning(main.tuning);
        m.pet.setPixelRatio(dpr);
      }
    }
    if (s.world !== this.space.world) {
      s.world = this.space.world;
      for (const m of this.list) this.space.moveToWorld(m.pet);
    }
    if (s.platforms !== this.space.platforms) {
      s.platforms = this.space.platforms;
      for (const m of this.list) m.pet.setPlatforms(this.space.platforms);
    }
    if (s.zone !== main.inputZone) {
      s.zone = main.inputZone;
      for (const m of this.list) m.pet.setInputZone(main.inputZone);
    }
  }
}
