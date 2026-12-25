// 交易费用预设与估算。数值是常见水平的示例，可在「偏好设置」里按自己的券商修改（存在 prefs.fees）。
import { currencyMeta } from './currencies.js';
import { store } from './store.js';

// rate 佣金率，min 最低佣金，stampBuy/stampSell 印花税，other 过户费等按成交额收的规费（买卖都收）
export const FEE_PRESETS = {
  cn: { name: 'A 股', currency: 'CNY', rate: 0.00025, min: 5, stampBuy: 0, stampSell: 0.0005, other: 0.00001 },
  hk: { name: '港股', currency: 'HKD', rate: 0.0003, min: 3, stampBuy: 0.001, stampSell: 0.001, other: 0.0001 },
  us: { name: '美股', currency: 'USD', rate: 0.0003, min: 1, stampBuy: 0, stampSell: 0, other: 0.00001 },
  jp: { name: '日股', currency: 'JPY', rate: 0.0005, min: 50, stampBuy: 0, stampSell: 0, other: 0 },
  crypto: { name: '加密资产', currency: 'USD', rate: 0.001, min: 0, stampBuy: 0, stampSell: 0, other: 0 },
  other: { name: '外汇与商品', currency: 'USD', rate: 0.0001, min: 0, stampBuy: 0, stampSell: 0, other: 0 },
};

export function marketOf(inst) {
  if (!inst) return 'other';
  if (inst.type === 'crypto') return 'crypto';
  if (inst.type === 'fx' || inst.type === 'commodity' || inst.type === 'rate') return 'other';
  return { CNY: 'cn', HKD: 'hk', USD: 'us', JPY: 'jp' }[inst.currency] ?? 'other';
}

export const feePreset = key => ({ ...FEE_PRESETS[key], ...store.getDoc('prefs').fees?.[key] });

/** 单笔费用估算 → {fee, tax}，标的原币。ETF 免印花税和过户费 */
export function estimateFees(inst, side, qty, price, preset = feePreset(marketOf(inst))) {
  const gross = Math.abs(qty * price);
  if (!Number.isFinite(gross) || gross === 0) return { fee: 0, tax: 0 };
  const etf = inst?.type === 'etf' || inst?.type === 'index';
  const dp = currencyMeta(inst?.currency ?? 'CNY').dp;
  const round = x => +x.toFixed(dp);
  return {
    fee: round(Math.max(preset.min, gross * preset.rate) + (etf ? 0 : gross * preset.other)),
    tax: etf ? 0 : round(gross * (side === 'sell' ? preset.stampSell : preset.stampBuy)),
  };
}
