// 覆盖层里的 Claude Code 联动：收原生侧转来的 hooks 事件，让宠物跟着 Claude 的状态动起来。
//   思考 → 头顶冒省略号；干活 → 敲电脑；压缩上下文 → 扫地（见 Pet.setAgentMood）
//   一轮干完 → 后空翻撒彩纸；出错 → 被电；子代理 → 迷你 Clawd
//   要你批准 → 跑到那个终端窗口上跺脚，头顶气泡上可以直接点允许/拒绝

import { type AgentProvider, AgentTracker, type CcEvent, type CcPermission, type Reaction, agentText, folderName } from '../claude/agent';
import { T, pick } from '../assistant/i18n';
import type { ClaudeSettings } from '../assistant/model';
import type { Pet } from '../engine/pet';
import { type Bus, ccDecide } from '../platform/host';
import type { Bubbles } from './bubbles';
import type { Minis } from './minis';
import type { FactionSquad } from './squad';

/** 同一会话一轮干了多久才值得庆祝（用了工具也算） */
const CELEBRATE_MS = 8000;
/** 干了多久才在完成时冒气泡（你多半离开电脑了） */
const DONE_BUBBLE_MS = 30000;
const DONE_BUBBLE_SHOW = 8000;
/** 被电的冷却：连着失败好几次别一直电 */
const ZAP_COOLDOWN = 10000;

/** 权限气泡的小字：关掉气泡以后去哪里选 */
function permHint(provider?: AgentProvider): string {
  if (provider === 'codex') return pick({ zh: '关掉气泡 = 回 Codex 里自己选', ja: '吹き出しを閉じたら、Codex側で選べるで', en: 'Close the bubble to answer in Codex' });
  if (provider === 'agy') return pick({ zh: '关掉气泡 = 交给 Antigravity 自己的规则', ja: '吹き出しを閉じたら、Antigravityのルールに任せるで', en: 'Close the bubble to leave it to Antigravity' });
  if (provider === 'dsh') return pick({ zh: '关掉气泡 = 回 DeepSeek Harness 里自己选', ja: '吹き出しを閉じたら、DeepSeek Harness側で選べるで', en: 'Close the bubble to answer in DeepSeek Harness' });
  return T.ccPermHint;
}

/** 发给小助手窗口的联动状态 */
export interface ClaudeLive {
  sessions: ReturnType<AgentTracker['list']>;
  pending: number;
}

export class ClaudeLink {
  private tracker = new AgentTracker();
  private perms = new Map<number, CcPermission>();
  private lastZap = -Infinity;
  /** 一窗一宠：当前还活着的 Claude 会话（按首次出现顺序） */
  private liveSessions = new Map<string, { provider?: AgentProvider; cwd: string }>();
  /** 主宠绑定哪个会话（其余会话各占一只 squad 会话宠物） */
  private boundSession: string | null = null;

  constructor(
    private bus: Bus,
    private pet: Pet,
    private bubbles: Bubbles,
    private minis: Minis,
    private settings: () => ClaudeSettings,
    private squad?: FactionSquad,
  ) {}

  start() {
    this.bus.on('cc-event', (e: CcEvent) => this.onEvent(e));
    this.bus.on('cc-permission', (p: CcPermission) => this.onPermission(p));
    this.bus.on('cc-permission-gone', (m: { id: number }) => this.dropPermission(m.id));
    this.bus.on('cc-hello', () => this.publish());
    // 原生侧看门狗发现 Claude 进程没了（SessionEnd 丢失）：把对应宠物也收走
    this.bus.on('cc-session-gone', (m: { session_id?: string }) => {
      const id = m?.session_id;
      if (!id) return;
      this.liveSessions.delete(id);
      this.tracker.handle({ event: 'SessionEnd', session_id: id, cwd: '', t: Date.now() });
      this.updateMood();
      this.publish();
    });
    this.bus.on('cc-disconnect', (provider: AgentProvider) => {
      for (const [id, p] of this.perms) {
        if ((p.provider ?? 'claude') === provider) {
          void ccDecide(id, 'pass');
          this.dropPermission(id);
        }
      }
      for (const [id, s] of [...this.liveSessions]) {
        if ((s.provider ?? 'claude') === provider) this.liveSessions.delete(id);
      }
      for (const s of this.tracker.list()) {
        if ((s.provider ?? 'claude') === provider) {
          this.onEvent({ event: 'SessionEnd', session_id: s.id, provider, cwd: s.cwd, t: Date.now() });
        }
      }
    });
    window.setInterval(() => this.updateMood(), 2000);
  }

  private onEvent(e: CcEvent) {
    // 一窗一宠：任何 Claude 事件都说明这个会话还在（包括宠物中途启动、别的窗口先有事件）
    if ((e.provider ?? 'claude') === 'claude' && e.session_id) {
      const live = this.liveSessions.get(e.session_id);
      if (e.event === 'SessionEnd') {
        this.liveSessions.delete(e.session_id);
      } else if (live) {
        if (e.cwd) live.cwd = e.cwd;
      } else {
        this.liveSessions.set(e.session_id, { provider: e.provider, cwd: e.cwd });
      }
    }
    for (const r of this.tracker.handle(e)) this.react(r);
    this.syncSessions();
    this.updateMood();
    this.publish();
  }

