// 平台抽象：在 Tauri 里走原生接口；在普通浏览器里退化成可预览的版本，
// 方便不开 Tauri 也能调物理手感（`npm run dev` 后打开 / 和 /debug.html）。

import type { Vec2 } from '../engine/math';
import type { Bounds, Platform } from '../engine/pet';
import type { Display } from '../engine/world';
import { type Lang, type LangSetting, M, applyLang, isLang, systemLang } from '../i18n';

export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

type Handler = (payload: any) => void;

/** 跨窗口消息总线（覆盖层 ↔ 调教面板） */
export interface Bus {
  emit(event: string, payload?: unknown): void;
  on(event: string, handler: Handler): void;
}

export async function createBus(): Promise<Bus> {
  if (isTauri) {
    const { emit, listen } = await import('@tauri-apps/api/event');
    return {
      emit: (event, payload) => void emit(event, payload),
      on: (event, handler) => void listen(event, (e) => handler(e.payload)),
    };
  }
  const ch = new BroadcastChannel('clawd-pet');
  const handlers = new Map<string, Handler[]>();
  ch.onmessage = (m: MessageEvent<{ event: string; payload: unknown }>) => {
    for (const h of handlers.get(m.data.event) ?? []) h(m.data.payload);
  };
  return {
    emit: (event, payload) => ch.postMessage({ event, payload }),
    on: (event, handler) => handlers.set(event, [...(handlers.get(event) ?? []), handler]),
  };
}

// ---------- 语言 ----------

const LS_LANG = 'clawd-pet:lang';

interface LangState {
  setting: LangSetting;
  lang: Lang;
}

const previewLang = (setting: unknown): LangState =>
  isLang(setting) ? { setting, lang: setting } : { setting: 'auto', lang: systemLang() };

async function loadLang(): Promise<LangState> {
  if (isTauri) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<LangState>('get_language').catch(() => previewLang('auto'));
  }
  try {
    return previewLang(localStorage.getItem(LS_LANG));
  } catch {
    return previewLang('auto');
  }
}

/** 每个页面启动时先调一次：换成用户选的语言，之后在哪个窗口（或托盘）改了都会跟着变 */
export async function syncLang(bus: Bus): Promise<void> {
  let changed = false;
  bus.on('language', (s: LangState) => {
    changed = true;
    applyLang(s.lang, s.setting);
  });
  const s = await loadLang();
  // 读的时候正好有人改了：以改的为准
  if (!changed) applyLang(s.lang, s.setting);
}

/** 存下选择并通知所有窗口（包括自己） */
export async function saveLang(setting: LangSetting): Promise<void> {
  if (isTauri) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('set_language', { language: setting });
    return;
  }
  localStorage.setItem(LS_LANG, setting);
  const ch = new BroadcastChannel('clawd-pet');
  ch.postMessage({ event: 'language', payload: previewLang(setting) });
  ch.close();
}

// ---------- 参数 ----------

const LS_KEY = 'clawd-pet:tuning';

export async function loadTuning(): Promise<Record<string, unknown> | null> {
  if (isTauri) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<Record<string, unknown> | null>('load_tuning').catch(() => null);
  }
  try {
    const s = localStorage.getItem(LS_KEY);
    return s ? JSON.parse(s) : null;
  } catch {
    return null;
  }
}

/** 返回保存位置的描述 */
export async function saveTuning(tuning: object): Promise<string> {
  if (isTauri) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<string>('save_tuning', { tuning });
  }
  localStorage.setItem(LS_KEY, JSON.stringify(tuning));
  return M.preview.storage;
}

export async function openDebugPanel() {
  if (isTauri) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('open_debug');
  } else {
    window.open('/debug.html', 'clawd-debug', 'width=460,height=860');
  }
}

// ---------- 小助手 ----------

const LS_ASSISTANT = 'clawd-pet:assistant';

export async function loadAssistant(): Promise<unknown> {
  if (isTauri) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<unknown>('load_assistant').catch(() => null);
  }
  try {
    const s = localStorage.getItem(LS_ASSISTANT);
    return s ? JSON.parse(s) : null;
  } catch {
    return null;
  }
}

/** 保存并广播 'assistant-data'（覆盖层和小助手窗口都会收到，包括自己） */
export async function saveAssistant(data: object): Promise<void> {
  if (isTauri) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('save_assistant', { data });
    return;
  }
  localStorage.setItem(LS_ASSISTANT, JSON.stringify(data));
  // BroadcastChannel 不会发给发送者自己这个对象，但同一页面里 createBus 建的那个能收到
  new BroadcastChannel('clawd-pet').postMessage({ event: 'assistant-data', payload: data });
}

