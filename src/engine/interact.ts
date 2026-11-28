// 多宠同屏物理互动引擎（支持双宠及 N 宠混战）：纯物理与状态仲裁，无 DOM 依赖，可直接用于桌面覆盖层或演示页。
// 支持 7 种互动：
//   1. 保龄球互砸（air/roll 高速撞击另一只 → 动量传递、顿帧火花、双双翻滚/眩晕）
//   2. 狭路相逢 / 铁山靠挤下窗台（同一平台迎面相遇 → 蓄力铁山靠/屁股把对方顶下窗口）
//   3. 捧茶吃瓜 & 指指点点围观（一方敲代码/看长卷，另一方凑过来端茶看戏或指点代码）
//   4. 双人跃起击掌 & 联动庆祝（一方收工庆祝，近处搭档面对面跃起击掌爆星星，远处跟着起跳）
//   5. 报错连带漏电 / 吃瓜（一方被电炸毛，近处连带漏电冒电弧，远处惊叹围观）
//   6. 摸头争宠（一方被摸头，另一方冲过来鼓起包子脸吃醋跺脚求摸）
//   7. 跨宠递送上下文（抱着发光卷轴小跑送到同伴面前交接）

import { clamp, rand } from './math';
import { type Pet, type PetEvent } from './pet';

export type InteractionKind =
  | 'bowling'
  | 'shove'
  | 'bump'
  | 'spectate'
  | 'high-five'
  | 'dual-celebrate'
  | 'chain-zap'
  | 'gawk-zap'
  | 'jealous'
  | 'delivery';

export interface InteractionEvent {
  kind: InteractionKind;
  /** 主动方下标 */
  actor: number;
  /** 被动方下标 */
  target: number;
  x: number;
  y: number;
}

interface Goal {
  kind: 'spectate' | 'jealous' | 'delivery';
  peerIdx: number;
  targetX: number;
  until: number;
}

interface Scheduled {
  at: number;
  run: () => void;
}

const WORK_MODES = new Set(['laptop', 'stocks', 'write', 'scroll', 'alchemy', 'ponder']);
const FREE_MODES = new Set(['idle', 'walk']);

export class DuoDirector {
  private t = 0;
  private cooldowns = new Map<string, number>();
  private goals = new Map<number, Goal>();
  private prevMode = new Map<Pet, string>();
  private prevTaDa = new Map<Pet, number>();
  private scheduled: Scheduled[] = [];
  private events: InteractionEvent[] = [];
  /** 互动产生的额外粒子事件（交由 ParticleSystem 消费） */
  private fx: PetEvent[] = [];

  constructor(private rng: () => number = Math.random) {}

  reset() {
    this.t = 0;
    this.cooldowns.clear();
    this.goals.clear();
    this.prevMode.clear();
    this.prevTaDa.clear();
    this.scheduled.length = 0;
    this.events.length = 0;
    this.fx.length = 0;
  }

  consumeEvents(): InteractionEvent[] {
    return this.events.splice(0);
  }

  consumeFx(): PetEvent[] {
    return this.fx.splice(0);
  }

  private ready(key: string, cd: number): boolean {
    const until = this.cooldowns.get(key) ?? -Infinity;
    if (this.t < until) return false;
    this.cooldowns.set(key, this.t + cd);
    return true;
  }

  /** 双宠兼容入口 */
  step(dt: number, a: Pet, b: Pet) {
    this.stepAll(dt, [a, b]);
  }

