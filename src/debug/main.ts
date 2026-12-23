import {
  DEFAULT_TUNING,
  PARAM_DEFS,
  type ParamDef,
  type ParamGroup,
  type Tuning,
  type TuningKey,
  mergeTuning,
} from '../engine/params';
import { M, P, fillPage, onLang, paramHint, paramLabel, skinName } from '../i18n';
import { bindLangSelect } from '../i18n/select';
import type { Telemetry } from '../overlay/main';
import { type SkinInfo, createBus, isTauri, loadTuning, openAssistantPanel, saveTuning, syncLang } from '../platform/host';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const modeName = (mode: string) => P.modes[mode] ?? mode;
const actName = (act: string) => P.acts[act] ?? modeName(act);

/** 专属绝活：当前形象会的才显示，并同步到顶部快捷栏 */
const SPECIAL_ACTS = ['banana', 'alchemy', 'scroll', 'mcp', 'ponder', 'dive', 'spout', 'guard'];

/** 没列出来的分组都在"物理"里 */
const GROUP_VIEW: Partial<Record<ParamGroup, string>> = {
  behavior: 'behavior',
  antics: 'behavior',
  nap: 'behavior',
  avoid: 'behavior',
  look: 'appearance',
  debug: 'appearance',
};

/** 覆盖层发来的完整状态 */
interface PanelState {
  tuning: Tuning;
  defaults: Tuning;
  paused: boolean;
  skins: SkinInfo[];
  skin: string;
  category?: 'creature' | 'humanoid';
  actions: string[];
  clips?: string[];
}

interface Row {
  def: ParamDef;
  el: HTMLElement;
  label: HTMLLabelElement;
  range: HTMLInputElement;
  num: HTMLInputElement;
  reset: HTMLButtonElement;
}

const decimals = (step: number) => Math.max(0, Math.ceil(-Math.log10(step) - 1e-9));

/** 原生按钮负责 Enter / Space，方向键在同一组标签间移动。 */
function bindTabs(selector: string, select: (button: HTMLButtonElement) => void) {
  const buttons = [...document.querySelectorAll<HTMLButtonElement>(selector)];
  for (const button of buttons) {
    button.onclick = () => select(button);
    button.onkeydown = (e) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
      e.preventDefault();
      const visible = buttons.filter((b) => !b.hidden);
      const index = visible.indexOf(button);
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? visible.length - 1
        : (index + (e.key === 'ArrowRight' ? 1 : -1) + visible.length) % visible.length;
      select(visible[next]);
      visible[next].focus();
    };
  }
}