export async function openAssistantPanel() {
  if (isTauri) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('open_assistant');
  } else {
    window.open('/assistant.html', 'clawd-assistant', 'width=480,height=680');
  }
}

/** 浏览器预览：用页面里的鼠标键盘事件近似"多久没操作了" */
let lastInput = typeof performance !== 'undefined' ? performance.now() : 0;
if (!isTauri && typeof window !== 'undefined') {
  for (const ev of ['pointermove', 'pointerdown', 'keydown', 'wheel']) {
    window.addEventListener(ev, () => (lastInput = performance.now()), { passive: true, capture: true });
  }
}

/** 距离上一次键盘/鼠标操作多少毫秒（整个系统的） */
export async function idleMs(): Promise<number> {
  if (isTauri) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<number>('desk_idle_ms').catch(() => 0);
  }
  return performance.now() - lastInput;
}

/** 下载文本（日历订阅）。Tauri 下由原生侧下载，不受跨域限制 */
export async function fetchText(url: string): Promise<string> {
  if (isTauri) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<string>('fetch_text', { url });
  }
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.text();
}

export async function readTextFile(path: string): Promise<string> {
  if (isTauri) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<string>('read_text_file', { path });
  }
  throw new Error(M.preview.noFile);
}

// ---------- Claude Code 联动 ----------

export interface CcStatus {
  hooks: { installed: boolean; permission: boolean; current: boolean; settings_path: string; error: string | null };
  port: number;
  bridge_error: string | null;
  last_event: number;
}

export async function ccStatus(): Promise<CcStatus> {
  if (!isTauri) {
    return {
      hooks: { installed: false, permission: false, current: true, settings_path: '~/.claude/settings.json', error: null },
      port: 0,
      bridge_error: M.preview.noLink,
      last_event: 0,
    };
  }
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<CcStatus>('cc_status');
}

/** 往 ~/.claude/settings.json 装上（或者更新）hooks。permission：是否在气泡上批准权限请求 */
export async function ccInstall(permission: boolean): Promise<void> {
  if (!isTauri) throw new Error(M.preview.noLink);
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('cc_install', { permission });
}

export async function ccUninstall(): Promise<void> {
  if (!isTauri) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('cc_uninstall');
}

export async function codexStatus(): Promise<CcStatus> {
  if (!isTauri) {
    const status = await ccStatus();
    return { ...status, hooks: { ...status.hooks, settings_path: '~/.codex/hooks.json' } };
  }
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<CcStatus>('codex_status');
}

export async function codexInstall(permission: boolean): Promise<void> {
  if (!isTauri) throw new Error(M.preview.noLink);
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('codex_install', { permission });
}

export async function codexUninstall(): Promise<void> {
  if (!isTauri) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('codex_uninstall');
}

export async function dshStatus(): Promise<CcStatus> {
  if (!isTauri) {
    const status = await ccStatus();
    return { ...status, hooks: { ...status.hooks, settings_path: '~/.dsh/cordis.patch.yml' } };
  }
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<CcStatus>('dsh_status');
}

/** 把桌宠插件装进 DeepSeek Harness（~/.dsh/cordis.patch.yml） */
export async function dshInstall(permission: boolean): Promise<void> {
  if (!isTauri) throw new Error(M.preview.noLink);
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('dsh_install', { permission });
}

export async function dshUninstall(): Promise<void> {
  if (!isTauri) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('dsh_uninstall');
}

export async function agyStatus(): Promise<CcStatus> {
  if (!isTauri) {
    const status = await ccStatus();
    return { ...status, hooks: { ...status.hooks, settings_path: '~/.gemini/config/hooks.json' } };
  }
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<CcStatus>('agy_status');
}

/** 往 Antigravity 的全局 hooks（~/.gemini/config/hooks.json）里装上桌宠 */
export async function agyInstall(permission: boolean): Promise<void> {
  if (!isTauri) throw new Error(M.preview.noLink);
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('agy_install', { permission });
}

export async function agyUninstall(): Promise<void> {
  if (!isTauri) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('agy_uninstall');
}

/** 权限气泡上的选择：allow / deny / pass（交还终端） */
export async function ccDecide(id: number, behavior: 'allow' | 'deny' | 'pass'): Promise<boolean> {
  if (!isTauri) return false;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<boolean>('cc_decide', { id, behavior });
}

/** 弹出系统的"打开文件"对话框选 .ics，取消返回 null */
export async function pickIcsFile(): Promise<string | null> {
  if (!isTauri) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string | null>('pick_ics_file');
}

export type HitRect = [x0: number, y0: number, x1: number, y1: number];