  /** 多宠通用入口：在所有宠物完成 pet.step(dt) 之后调用 */
  stepAll(dt: number, pets: readonly Pet[]) {
    if (pets.length < 2) {
      if (pets[0]) {
        this.prevMode.set(pets[0], pets[0].mode);
        this.prevTaDa.set(pets[0], pets[0].taDa);
      }
      return;
    }
    this.t += dt;

    // 执行延迟事件（连带漏电、击掌火花、双人庆祝）
    for (let i = this.scheduled.length - 1; i >= 0; i--) {
      if (this.t >= this.scheduled[i].at) {
        const task = this.scheduled.splice(i, 1)[0];
        task.run();
      }
    }

    // 1 & 2. 两两检查高速互砸与同台狭路相逢
    for (let i = 0; i < pets.length; i++) {
      for (let j = i + 1; j < pets.length; j++) {
        if (!this.checkBowling(i, j, pets[i], pets[j])) {
          this.checkEncounter(i, j, pets[i], pets[j]);
        }
      }
    }

    // 3. 检测瞬时状态切换（报错漏电、完成击掌/庆祝、摸头争宠、结对吃瓜）
    for (let i = 0; i < pets.length; i++) {
      const p = pets[i];
      const wasMode = this.prevMode.get(p) ?? '';
      const wasTaDa = this.prevTaDa.get(p) ?? 0;
      const enteredZap = p.mode === 'zap' && wasMode !== 'zap';
      const enteredCelebrate =
        p.events.some((e) => e.type === 'confetti') || (p.taDa > 0.45 && wasTaDa <= 0.45);

      for (let j = 0; j < pets.length; j++) {
        if (i === j) continue;
        const o = pets[j];
        if (enteredZap) this.onZap(i, j, p, o);
        if (enteredCelebrate) this.onCelebrate(i, j, p, o);
        if (p.mode === 'petted' && o.side === 'floor' && FREE_MODES.has(o.mode) && !this.goals.has(j)) {
          this.maybeJealous(j, i, o, p);
        }
        if (WORK_MODES.has(p.mode) && o.side === 'floor' && FREE_MODES.has(o.mode) && !this.goals.has(j)) {
          this.maybeSpectate(j, i, o, p);
        }
      }
    }

    // 4. 驱动正在凑过去围观 / 争宠 / 送包裹的宠物
    for (const [idx] of [...this.goals]) {
      if (idx < pets.length) this.stepGoal(idx, pets, dt);
      else this.goals.delete(idx);
    }

    for (const p of pets) {
      this.prevMode.set(p, p.mode);
      this.prevTaDa.set(p, p.taDa);
    }
  }

  /** 手动触发一次围观（供演示页或调试立即展示） */
  triggerSpectate(workerIdx: 0 | 1, a: Pet, b: Pet) {
    const watcherIdx: 0 | 1 = workerIdx === 0 ? 1 : 0;
    const pets = [a, b];
    this.cooldowns.delete(`spectate:${watcherIdx}`);
    this.startGoal(watcherIdx, workerIdx, pets[watcherIdx], pets[workerIdx], 'spectate');
  }

  /** 手动触发一次摸头争宠 */
  triggerJealous(pettedIdx: 0 | 1, a: Pet, b: Pet) {
    const jealousIdx: 0 | 1 = pettedIdx === 0 ? 1 : 0;
    const pets = [a, b];
    this.cooldowns.delete(`jealous:${jealousIdx}`);
    this.startGoal(jealousIdx, pettedIdx, pets[jealousIdx], pets[pettedIdx], 'jealous');
  }

  /** 触发一次跨宠递送上下文（抱着卷轴包裹跑去交给对方） */
  triggerDelivery(courierIdx: number, targetIdx: number, pets: readonly Pet[]) {
    const courier = pets[courierIdx];
    const target = pets[targetIdx];
    if (!courier || !target || courier === target) return;
    this.cooldowns.delete(`delivery:${courierIdx}`);
    this.startGoal(courierIdx, targetIdx, courier, target, 'delivery');
  }

  // ---------- 1. 保龄球互砸 ----------

