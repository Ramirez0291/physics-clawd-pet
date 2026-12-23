import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { type AgentProvider, agentText } from '../src/claude/agent';
import { PARAM_DEFS } from '../src/engine/params';
import { LANGS, LANG_NAMES, type Lang, M, MESSAGES, T, applyLang, dayLabel, matchLang, onLang, skinName } from '../src/i18n';
import { permTitle } from '../src/overlay/claude';
import { SKINS } from '../src/skin/registry';

/** 把一张表摊平成 路径 → 文字：函数用样例参数调用 */
function flatten(v: unknown, path = '', out: Record<string, string> = {}): Record<string, string> {
  if (typeof v === 'string') out[path] = v;
  else if (typeof v === 'function') flatten((v as (...a: unknown[]) => unknown)(5, 3, 2), path, out);
  else for (const [k, x] of Object.entries(v as object)) flatten(x, path ? `${path}.${k}` : k, out);
  return out;
}
const flat = Object.fromEntries(LANGS.map((l) => [l, flatten(MESSAGES[l])])) as Record<Lang, Record<string, string>>;
const OTHERS = LANGS.filter((l) => l !== 'zh-CN');

afterEach(() => applyLang('en'));

describe('七种语言的文字', () => {
  it('语言列表和文字表对得上', () => {
    expect([...LANGS].sort()).toEqual(Object.keys(MESSAGES).sort());
    expect(LANGS).toHaveLength(7);
    for (const l of LANGS) expect(LANG_NAMES[l]).not.toBe('');
  });

  it.each(OTHERS)('%s 和简体中文的键一一对应，每一项都有内容', (lang) => {
    expect(Object.keys(flat[lang]).sort()).toEqual(Object.keys(flat['zh-CN']).sort());
    for (const [k, v] of Object.entries(flat[lang])) expect(v.trim(), k).not.toBe('');
  });

  it.each(LANGS.filter((l) => l !== 'en'))('%s 没有大面积照搬英文', (lang) => {
    const same = Object.keys(flat.en).filter((k) => flat[lang][k] === flat.en[k] && /[A-Za-z]{4}/.test(flat.en[k]));
    // 专有名词和几个同形词（Agent、Clips）一样没关系
    expect(same.length, same.join(', ')).toBeLessThan(12);
  });

  it.each(['en', 'fr', 'es', 'ko'] as const)('%s 里没有落下没翻的汉字', (lang) => {
    for (const [k, v] of Object.entries(flat[lang])) expect(v, k).not.toMatch(/[\u4e00-\u9fff]/);
  });

  it('日文和台湾中文没有混进简体专用字', () => {
    for (const lang of ['ja', 'zh-TW'] as const) {
      for (const [k, v] of Object.entries(flat[lang])) {
        expect(v, `${lang} ${k}`).not.toMatch(/[这们说为开关时间设态击标题图应览错误记录单选项过还让]/);
      }
    }
  });

  it('每个参数和内置形象都有名字', () => {
    for (const lang of LANGS) {
      for (const d of PARAM_DEFS) {
        expect(MESSAGES[lang].params[d.key], `${lang} ${d.key}`).toBeTruthy();
        expect(MESSAGES[lang].groups[d.group], `${lang} ${d.group}`).toBeTruthy();
      }
    }
    // 没有单列译名的形象显示它自己的名字，但不能是中文
    applyLang('en');
    for (const s of SKINS) expect(skinName(s), s.id).not.toMatch(/[\u4e00-\u9fff]/);
  });
});