/** 一块宠物能去的屏幕的工作区（覆盖层 CSS 像素） */
export interface ScreenInfo extends Display {
  /** macOS 单屏覆盖窗口当前所在的显示器。 */
  viewport?: boolean;
  primary: boolean;
}

/**
 * 屏幕变了（插拔显示器、改排列/缩放、某块屏幕上开了全屏程序）。
 * remap：覆盖层跟着挪了，之前的坐标要换算成新的：新 = 旧 × k + (dx, dy)；null = 不用换算。
 */
export interface ScreensMsg {
  screens: ScreenInfo[];
  remap: { k: number; dx: number; dy: number } | null;
  revision?: number;
}

/** 被追踪窗口的一次位置采样（覆盖层 CSS 像素） */
export interface CarrierSample {
  id: number;
  /** 毫秒，与 OverlayHost.clock() 同一时钟 */
  t: number;
  left: number;
  top: number;
  right: number;
  /** 窗口没了（关闭、最小化、切到别的虚拟桌面） */
  gone: boolean;
}

/**
 * 覆盖层与桌面的接口。Tauri 下由 Rust 的观察线程负责光标、点击穿透、窗口枚举和全屏检测，
 * 只在有变化时推送事件；浏览器预览下退化为页面内的光标，没有窗口平台。
 */
export interface OverlayHost {
  /** 最近一次已知的光标位置（覆盖层 CSS 坐标），未知为 null */
  cursor(): Vec2 | null;
  /** 光标是否在宠物上（此时覆盖层不穿透，可以抓） */
  hovering(): boolean;
  /** 可点击区域：第一个是宠物，后面是气泡之类；和上次差不多就不发 */
  setHitRects(list: HitRect[]): void;
  setDragging(on: boolean): void;
  /** 开始/停止高频追踪某个窗口（宠物脚下那个） */
  setCarrier(id: number | null): void;
  onPlatforms(cb: (list: Platform[]) => void): void;
  /** 宠物能去的屏幕；挂上监听后马上（或者 ready() 之后）会收到一次 */
  onScreens(cb: (msg: ScreensMsg) => void): void;
  onCarrier(cb: (s: CarrierSample) => void): void;
  onDnd(cb: (hidden: boolean, reason: string) => void): void;
  /** 当前有键盘焦点的文本输入框（覆盖层 CSS 像素），没有为 null */
  onInput(cb: (zone: Bounds | null) => void): void;
  /** 与 CarrierSample.t 同一时钟的"现在"（ms） */
  clock(): number;
  /** 监听都挂好了，请求原生侧把当前状态全部推一遍 */
  ready(): void;
  /** WebView 的 CSS 像素比变了，通知原生侧重新换算桌面坐标 */
  setViewScale(dpr: number): void;
  /** 托盘"形象"菜单：可选的皮肤和当前选中的那个 */
  setSkins(list: SkinInfo[], current: string): void;
  /** 写一行诊断日志（%TEMP%\clawd-pet-startup.log）；浏览器预览里只打到控制台 */
  log(message: string): void;
}

export interface SkinInfo {
  id: string;
  name: string;
  category?: 'creature' | 'humanoid';
}

/**
 * 光标离得远时，可点击区域挪动不到这么多 CSS 像素就不告诉原生侧。每次 invoke 都是一个完整的 fetch，不便宜，
 * 而悬浮、呼吸会让包围盒一直微微起伏。光标快到跟前了就照实报，点击手感不受影响。
 */
const HIT_SLACK = 3;
/** 光标离可点击区域不到这么多 CSS 像素算"到跟前了" */
const HIT_NEAR = 80;
const sameRect = (a: HitRect, b: HitRect, slack: number) => a.every((v, i) => Math.abs(v - b[i]) < slack);
const distanceTo = (r: HitRect, p: Vec2) =>
  Math.hypot(Math.max(r[0] - p.x, 0, p.x - r[2]), Math.max(r[1] - p.y, 0, p.y - r[3]));

/** 可点击区域和上次报的差得不多，不用再报 */
export function sameHits(next: HitRect[], last: HitRect[], cursor: Vec2 | null): boolean {
  const near = cursor !== null && next.some((r) => distanceTo(r, cursor) < HIT_NEAR);
  return next.length === last.length && next.every((r, i) => sameRect(r, last[i], near ? 0.5 : HIT_SLACK));
}
const inRect = (r: HitRect, p: Vec2) => p.x >= r[0] && p.x <= r[2] && p.y >= r[1] && p.y <= r[3];