  private checkBowling(ia: number, ib: number, a: Pet, b: Pet): boolean {
    const dx = b.pos.x - a.pos.x;
    const dy = b.pos.y - a.pos.y;
    const reachX = (a.halfW + b.halfW) * 0.82;
    const reachY = (a.halfH + b.halfH) * 0.82;
    if (Math.abs(dx) > reachX || Math.abs(dy) > reachY) return false;

    const sa = a.mode === 'air' || a.mode === 'roll' ? Math.hypot(a.vel.x, a.vel.y) : 0;
    const sb = b.mode === 'air' || b.mode === 'roll' ? Math.hypot(b.vel.x, b.vel.y) : 0;
    if (Math.max(sa, sb) < 320) return false;
    if (a.mode === 'held' || b.mode === 'held') return false;
    const pairKey = `bowling:${ia}:${ib}`;
    if (!this.ready(pairKey, 0.45)) return false;

    const strikerIdx = sa >= sb ? ia : ib;
    const targetIdx = sa >= sb ? ib : ia;
    const striker = sa >= sb ? a : b;
    const target = sa >= sb ? b : a;

    const dirX = target.pos.x >= striker.pos.x ? 1 : -1;
    const speed = Math.hypot(striker.vel.x, striker.vel.y);
    const launchVx = striker.vel.x * 0.72 + dirX * Math.max(260, speed * 0.35);
    const launchVy = Math.min(-360, striker.vel.y * 0.35 - 320);

    this.goals.delete(ia);
    this.goals.delete(ib);

    target.support = null;
    target.dizzy = Math.max(target.dizzy, 2.2);
    target.emote = { kind: '!', t: 0 };
    target.squash = 0.34;
    target.squashVel = 0;
    target.launch({
      x: target.pos.x + dirX * 6,
      y: target.pos.y - 6,
      vx: launchVx,
      vy: launchVy,
      rot: target.rot,
      angVel: dirX * clamp(speed / 120, 6, 16),
    });

    striker.vel.x = -striker.vel.x * 0.32 - dirX * 140;
    striker.vel.y = Math.min(striker.vel.y * 0.3, -240);
    striker.angVel = -dirX * 7;
    striker.squash = 0.28;
    striker.squashVel = 0;
    striker.hitstop = Math.max(striker.hitstop, 0.045);
    target.hitstop = Math.max(target.hitstop, 0.045);

    const mx = (a.pos.x + b.pos.x) / 2;
    const my = (a.pos.y + b.pos.y) / 2;
    this.fx.push({ type: 'impact', tier: 'hero', x: mx, y: my, nx: 0, ny: -1, speed });
    for (let k = 0; k < 4; k++) {
      this.fx.push({ type: 'spark', x: mx + rand(-16, 16, this.rng), y: my + rand(-16, 16, this.rng) });
    }
    this.events.push({ kind: 'bowling', actor: strikerIdx, target: targetIdx, x: mx, y: my });
    return true;
  }

  // ---------- 2. 狭路相逢 & 铁山靠挤下窗台 ----------

