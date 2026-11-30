// 余额气泡的文案（中文 / 日文 / 英文），和项目其它气泡一样跟着系统语言走。

import { pick } from '../assistant/i18n';
import type { BalanceInfo } from '../platform/host';

const symbol = (currency: string) => (currency === 'CNY' ? '¥' : currency === 'USD' ? '$' : `${currency} `);

export function balanceBubble(info: BalanceInfo): { title: string; body: string } {
  const s = symbol(info.currency);
  const title = pick({
    zh: `DeepSeek 余额 ${s}${info.total}`,
    ja: `DeepSeek 残高 ${s}${info.total}`,
    en: `DeepSeek balance ${s}${info.total}`,
  });
  const detail = pick({
    zh: `赠金 ${s}${info.granted} · 充值 ${s}${info.toppedUp}`,
    ja: `ギフト ${s}${info.granted} · チャージ ${s}${info.toppedUp}`,
    en: `Granted ${s}${info.granted} · Topped up ${s}${info.toppedUp}`,
  });
  const body = info.available
    ? detail
    : pick({
        zh: `余额不足（${detail}）`,
        ja: `残高不足（${detail}）`,
        en: `Insufficient balance (${detail})`,
      });
  return { title, body };
}

export const balanceLoading = () =>
  pick({ zh: '查询中…', ja: '照会中…', en: 'Checking…' });

export const balanceTitle = () =>
  pick({ zh: 'DeepSeek 余额', ja: 'DeepSeek 残高', en: 'DeepSeek balance' });

export const balanceErrorTitle = () =>
  pick({ zh: '查余额失败', ja: '残高照会に失敗しました', en: 'Balance lookup failed' });