async function main() {
  const bus = await createBus();
  await syncLang(bus);
  let tuning: Tuning = { ...DEFAULT_TUNING };
  let defaults: Tuning = { ...DEFAULT_TUNING };
  let connected = false;
  let availableActions = new Set<string>();
  const rows = new Map<TuningKey, Row[]>();
  const groups: { name: () => string; title: HTMLElement; view: string; details: HTMLDetailsElement; count: HTMLElement; keys: TuningKey[] }[] = [];
  let activeView = 'common';
  let filtering = false;
  const expandedBeforeFilter = new Map<HTMLDetailsElement, boolean>();

  // ---------- 参数控件 ----------

  const container = $('params');
  function createRow(def: ParamDef, context: string) {
    const el = document.createElement('div');
    el.className = 'row';
    el.dataset.key = def.key;
    const label = document.createElement('label');
    const range = document.createElement('input');
    range.id = `${context}-${def.key}`;
    label.htmlFor = range.id;
    const num = document.createElement('input');
    num.type = 'number';
    num.step = String(def.step);
    if (def.kind === 'bool') {
      el.classList.add('bool-row');
      range.type = 'checkbox';
      range.className = 'bool';
      num.hidden = true;
    } else {
      range.type = 'range';
      range.min = String(def.min);
      range.max = String(def.max);
      range.step = String(def.step);
    }
    const reset = document.createElement('button');
    reset.className = 'reset';
    reset.textContent = '↺';
    el.append(label, range, num, reset);
    rows.set(def.key, [...(rows.get(def.key) ?? []), { def, el, label, range, num, reset }]);

    const commit = (v: number) => setValue(def.key, v, true);
    range.addEventListener('input', () => commit(def.kind === 'bool' ? (range.checked ? 1 : 0) : Number(range.value)));
    num.addEventListener('change', () => {
      const v = Number(num.value);
      if (Number.isFinite(v)) commit(v);
    });
    reset.addEventListener('click', () => commit(defaults[def.key]));
    return el;
  }

  function labelRow(r: Row) {
    const text = M.params[r.def.key];
    const name = paramLabel(text);
    r.label.textContent = name;
    r.label.title = [r.def.key, paramHint(text)].filter(Boolean).join('\n');
    r.range.setAttribute('aria-label', name);
    r.num.setAttribute('aria-label', P.valueOf(name));
    r.reset.title = P.restore;
    r.reset.setAttribute('aria-label', P.restoreOf(name));
  }

  function createGroup(name: () => string, view: string, defs: ParamDef[]) {
    const details = document.createElement('details');
    details.className = 'param-group';
    details.open = view === 'common';
    const summary = document.createElement('summary');
    const title = document.createElement('span');
    title.className = 'group-name';
    summary.append(title);
    const count = document.createElement('span');
    count.className = 'count';
    summary.append(count);
    details.append(summary, ...defs.map((def) => createRow(def, view)));
    container.append(details);
    groups.push({ name, title, view, details, count, keys: defs.map((def) => def.key) });
    details.addEventListener('toggle', () => {
      // 高级参数一次只展开一组；搜索时允许展开所有匹配结果。
      if (details.open && view !== 'common' && !filtering) {
        for (const other of groups) {
          if (other.view === view && other.details !== details) other.details.open = false;
        }
      }
    });
  }
  const defsFor = (keys: TuningKey[]) => keys.map((key) => PARAM_DEFS.find((def) => def.key === key)!);
  createGroup(() => P.commonSize, 'common', defsFor(['petScale', 'walkSpeed', 'avoidInput']));
  createGroup(() => P.commonArena, 'common', defsFor(['arenaAuto', 'arenaStaySec', 'contextBloat']));
  createGroup(() => P.commonThrow, 'common', defsFor(['throwMul', 'floorRestitution']));
  for (const id of new Set(PARAM_DEFS.map((def) => def.group))) {
    createGroup(() => M.groups[id], GROUP_VIEW[id] ?? 'physics', PARAM_DEFS.filter((def) => def.group === id));
  }

  function render(key: TuningKey) {
    const v = tuning[key];
    for (const r of rows.get(key)!) {
      if (r.def.kind === 'bool') r.range.checked = v !== 0;
      else {
        r.range.value = String(v);
        r.el.style.setProperty('--pct', `${Math.min(100, Math.max(0, ((v - r.def.min) / (r.def.max - r.def.min)) * 100))}%`);
      }
      r.num.value = v.toFixed(decimals(r.def.step));
      r.el.classList.toggle('changed', Math.abs(v - defaults[key]) > 1e-12);
    }
  }

  function renderAll() {
    for (const key of rows.keys()) render(key);
    applyFilter();
  }

  function setValue(key: TuningKey, v: number, send: boolean) {
    tuning[key] = v;
    render(key);
    applyFilter();
    if (send) bus.emit('tuning-set', { [key]: v });
  }

  function updateCounts() {
    for (const g of groups) {
      const n = g.keys.filter((k) => Math.abs(tuning[k] - defaults[k]) > 1e-12).length;
      g.count.textContent = n ? `${n}/${g.keys.length}` : String(g.keys.length);
      g.count.title = P.count(g.keys.length, n);
      g.count.classList.toggle('changed-count', n > 0);
    }
    const changed = [...rows.keys()].filter((key) => Math.abs(tuning[key] - defaults[key]) > 1e-12).length;
    $('changeSummary').textContent = changed ? P.changed(changed) : P.unchanged;
    $('changeSummary').classList.toggle('has-changes', changed > 0);
  }

  function applyFilter() {
    const q = $<HTMLInputElement>('search').value.trim().toLowerCase();
    const changedOnly = $<HTMLInputElement>('changedOnly').checked;
    const nextFiltering = !!q || changedOnly;
    if (nextFiltering && !filtering) {
      for (const g of groups) expandedBeforeFilter.set(g.details, g.details.open);
    } else if (!nextFiltering && filtering) {
      for (const g of groups) g.details.open = expandedBeforeFilter.get(g.details) ?? false;
      expandedBeforeFilter.clear();
    }
    filtering = nextFiltering;
    let totalVisible = 0;
    for (const g of groups) {
      const inView = filtering ? g.view !== 'common' : g.view === activeView;
      let visible = 0;
      for (const key of g.keys) {
        const r = rows.get(key)!.find((row) => row.el.parentElement === g.details)!;
        const matches =
          inView && (!q || g.name().toLowerCase().includes(q) || paramLabel(M.params[key]).toLowerCase().includes(q) || key.toLowerCase().includes(q)) &&
          (!changedOnly || Math.abs(tuning[key] - defaults[key]) > 1e-12);
        r.el.classList.toggle('hidden', !matches);
        if (matches) visible++;
      }
      g.details.classList.toggle('hidden', visible === 0);
      if (filtering && visible) g.details.open = true;
      totalVisible += visible;
    }
    $('empty').hidden = totalVisible > 0;
    $('viewHint').textContent = filtering ? P.hintFound(totalVisible)
      : activeView === 'common' ? P.hintCommon : P.hintView;
    container.setAttribute('aria-labelledby', filtering ? 'viewHint' : `tab-${activeView}`);
    updateCounts();
  }
  $('search').addEventListener('input', applyFilter);
  $('changedOnly').addEventListener('change', applyFilter);
  bindTabs('[data-view]', (button) => {
    activeView = button.dataset.view!;
    $<HTMLInputElement>('search').value = '';
    $<HTMLInputElement>('changedOnly').checked = false;
    for (const tab of document.querySelectorAll<HTMLButtonElement>('[data-view]')) {
      const selected = tab === button;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
    }
    applyFilter();
  });

  // ---------- 分类动作弹框 ----------

  const actionDialog = $<HTMLDialogElement>('actionDialog');
  function selectActionTab(button: HTMLButtonElement) {
    for (const tab of document.querySelectorAll<HTMLButtonElement>('[data-action-tab]')) {
      const selected = tab === button;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
    }
    for (const page of document.querySelectorAll<HTMLElement>('[data-action-page]')) {
      page.hidden = page.dataset.actionPage !== button.dataset.actionTab;
    }
  }
  bindTabs('[data-action-tab]', selectActionTab);
  $('actionMenu').onclick = () => {
    $<HTMLDetailsElement>('configMenu').open = false;
    actionDialog.showModal();
    actionDialog.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus();
  };
  $('closeActions').onclick = () => actionDialog.close();
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    actionDialog.addEventListener('click', (e) => {
      if (e.target !== actionDialog) return;
      const rect = actionDialog.getBoundingClientRect();
      const inside =
        rect.top <= e.clientY &&
        e.clientY <= rect.top + rect.height &&
        rect.left <= e.clientX &&
        e.clientX <= rect.left + rect.width;
      if (!inside) actionDialog.close();
    });
  }

  // ---------- 覆盖层状态 ----------

  let paused = false;
  const skinSelect = $<HTMLSelectElement>('skin');
  const renderPause = () => {
    $('pause').textContent = paused ? P.resume : P.pause;
    $('pause').classList.toggle('active', paused);
    $('pause').setAttribute('aria-pressed', String(paused));
  };
  /** 最近一次收到的形象信息，换语言时照着重画 */
  let lastState: PanelState | null = null;
  bus.on(
    'tuning-state',
    (s: PanelState) => {
      connected = true;
      lastState = s;
      availableActions = new Set(s.actions);
      tuning = mergeTuning(DEFAULT_TUNING, s.tuning);
      defaults = mergeTuning(DEFAULT_TUNING, s.defaults);
      paused = s.paused;
      renderPause();
      document.querySelector('.telemetry')?.classList.add('connected');
      renderSkin(s);
      renderAll();
    },
  );

  /** 形象下拉框，以及跟着形象变的按钮：动作、绝活、播片 */
  function renderSkin(s: PanelState) {
    skinSelect.replaceChildren(...(['creature', 'humanoid'] as const).flatMap((category) => {
      const skins = s.skins.filter((skin) => (skin.category ?? 'creature') === category);
      if (!skins.length) return [];
      const group = document.createElement('optgroup');
      group.label = category === 'humanoid' ? P.humanoids : P.creatures;
      group.append(...skins.map((skin) => new Option(skinName(skin), skin.id, false, skin.id === s.skin)));
      return [group];
    }));
    // 当前形象不会的小动作按钮置灰（摸摸和提醒动作谁都会），专属绝活同步到顶部快捷栏
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-act]')) {
      const act = b.dataset.act!;
      if (SPECIAL_ACTS.includes(act)) b.hidden = !s.actions.includes(act);
      b.disabled = act !== 'petted' && !b.hasAttribute('data-cue') && !s.actions.includes(act);
      b.title = b.disabled ? P.cannotDo : act === 'guard' ? P.guardTitle : '';
    }
    const sigActs = SPECIAL_ACTS.filter((act) => s.actions.includes(act));
    const sigBar = $('signatureBar');
    sigBar.hidden = sigActs.length === 0;
    sigBar.replaceChildren(
      ...sigActs.map((act) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = actName(act);
        btn.onclick = () => cmd('act', act);
        return btn;
      }),
    );
    const affection = document.querySelector<HTMLButtonElement>('[data-act="petted"]');
    if (affection) {
      affection.title = s.category === 'humanoid' ? P.affectionHumanoid : P.affectionCreature;
    }
    // 播片按钮：当前形象有哪些片就列哪些
    $('clips').replaceChildren(
      ...(s.clips ?? []).map((id) => {
        const b = document.createElement('button');
        b.textContent = P.clips[id] ?? id;
        b.onclick = () => cmd('act', `clip:${id}`);
        return b;
      }),
    );
    $('clipTab').hidden = !s.clips?.length;
    if (!s.clips?.length && $('clipTab').getAttribute('aria-selected') === 'true') {
      selectActionTab($<HTMLButtonElement>('action-tab-daily'));
    }
  }
  // 换形象会立即保存，不用再点"保存"
  skinSelect.onchange = () => bus.emit('pet-skin', { id: skinSelect.value });

  // 遥测每秒刷新多次：两栏只建一次，之后只改文字。
  const statusValues = new Map<string, HTMLElement>();
  function renderStatus(lines: [string, string][]) {
    const box = $('status');
    if (!statusValues.size) box.replaceChildren();
    for (const [key, text] of lines) {
      let value = statusValues.get(key);
      if (!value) {
        const name = document.createElement('span');
        name.className = 'status-key';
        name.textContent = key;
        value = document.createElement('span');
        box.append(name, value);
        statusValues.set(key, value);
      }
      value.textContent = text;
    }
  }

  let lastStageSig = '';
  function renderStage(t: Telemetry) {
    const squad = t.squad ?? [];
    const minis = t.minis ?? 0;
    const hasExtras = squad.length > 0 || minis > 0;
    $<HTMLButtonElement>('dismissAllBtn').disabled = !hasExtras;
    const sig = `${squad.map((m) => `${m.key}:${m.manual ? 'm' : 'a'}:${m.leaveIn ?? '-'}:${m.mode}`).join('|')}#${minis}`;
    if (sig === lastStageSig) return;
    lastStageSig = sig;
    const list = $('stageList');
    if (!hasExtras) {
      const empty = document.createElement('span');
      empty.className = 'stage-empty';
      empty.textContent = P.stageEmpty;
      list.replaceChildren(empty);
      return;
    }
    const chips: HTMLElement[] = [];
    for (const m of squad) {
      const chip = document.createElement('span');
      chip.className = 'stage-chip';
      const badge = document.createElement('span');
      badge.className = m.manual ? 'badge' : 'badge auto';
      badge.textContent = `[${m.manual ? P.badgeStay : m.leaveIn !== null ? P.badgeLeaving(m.leaveIn) : P.badgeLinked}]`;
      const who = skinName({ id: m.skinId, name: m.name });
      const name = document.createElement('span');
      name.className = 'chip-name';
      name.textContent = who;
      const mode = document.createElement('span');
      mode.className = 'chip-mode';
      mode.textContent = `· ${modeName(m.mode)}`;
      const close = document.createElement('button');
      close.type = 'button';
      close.textContent = '×';
      close.title = P.dismissOneTitle;
      close.setAttribute('aria-label', P.dismissOne(who));
      close.onclick = () => cmd('squad-dismiss', m.key);
      chip.append(badge, name, mode, close);
      chips.push(chip);
    }
    if (minis > 0) {
      const chip = document.createElement('span');
      chip.className = 'stage-chip';
      const badge = document.createElement('span');
      badge.className = 'badge auto';
      badge.textContent = `[${P.badgeMini}]`;
      const name = document.createElement('span');
      name.className = 'chip-name';
      name.textContent = P.minis(minis);
      const close = document.createElement('button');
      close.type = 'button';
      close.textContent = '×';
      close.title = P.dismissMinisTitle;
      close.setAttribute('aria-label', P.dismissMinis);
      close.onclick = () => cmd('act', 'mini-clear');
      chip.append(badge, name, close);
      chips.push(chip);
    }
    list.replaceChildren(...chips);
  }

  bus.on('telemetry', (t: Telemetry) => {
    renderStage(t);
    for (const action of ['perch', 'peek', 'hop']) {
      const button = document.querySelector<HTMLButtonElement>(`[data-act="${action}"]`);
      if (!button) continue;
      const possible = action === 'hop' ? t.canWindowHop : t.support !== null;
      button.disabled = !availableActions.has(action) || !possible;
      button.title = !availableActions.has(action) ? P.cannotDo : possible ? '' : action === 'hop' ? P.noWindowNear : P.needWindow;
    }
    if (!connected) bus.emit('debug-hello');
    const grounded = !['air', 'held'].includes(t.mode);
    const surface = t.support !== null ? P.onWindow : (P.sides[t.side] ?? t.side);
    const where = grounded ? ` @ ${surface}` : '';
    $('statusSummary').textContent = [modeName(t.mode), grounded && surface, t.paused && P.pausedNote].filter(Boolean).join(' · ');
    const impact = t.lastImpact
      ? `${P.tiers[t.lastImpact.tier] ?? t.lastImpact.tier} ${Math.round(t.lastImpact.speed)} px/s`
      : '—';
    renderStatus([
      [P.stMode, `${modeName(t.mode)}${where}${t.paused ? ` · ${P.pausedNote}` : ''}`],
      [P.stSpeed, `${Math.round(t.speed)} px/s (${Math.round(t.vx)}, ${Math.round(t.vy)})`],
      [P.stSpin, `${t.angVel.toFixed(1)} rad/s`],
      [P.stImpact, impact],
      [P.stDizzy, `${t.dizzy.toFixed(1)} s`],
      [P.stFps, `${Math.round(t.fps)} fps`],
      [P.stCursor, `${t.cursor ? `${Math.round(t.cursor.x)}, ${Math.round(t.cursor.y)}` : '—'} · ${t.hover ? P.cursorOnPet : P.cursorThrough}`],
      [P.stWindows, P.ledges(t.platforms)],
      [P.stCarrier, t.support !== null ? `${Math.round(t.carrierSpeed)} px/s` : '—'],
      [P.stScreen, `${t.screen} / ${t.screens}`],
      [P.stInput, `${t.input ? t.input.map(Math.round).join(', ') : '—'}${t.fleeing ? ` · ${P.fleeing}` : ''}`],
    ]);
    $<HTMLButtonElement>('replay').disabled = !t.hasLaunch;
    if (t.paused !== paused) {
      paused = t.paused;
      renderPause();
    }
  });

  // ---------- 按钮 ----------

  const cmd = (name: string, arg?: string) => {
    bus.emit('debug-cmd', { cmd: name, arg });
    if (actionDialog.open) actionDialog.close();
  };
  $('pause').onclick = () => cmd('pause');
  $('step').onclick = () => cmd('step');
  $('reset').onclick = () => cmd('reset');
  $('dismissAllBtn').onclick = () => cmd('dismiss-extras');
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-stage-cmd]')) {
    b.onclick = () => cmd('act', b.dataset.stageCmd);
  }
  $('nextScreen').onclick = () => cmd('next-screen');
  $('replay').onclick = () => cmd('replay');
  $('openAssistant').onclick = () => void openAssistantPanel();
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-preset]')) {
    b.onclick = () => cmd('preset', b.dataset.preset);
  }
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-act]')) {
    b.onclick = () => cmd('act', b.dataset.act);
  }

  const note = (msg: string) => ($('note').textContent = msg);
  function showImport(show: boolean) {
    $('importBox').hidden = !show;
    $('importToggle').setAttribute('aria-expanded', String(show));
    if (show) $<HTMLDetailsElement>('configMenu').open = true;
  }
  document.addEventListener('click', (e) => {
    const menu = $<HTMLDetailsElement>('configMenu');
    if (menu.open && !menu.contains(e.target as Node)) menu.open = false;
  });

  $('save').onclick = async () => {
    try {
      // 合并进已保存的文件：托盘菜单存的形象等设置不会被覆盖掉
      const where = await saveTuning({ ...(await loadTuning()), ...tuning });
      note(P.saved(where));
    } catch (e) {
      note(P.saveFailed(String(e)));
    }
  };
  $('defaults').onclick = () => {
    tuning = { ...defaults };
    bus.emit('tuning-set', tuning);
    renderAll();
    note(P.restored);
  };
  $('copy').onclick = async () => {
    const changed = Object.fromEntries(
      (Object.keys(tuning) as TuningKey[])
        .filter((k) => Math.abs(tuning[k] - defaults[k]) > 1e-12)
        .map((k) => [k, tuning[k]]),
    );
    const text = JSON.stringify(changed, null, 2);
    try {
      await navigator.clipboard.writeText(text);
      note(P.copied(Object.keys(changed).length));
    } catch {
      $<HTMLTextAreaElement>('importText').value = text;
      showImport(true);
      note(P.copyFailed);
    }
  };
  $('importToggle').onclick = () => showImport(!!$('importBox').hidden);
  $('importApply').onclick = () => {
    try {
      const patch = JSON.parse($<HTMLTextAreaElement>('importText').value);
      tuning = mergeTuning(tuning, patch);
      bus.emit('tuning-set', tuning);
      renderAll();
      note(P.imported);
    } catch (e) {
      note(P.importFailed(String(e)));
    }
  };

  if (isTauri) {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    const win = getCurrentWindow();
    $<HTMLInputElement>('pin').addEventListener('change', (e) => {
      void win.setAlwaysOnTop((e.target as HTMLInputElement).checked);
    });
    // 面板自己变成全屏窗口：覆盖层应该自动隐藏，退出后 Clawd 从天上掉回来
    $('fullscreenTest').onclick = async () => {
      actionDialog.close();
      const on = !(await win.isFullscreen());
      await win.setFullscreen(on);
      note(on ? P.fullscreenOn : '');
    };
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !actionDialog.open) void win.setFullscreen(false).then(() => note(''));
    });
  } else {
    $('pinWrap').hidden = true;
    $('fullscreenTest').hidden = true;
  }

  // 快捷键（焦点不在输入框时）
  window.addEventListener('keydown', (e) => {
    if (actionDialog.open || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const tag = (e.target as HTMLElement).tagName;
    if (e.key === 'Escape') {
      $<HTMLDetailsElement>('configMenu').open = false;
      return;
    }
    if (['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'SUMMARY'].includes(tag) || (e.target as HTMLElement).isContentEditable) return;
    if (e.key === ' ') {
      e.preventDefault();
      cmd('pause');
    } else if (e.key === 'ArrowRight') {
      cmd('step');
    } else if (e.key === 'r' || e.key === 'R') {
      cmd('replay');
    }
  });

  // ---------- 语言 ----------

  function localize() {
    fillPage(P);
    $('signatureBar').dataset.tag = P.signature;
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-act]')) b.textContent = actName(b.dataset.act!);
    for (const g of groups) g.title.textContent = g.name();
    for (const list of rows.values()) list.forEach(labelRow);
    renderPause();
    if (lastState) renderSkin(lastState);
    // 遥测那几块下次收到时重画
    statusValues.clear();
    lastStageSig = '';
    renderAll();
  }
  localize();
  onLang(localize);
  bindLangSelect($('language'), note);

  bus.emit('debug-hello');
  // 心跳：覆盖层只在面板开着时才发遥测
  setInterval(() => bus.emit('debug-ping'), 2000);
}

void main();