  private checkEncounter(ia: number, ib: number, a: Pet, b: Pet) {
    if (a.side !== 'floor' || b.side !== 'floor') return;
    if (!FREE_MODES.has(a.mode) || !FREE_MODES.has(b.mode)) return;
    if (this.goals.has(ia) || this.goals.has(ib)) return;

    const sameSupport =
      (a.support === null && b.support === null) ||
      (a.support !== null && b.support !== null && a.support.id === b.support.id);
    if (!sameSupport) return;

    const dx = b.pos.x - a.pos.x;
    const minDist = (a.halfW + b.halfW) * 0.86;
    if (Math.abs(dx) >= minDist) return;

    const aToward = a.mode === 'walk' && (dx >= 0 ? a.dir > 0 : a.dir < 0);
    const bToward = b.mode === 'walk' && (dx >= 0 ? b.dir < 0 : b.dir > 0);
    if (!aToward && !bToward) return;
    if (!this.ready(`encounter:${ia}:${ib}`, 2.2)) return;

    const mx = (a.pos.x + b.pos.x) / 2;
    const my = Math.min(a.pos.y, b.pos.y);

    // 在窗口顶边上相遇：触发专属 `shove` 铁山靠/屁股猛顶把对方挤下窗台！
    if (a.support && b.support) {
      const plat = a.support;
      const distEdgeA = Math.min(a.pos.x - plat.x0, plat.x1 - a.pos.x);
      const distEdgeB = Math.min(b.pos.x - plat.x0, plat.x1 - b.pos.x);
      const victimIdx = distEdgeA < distEdgeB ? ia : ib;
      const bullyIdx = victimIdx === ia ? ib : ia;
      const bully = bullyIdx === ia ? a : b;
      const victim = victimIdx === ia ? a : b;
      const pushDir: 1 | -1 = victim.pos.x >= bully.pos.x ? 1 : -1;

      if (!bully.social('shove', 0.68, pushDir)) {
        bully.mode = 'idle';
        bully.modeTime = 0;
        bully.modeDuration = 1.2;
        bully.dir = pushDir;
      }
      bully.taDa = 1.1;
      bully.squash = 0.22;
      bully.squashVel = 0;

      const edgeX =
        pushDir > 0
          ? Math.max(victim.pos.x + 12, plat.x1 + victim.halfW * 0.45)
          : Math.min(victim.pos.x - 12, plat.x0 - victim.halfW * 0.45);
      victim.support = null;
      victim.windowDropUntil = victim.t + 0.65;
      victim.emote = { kind: '!', t: 0 };
      victim.dizzy = Math.max(victim.dizzy, 1.4);
      victim.launch({
        x: edgeX,
        y: victim.pos.y - 6,
        vx: pushDir * 320,
        vy: -250,
        rot: 0,
        angVel: pushDir * 6.5,
      });

      this.fx.push({ type: 'impact', tier: 'bounce', x: mx, y: my, nx: pushDir, ny: -1, speed: 520 });
      this.events.push({ kind: 'shove', actor: bullyIdx, target: victimIdx, x: mx, y: my });
      return;
    }

    // 地面上狭路相逢：互相撞弹 + 冒感叹号 + 转身
    const left = dx >= 0 ? a : b;
    const right = dx >= 0 ? b : a;
    const push = Math.max(6, (minDist - Math.abs(dx)) / 2 + 8);
    left.pos.x = Math.max(left.screen.left + left.halfW, left.pos.x - push);
    right.pos.x = Math.min(right.screen.right - right.halfW, right.pos.x + push);
    left.dir = -1;
    right.dir = 1;
    for (const p of [left, right]) {
      p.squash = 0.26;
      p.squashVel = 0;
      p.emote = { kind: '!', t: 0 };
      p.mode = 'walk';
      p.modeTime = 0;
      p.modeDuration = rand(1.2, 2.2, this.rng);
    }
    this.fx.push({ type: 'impact', tier: 'soft', x: mx, y: my, nx: 0, ny: -1, speed: 300 });
    this.events.push({ kind: 'bump', actor: ia, target: ib, x: mx, y: my });
  }

  // ---------- 3. 报错连带漏电 / 围观 ----------

  private onZap(zappedIdx: number, otherIdx: number, zapped: Pet, other: Pet) {
    if (other.mode === 'zap' || other.mode === 'held') return;
    const dist = Math.hypot(other.pos.x - zapped.pos.x, other.pos.y - zapped.pos.y);
    const chainRange = (zapped.halfW + other.halfW) * 3.1;
    const mx = (zapped.pos.x + other.pos.x) / 2;
    const my = (zapped.pos.y + other.pos.y) / 2;

    if (dist <= chainRange && this.ready(`chain-zap:${otherIdx}`, 3.0)) {
      for (let step = 1; step <= 5; step++) {
        const u = step / 6;
        this.fx.push({
          type: 'spark',
          x: zapped.pos.x + (other.pos.x - zapped.pos.x) * u,
          y: zapped.pos.y + (other.pos.y - zapped.pos.y) * u + rand(-12, 12, this.rng),
        });
      }
      this.scheduled.push({
        at: this.t + 0.14,
        run: () => {
          if (other.mode === 'held' || other.mode === 'zap') return;
          other.emote = { kind: '!', t: 0 };
          other.cue('zap');
          this.events.push({ kind: 'chain-zap', actor: zappedIdx, target: otherIdx, x: mx, y: my });
        },
      });
    } else if (other.grounded && FREE_MODES.has(other.mode) && this.ready(`gawk-zap:${otherIdx}`, 3.0)) {
      other.dir = zapped.pos.x >= other.pos.x ? 1 : -1;
      other.mode = 'idle';
      other.modeTime = 0;
      other.modeDuration = 1.6;
      other.emote = { kind: '!', t: 0 };
      this.events.push({ kind: 'gawk-zap', actor: otherIdx, target: zappedIdx, x: other.pos.x, y: other.pos.y });
    }
  }

