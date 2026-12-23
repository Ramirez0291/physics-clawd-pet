// 语言下拉框：调教面板和小助手各放一个，选完所有窗口和托盘菜单一起换。

import { saveLang } from '../platform/host';
import { LANGS, LANG_NAMES, LANG_SETTING, type LangSetting, W, onLang } from './index';

export function bindLangSelect(select: HTMLSelectElement, onError: (msg: string) => void) {
  const render = () => {
    select.replaceChildren(
      new Option(W.languageAuto, 'auto'),
      ...LANGS.map((l) => {
        const o = new Option(LANG_NAMES[l], l);
        o.lang = l;
        return o;
      }),
    );
    select.value = LANG_SETTING;
    select.title = W.language;
    select.setAttribute('aria-label', W.language);
  };
  select.onchange = () =>
    void saveLang(select.value as LangSetting).catch((e) => {
      select.value = LANG_SETTING;
      onError(W.saveFailed(String(e)));
    });
  render();
  onLang(render);
}