describe('提醒的话', () => {
  it.each(LANGS)('%s：24 个整点各有一句，互不重复', (lang) => {
    const { chime } = MESSAGES[lang].bubble;
    expect(chime).toHaveLength(24);
    expect(new Set(chime.map(([, body]) => body)).size).toBe(24);
  });

  it.each(LANGS)('%s：休息提醒每套说法都带上坐了几分钟', (lang) => {
    const lines = MESSAGES[lang].bubble.rest(45);
    expect(lines.length).toBeGreaterThan(1);
    for (const [title, body] of lines) expect(title + body).toContain('45');
  });

  it('权限气泡的标题跟着工具走', () => {
    applyLang('zh-CN');
    expect(permTitle('Bash')).toBe(T.ccPermCommand);
    expect(permTitle('apply_patch')).toBe(T.ccPermEdit);
    expect(permTitle('WebFetch')).toBe(T.ccPermFetch);
    expect(permTitle('mcp__x__y')).toContain('mcp__x__y');
  });

  it('权限按钮用标准说法，不撒娇（安全相关，不能有歧义）', () => {
    const buttons = Object.fromEntries(LANGS.map((l) => [l, `${MESSAGES[l].bubble.ccAllow}/${MESSAGES[l].bubble.ccDeny}`]));
    expect(buttons).toEqual({
      'zh-CN': '允许/拒绝',
      'zh-TW': '允許/拒絕',
      ja: '許可/拒否',
      en: 'Allow/Deny',
      ko: '허용/거부',
      fr: 'Autoriser/Refuser',
      es: 'Permitir/Denegar',
    });
  });

  it('法语换成别家的名字后不会缺省音（de/que + 元音开头）', () => {
    const { bubble, assistant } = MESSAGES.fr;
    const texts = [bubble.ccDone('x'), bubble.ccWaiting, bubble.ccPermCommand, assistant.ccLink, assistant.ccOn, assistant.ccOff, assistant.ccLast('x'), assistant.ccNever, assistant.ccPermission, assistant.ccNoSessions, assistant.ccTestHint];
    for (const t of texts) expect(agentText(t, 'agy' as AgentProvider)).not.toMatch(/\b(de|que|le|la) Antigravity/);
  });
});

describe('选语言', () => {
  it('系统语言标签 → 支持的语言（和 src-tauri/src/lang.rs 一致）', () => {
    const cases: Record<string, Lang> = {
      'zh-CN': 'zh-CN', zh: 'zh-CN', 'zh-Hans-CN': 'zh-CN', 'zh-SG': 'zh-CN', 'zh-Hans-HK': 'zh-CN',
      'zh-TW': 'zh-TW', 'zh-Hant-TW': 'zh-TW', 'zh-HK': 'zh-TW', 'zh-Hant': 'zh-TW', zh_TW: 'zh-TW',
      'ja-JP': 'ja', 'ko-KR': 'ko', 'fr-CA': 'fr', 'es-419': 'es', 'en-GB': 'en', 'de-DE': 'en', '': 'en',
    };
    for (const [tag, lang] of Object.entries(cases)) expect(matchLang(tag), tag).toBe(lang);
  });

  it('切换后文字马上换，并通知界面重画', () => {
    let n = 0;
    onLang(() => n++);
    applyLang('ko', 'ko');
    expect(M).toBe(MESSAGES.ko);
    expect(T).toBe(MESSAGES.ko.bubble);
    expect(n).toBe(1);
    applyLang('ko', 'ko'); // 没变就不重画
    expect(n).toBe(1);
  });
});

describe('dayLabel', () => {
  const now = new Date(2026, 9, 11, 12).getTime(); // 2026-10-11 周日
  const day = (offset: number) => new Date(2026, 9, 11 + offset, 9).getTime();
  it.each([
    ['zh-CN', '今天', '明天', '昨天', '10/13 周二'],
    ['zh-TW', '今天', '明天', '昨天', '10/13（二）'],
    ['ja', '今日', '明日', '昨日', '10/13(火)'],
    ['ko', '오늘', '내일', '어제', '10/13(화)'],
    ['en', 'Today', 'Tomorrow', 'Yesterday', 'Tue 10/13'],
    ['fr', 'Aujourd’hui', 'Demain', 'Hier', 'mar. 13/10'],
    ['es', 'Hoy', 'Mañana', 'Ayer', 'mar 13/10'],
  ] as const)('%s', (lang, today, tomorrow, yesterday, other) => {
    expect([0, 1, -1, 2].map((o) => dayLabel(day(o), now, lang))).toEqual([today, tomorrow, yesterday, other]);
  });
});

describe('页面', () => {
  it.each([
    ['assistant.html', 'assistant'],
    ['debug.html', 'panel'],
  ] as const)('%s 标的键都在表里，没有写死的中文', (file, table) => {
    const html = readFileSync(file, 'utf8');
    const keys = [...html.matchAll(/data-t(?:-\w+)?="(\w+)"/g)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThan(20);
    for (const lang of LANGS) {
      for (const k of keys) expect(typeof (MESSAGES[lang][table] as Record<string, unknown>)[k], `${lang} ${k}`).toBe('string');
    }
    expect(html).not.toMatch(/[\u4e00-\u9fff]/);
  });

  it('动作按钮都有名字', () => {
    const acts = [...readFileSync('debug.html', 'utf8').matchAll(/data-act="([^"]+)"/g)].map((m) => m[1]);
    for (const lang of LANGS) {
      const { acts: own, modes } = MESSAGES[lang].panel;
      for (const a of acts) expect(own[a] ?? modes[a], `${lang} ${a}`).toBeTruthy();
    }
  });
});
