// 界面语言。每种语言一个文件，结构以 zh-CN.ts 为准。
// 选了哪种语言由原生侧存着（见 src-tauri/src/lang.rs），页面启动时取一次，之后靠 'language' 事件更新
// （见 platform/host.ts 的 syncLang）。M / T / W / P 会跟着换，用的时候现取，别在模块顶层存下来。

import { en } from './en';
import { es } from './es';
import { fr } from './fr';
import { ja } from './ja';
import { ko } from './ko';
import { type Messages, type ParamText, zhCN } from './zh-CN';
import { zhTW } from './zh-TW';

export const MESSAGES = { 'zh-CN': zhCN, 'zh-TW': zhTW, ja, en, fr, ko, es } satisfies Record<string, Messages>;
/** 代码和 src-tauri/src/lang.rs 里的一致，也直接当 <html lang> 用 */
export type Lang = keyof typeof MESSAGES;
/** 用户的选择：某种语言，或者跟着系统走 */
export type LangSetting = Lang | 'auto';

/** 各语言用自己的写法，切错了也认得出来 */
export const LANG_NAMES: Record<Lang, string> = {
  'zh-CN': '简体中文',
  'zh-TW': '繁體中文（台灣）',
  en: 'English',
  ja: '日本語',
  ko: '한국어',
  fr: 'Français',
  es: 'Español',
};
export const LANGS = Object.keys(LANG_NAMES) as Lang[];

export const isLang = (v: unknown): v is Lang => typeof v === 'string' && Object.hasOwn(MESSAGES, v);

/** 系统的语言标签 → 支持的语言，不认识的用英文。规则和 lang.rs 的 from_tag 一致 */
export function matchLang(tag: string): Lang {
  const [main, ...rest] = tag.toLowerCase().split(/[-_]/);
  if (main === 'zh') {
    if (rest.includes('hans')) return 'zh-CN';
    return rest.some((r) => ['hant', 'tw', 'hk', 'mo'].includes(r)) ? 'zh-TW' : 'zh-CN';
  }
  return isLang(main) ? main : 'en';
}

export const systemLang = (): Lang => matchLang(typeof navigator === 'undefined' ? 'en' : (navigator.language ?? 'en'));

export let LANG: Lang = 'en';
export let LANG_SETTING: LangSetting = 'auto';
/** 当前语言的全部文字 */
export let M: Messages = en;
/** 宠物说的话（气泡） */
export let T: Messages['bubble'] = en.bubble;
/** 小助手窗口 */
export let W: Messages['assistant'] = en.assistant;
/** 调教面板 */
export let P: Messages['panel'] = en.panel;

const listeners: (() => void)[] = [];
/** 语言换了以后重画界面 */
export const onLang = (cb: () => void) => void listeners.push(cb);

export function applyLang(lang: Lang, setting: LangSetting = 'auto') {
  const changed = lang !== LANG || setting !== LANG_SETTING;
  LANG = lang;
  LANG_SETTING = setting;
  M = MESSAGES[lang];
  T = M.bubble;
  W = M.assistant;
  P = M.panel;
  // 页面的 lang 决定汉字用哪种字形/字体（同一个字中日写法不同，如 直、骨、令）
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
  if (changed) for (const cb of listeners) cb();
}
applyLang(systemLang());

const STATIC = {
  t: (n: HTMLElement, s: string) => (n.textContent = s),
  't-title': (n: HTMLElement, s: string) => (n.title = s),
  't-placeholder': (n: HTMLElement, s: string) => ((n as HTMLInputElement).placeholder = s),
  't-label': (n: HTMLElement, s: string) => n.setAttribute('aria-label', s),
};

/** 填上 HTML 里标了 data-t（文字）、data-t-title、data-t-placeholder、data-t-label（aria-label）的地方 */
export function fillPage(table: Record<string, unknown>) {
  for (const [attr, set] of Object.entries(STATIC)) {
    for (const n of document.querySelectorAll<HTMLElement>(`[data-${attr}]`)) set(n, String(table[n.getAttribute(`data-${attr}`)!]));
  }
}

export const paramLabel = (t: ParamText): string => (typeof t === 'string' ? t : t[0]);
export const paramHint = (t: ParamText): string => (typeof t === 'string' ? '' : t[1]);

export const skinName = (s: { id: string; name: string }): string => M.skins[s.id] ?? s.name;

const pad = (n: number) => String(n).padStart(2, '0');
export const hhmm = (t: number) => {
  const d = new Date(t);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** 今天 / 明天 / 昨天，其余按各语言的习惯写日期 */
export function dayLabel(t: number, now = Date.now(), lang: Lang = LANG): string {
  const day = MESSAGES[lang].day;
  const d = new Date(t);
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const diff = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - today.getTime()) / 86400000);
  if (diff === 0) return day.today;
  if (diff === 1) return day.tomorrow;
  if (diff === -1) return day.yesterday;
  return day.date(d.getMonth() + 1, d.getDate(), d.getDay());
}