  // ---------- 4. 双人跃起击掌 & 联动庆祝 ----------

  private onCelebrate(leaderIdx: number, peerIdx: number, leader: Pet, peer: Pet) {
    if (peer.mode === 'held' || peer.mode === 'air' || peer.mode === 'highFive' || peer.taDa > 0) return;
    const dist = Math.hypot(peer.pos.x - leader.pos.x, peer.pos.y - leader.pos.y);
    if (dist > 440) return;
    if (!this.ready(`celebrate:${peerIdx}`, 3.0)) return;

    // 近距离同层：面对面跃起击掌（High-Five）！
    const sameLevel = Math.abs(peer.pos.y - leader.pos.y) < Math.max(peer.halfH, leader.halfH) * 1.3;
    if (dist <= 220 && sameLevel && peer.grounded && leader.grounded) {
      const dirToPeer: 1 | -1 = peer.pos.x >= leader.pos.x ? 1 : -1;
      leader.social('highFive', 0.95, dirToPeer);
      peer.social('highFive', 0.95, (-dirToPeer) as 1 | -1);
      const mx = (leader.pos.x + peer.pos.x) / 2;
      const my = Math.min(leader.pos.y - leader.halfH * 0.7, peer.pos.y - peer.halfH * 0.7);
      this.scheduled.push({
        at: this.t + 0.36,
        run: () => {
          this.fx.push({ type: 'ding', x: mx, y: my, nx: 0, ny: -1 });
          this.fx.push({ type: 'heart', x: mx, y: my, nx: 0, ny: -1 });
          for (let k = 0; k < 3; k++) this.fx.push({ type: 'spark', x: mx + rand(-10, 10, this.rng), y: my + rand(-10, 10, this.rng) });
          this.events.push({ kind: 'high-five', actor: leaderIdx, target: peerIdx, x: mx, y: my });
        },
      });
      return;
    }

    this.scheduled.push({
      at: this.t + 0.18,
      run: () => {
        if (!peer.grounded) return;
        peer.dir = leader.pos.x >= peer.pos.x ? 1 : -1;
        peer.cue('celebrate');
        this.events.push({
          kind: 'dual-celebrate',
          actor: leaderIdx,
          target: peerIdx,
          x: (leader.pos.x + peer.pos.x) / 2,
          y: peer.pos.y,
        });
      },
    });
  }

  // ---------- 5. 结对吃瓜、摸头吃醋、跨宠递送上下文 ----------

  private maybeSpectate(watcherIdx: number, workerIdx: number, watcher: Pet, worker: Pet) {
    if (worker.side !== 'floor' || (worker.support?.id ?? null) !== (watcher.support?.id ?? null)) return;
    const dist = Math.abs(worker.pos.x - watcher.pos.x);
    if (dist < (worker.halfW + watcher.halfW) * 1.3 || dist > 640) return;
    if (!this.ready(`spectate:${watcherIdx}`, 8.0)) return;
    this.startGoal(watcherIdx, workerIdx, watcher, worker, 'spectate');
  }

  private maybeJealous(jealousIdx: number, pettedIdx: number, jealous: Pet, petted: Pet) {
    if (petted.side !== 'floor' || (petted.support?.id ?? null) !== (jealous.support?.id ?? null)) return;
    const dist = Math.abs(petted.pos.x - jealous.pos.x);
    if (dist < (petted.halfW + jealous.halfW) * 0.9 || dist > 680) return;
    if (!this.ready(`jealous:${jealousIdx}`, 5.0)) return;
    jealous.emote = { kind: '!', t: 0 };
    this.startGoal(jealousIdx, pettedIdx, jealous, petted, 'jealous');
  }