  private updateMood() {
    const now = Date.now();
    this.tracker.mood(now); // 触发过期会话清理
    if (this.squad) {
      // Claude 走一窗一宠；其它阵营仍交给驻场竞技场
      const states = this.tracker.byProvider(now);
      states.delete('claude');
      this.squad.syncProviders(states);
      this.syncSessions(now);
    } else {
      this.pet.setAgentMood(this.tracker.mood(now));
      this.pet.setBloat?.(this.pet.tuning?.contextBloat ? this.tracker.maxBloat(now) : 0);
    }
  }

  /** 主宠或对应会话的额外宠物 */
  private actionPet(session?: string): Pet {
    if (session && session !== this.boundSession) {
      const pet = this.squad?.sessionPet(session);
      if (pet) return pet;
    }
    return this.pet;
  }

  /** 一窗一宠：让每只活着的 Claude 会话都有一只宠物；主宠绑定第一个会话 */
  private syncSessions(now = Date.now()) {
    if (!this.squad) return;
    const stats = new Map(this.tracker.activeSessions(now).map((s) => [s.id, s]));
    const useBloat = !!this.pet.tuning?.contextBloat;

    if (this.boundSession && !this.liveSessions.has(this.boundSession)) this.boundSession = null;
    if (!this.boundSession) {
      const first = this.liveSessions.keys().next();
      if (!first.done) {
        this.boundSession = first.value;
        // 它如果之前作为额外宠物在场，收回去，由主宠接管
        this.squad.dismissSession(first.value);
      }
    }

    for (const id of this.liveSessions.keys()) {
      const pet = id === this.boundSession ? this.pet : this.squad.spawnSession(id);
      if (!pet) continue;
      const st = stats.get(id);
      pet.setAgentMood(st?.mood ?? 'idle');
      pet.setBloat?.(useBloat ? (st?.bloat ?? 0) : 0);
    }

    for (const id of this.squad.sessionIds()) {
      if (!this.liveSessions.has(id)) this.squad.dismissSession(id);
    }

    if (!this.boundSession) {
      this.pet.setAgentMood('idle');
      this.pet.setBloat?.(0);
    }
  }

  private publish() {
    const live: ClaudeLive = { sessions: this.tracker.list(), pending: this.perms.size };
    this.bus.emit('cc-live', live);
  }

  private react(r: Reaction) {
    const s = this.settings();
    switch (r.kind) {
      case 'done': {
        const actor = this.actionPet(r.session);
        if (s.celebrate && (r.tools > 0 || r.turnMs >= CELEBRATE_MS)) actor.cue('celebrate');
        if (s.doneBubble && r.turnMs >= DONE_BUBBLE_MS) {
          this.bubbles.post({
            key: `done:${r.session}`,
            kind: 'claude',
            title: agentText(T.ccDone(folderName(r.cwd)), r.provider),
            body: r.last,
            buttons: [],
            hideAfter: DONE_BUBBLE_SHOW,
            pet: actor,
          });
        }
        break;
      }
      case 'error': {
        const now = Date.now();
        if (s.zap && now - this.lastZap >= ZAP_COOLDOWN) {
          this.lastZap = now;
          this.actionPet(r.session).cue('zap');
        }
        break;
      }
      case 'subagent-start':
        if (s.minis) this.minis.spawn(r.id);
        break;
      case 'subagent-stop':
        this.minis.dismiss(r.id);
        break;
      case 'attention': {
        // 已经有这个会话的权限气泡了（装了权限 hook）：通知是重复的
        if ([...this.perms.values()].some((p) => p.session_id === r.session)) break;
        const actor = this.actionPet(r.session);
        this.bubbles.post({
          key: `attn:${r.session}`,
          kind: 'claude',
          title: agentText(T.ccWaiting, r.provider),
          body: [folderName(r.cwd), r.message].filter(Boolean).join('\n'),
          buttons: [{ label: T.gotIt, primary: true, run: () => {} }],
          priority: 1,
          pet: actor,
          onShow: () => actor.cue('knock', { target: r.window ?? null }),
        });
        break;
      }
      case 'progress':
        // 会话往前走了：挂着的权限请求、"在等你"的提示都过时了
        for (const [id, p] of this.perms) {
          if (p.session_id !== r.session) continue;
          if (r.tool_name !== undefined && (p.tool_name !== r.tool_name || p.tool !== r.tool)) continue;
          this.dropPermission(id);
        }
        this.bubbles.retract(`attn:${r.session}`);
        break;
    }
  }

  private onPermission(p: CcPermission) {
    this.perms.set(p.id, p);
    const decide = (b: 'allow' | 'deny' | 'pass') => {
      this.perms.delete(p.id);
      void ccDecide(p.id, b);
      this.publish();
    };
    const actor = this.actionPet(p.session_id);
    this.bubbles.post({
      key: `perm:${p.id}`,
      kind: 'claude',
      title: agentText(T.ccPermTitle(p.tool_name === 'apply_patch' ? 'Edit' : p.tool_name ?? ''), p.provider),
      body: `${folderName(p.cwd)} · ${permHint(p.provider)}`,
      code: p.tool,
      buttons: [
        { label: T.ccAllow, primary: true, run: () => decide('allow') },
        { label: T.ccDeny, run: () => decide('deny') },
      ],
      priority: 2,
      pet: actor,
      onShow: () => actor.cue('knock', { target: p.window ?? null }),
      onClose: () => decide('pass'),
      valid: () => this.perms.has(p.id),
    });
    this.bubbles.retract(`attn:${p.session_id}`);
    this.publish();
  }

  /** 权限请求已经在别处处理了（终端里选了、hook 超时了） */
  private dropPermission(id: number) {
    this.perms.delete(id);
    this.bubbles.retract(`perm:${id}`);
    this.publish();
  }
}