export async function createOverlayHost(): Promise<OverlayHost> {
  if (!isTauri) {
    let cur: Vec2 | null = null;
    let hits: HitRect[] = [];
    window.addEventListener('pointermove', (e) => (cur = { x: e.clientX, y: e.clientY }));
    window.addEventListener('pointerleave', () => (cur = null));
    // 预览页里的输入框获得焦点时，当成"正在输入的输入框"
    const inputCbs: ((zone: Bounds | null) => void)[] = [];
    const focusedZone = (): Bounds | null => {
      const el = document.activeElement;
      if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    };
    const emitInput = () => {
      const z = focusedZone();
      inputCbs.forEach((cb) => cb(z));
    };
    window.addEventListener('focusin', emitInput);
    window.addEventListener('focusout', () => setTimeout(emitInput, 0));
    window.addEventListener('resize', emitInput);
    // 浏览器预览：整个页面就是一块屏幕
    const screensCbs: ((msg: ScreensMsg) => void)[] = [];
    const page = (): ScreensMsg => ({
      screens: [{ left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight, primary: true }],
      remap: null,
    });
    window.addEventListener('resize', () => screensCbs.forEach((cb) => cb(page())));
    return {
      cursor: () => cur,
      hovering: () => !!cur && hits.some((r) => inRect(r, cur!)),
      setHitRects: (list) => (hits = list),
      setDragging: () => {},
      setCarrier: () => {},
      onPlatforms: () => {},
      onScreens: (cb) => {
        screensCbs.push(cb);
        cb(page());
      },
      onCarrier: () => {},
      onDnd: () => {},
      onInput: (cb) => inputCbs.push(cb),
      clock: () => performance.now(),
      ready: () => {},
      setViewScale: () => {},
      setSkins: () => {},
      log: (message) => console.warn(message),
    };
  }

  const { invoke } = await import('@tauri-apps/api/core');
  const { listen } = await import('@tauri-apps/api/event');

  let cur: Vec2 | null = null;
  let hover = false;
  let lastHits: HitRect[] = [];
  let geometryRevision = 0;
  // Rust 时钟 = performance.now() - offset；取观测到的最小延迟作为偏移
  let offset = Infinity;
  const platformCbs: ((list: Platform[]) => void)[] = [];
  const screensCbs: ((msg: ScreensMsg) => void)[] = [];
  const carrierCbs: ((s: CarrierSample) => void)[] = [];
  const dndCbs: ((hidden: boolean, reason: string) => void)[] = [];
  const inputCbs: ((zone: Bounds | null) => void)[] = [];

  await Promise.all([
    listen<Vec2>('desk-cursor', (e) => (cur = e.payload)),
    listen<boolean>('desk-hover', (e) => (hover = e.payload)),
    listen<Platform[]>('desk-platforms', (e) => platformCbs.forEach((cb) => cb(e.payload))),
    listen<ScreensMsg>('desk-screens', (e) => {
      geometryRevision = e.payload.revision ?? 0;
      lastHits = [];
      cur = null;
      screensCbs.forEach((cb) => cb(e.payload));
    }),
    listen<CarrierSample>('desk-carrier', (e) => {
      offset = Math.min(offset, performance.now() - e.payload.t);
      carrierCbs.forEach((cb) => cb(e.payload));
    }),
    listen<{ hidden: boolean; reason: string }>('desk-dnd', (e) =>
      dndCbs.forEach((cb) => cb(e.payload.hidden, e.payload.reason)),
    ),
    listen<Bounds | null>('desk-input', (e) => inputCbs.forEach((cb) => cb(e.payload))),
  ]);

  return {
    cursor: () => cur,
    hovering: () => hover,
    setHitRects(list) {
      if (sameHits(list, lastHits, cur)) return;
      lastHits = list;
      void invoke('desk_set_hits', { rects: list, revision: geometryRevision });
    },
    setDragging: (on) => void invoke('desk_set_dragging', { on }),
    setCarrier: (id) => void invoke('desk_set_carrier', { id }),
    onPlatforms: (cb) => platformCbs.push(cb),
    onScreens: (cb) => screensCbs.push(cb),
    onCarrier: (cb) => carrierCbs.push(cb),
    onDnd: (cb) => dndCbs.push(cb),
    onInput: (cb) => inputCbs.push(cb),
    clock: () => (Number.isFinite(offset) ? performance.now() - offset : performance.now()),
    ready: () => void invoke('desk_set_view_scale', { dpr: window.devicePixelRatio || 1, resync: true }),
    setViewScale: (dpr) => void invoke('desk_set_view_scale', { dpr, resync: false }),
    setSkins: (list, current) => void invoke('tray_set_skins', { skins: list, current }),
    log: (message) => void invoke('desk_log', { message }).catch(() => {}),
  };
}