  private startGoal(
    moverIdx: number,
    peerIdx: number,
    mover: Pet,
    target: Pet,
    kind: 'spectate' | 'jealous' | 'delivery',
  ) {
    const gap = kind === 'jealous' ? 16 : kind === 'delivery' ? 14 : 32;
    const side = mover.pos.x <= target.pos.x ? -1 : 1;
    const desired = target.pos.x + side * (target.halfW + mover.halfW + gap);
    const lo = (mover.support ? mover.support.x0 : mover.screen.left) + mover.halfW;
    const hi = (mover.support ? mover.support.x1 : mover.screen.right) - mover.halfW;
    const targetX = clamp(desired, lo, hi);
    const dir: 1 | -1 = targetX >= mover.pos.x ? 1 : -1;
    this.goals.set(moverIdx, { kind, peerIdx, targetX, until: this.t + 6.5 });
    if (kind === 'delivery') {
      mover.social('carry', 6.5, dir);
    } else {
      mover.mode = 'walk';
      mover.modeTime = 0;
      mover.modeDuration = 6.5;
      mover.dir = dir;
    }
  }

  private stepGoal(idx: number, pets: readonly Pet[], dt: number) {
    const g = this.goals.get(idx);
    if (!g) return;
    const mover = pets[idx];
    const other = pets[g.peerIdx];
    const allowedModes = g.kind === 'delivery' ? new Set(['carry', 'walk', 'idle']) : FREE_MODES;
    if (!mover || !other || this.t > g.until || mover.side !== 'floor' || !allowedModes.has(mover.mode)) {
      this.goals.delete(idx);
      return;
    }

    // 实时追踪对方的新位置
    const gap = g.kind === 'jealous' ? 16 : g.kind === 'delivery' ? 14 : 32;
    const side = mover.pos.x <= other.pos.x ? -1 : 1;
    const lo = (mover.support ? mover.support.x0 : mover.screen.left) + mover.halfW;
    const hi = (mover.support ? mover.support.x1 : mover.screen.right) - mover.halfW;
    const targetX = clamp(other.pos.x + side * (other.halfW + mover.halfW + gap), lo, hi);

    const dx = targetX - mover.pos.x;
    const speed = mover.tuning.walkSpeed * (g.kind === 'jealous' ? 1.55 : g.kind === 'delivery' ? 1.4 : 1.15);
    mover.dir = dx >= 0 ? 1 : -1;
    if (Math.abs(dx) > 10) {
      const baseSpeed = mover.mode === 'carry' ? mover.tuning.walkSpeed * 1.32 : mover.tuning.walkSpeed;
      const extra = (speed - baseSpeed) * dt;
      if (extra > 0) mover.pos.x += Math.sign(dx) * Math.min(Math.abs(dx) - 8, extra);
      if (g.kind === 'delivery') {
        if (mover.mode !== 'carry') mover.social('carry', 6, mover.dir);
      } else {
        mover.mode = 'walk';
      }
      return;
    }

    // 到达目标位置！触发吃瓜指点、吃醋跺脚或交接包裹
    this.goals.delete(idx);
    const faceDir: 1 | -1 = other.pos.x >= mover.pos.x ? 1 : -1;
    mover.dir = faceDir;

    if (g.kind === 'spectate') {
      if (!mover.social('gossip', 4.0, faceDir)) {
        mover.mode = 'idle';
        mover.modeTime = 0;
        mover.modeDuration = 4.0;
      }
      this.events.push({ kind: 'spectate', actor: idx, target: g.peerIdx, x: mover.pos.x, y: mover.pos.y });
    } else if (g.kind === 'jealous') {
      mover.cue('knock');
      mover.dir = faceDir;
      this.events.push({ kind: 'jealous', actor: idx, target: g.peerIdx, x: mover.pos.x, y: mover.pos.y });
    } else {
      mover.mode = 'idle';
      mover.modeTime = 0;
      mover.modeDuration = 1.4;
      mover.taDa = 0.85;
      if (FREE_MODES.has(other.mode)) {
        other.dir = (-faceDir) as 1 | -1;
        other.taDa = 0.7;
        other.squash = -0.14;
      }
      const mx = (mover.pos.x + other.pos.x) / 2;
      const my = Math.min(mover.pos.y, other.pos.y) - mover.halfH * 0.5;
      this.fx.push({ type: 'ding', x: mx, y: my, nx: 0, ny: -1 });
      this.fx.push({ type: 'poof', x: mx, y: my });
      this.events.push({ kind: 'delivery', actor: idx, target: g.peerIdx, x: mx, y: my });
    }
  }
}
