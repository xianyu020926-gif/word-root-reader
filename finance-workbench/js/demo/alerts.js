// 示例：预警与触发记录。目标价按当前模拟价推算，距离看起来自然。
import { sim } from '../core/sim.js';

export function alertsDemo() {
  const now = Date.now();
  const at = (symbol, k) => {
    const dp = sim.instruments.find(i => i.symbol === symbol).dp;
    return +(sim.live(symbol, now).price * k).toFixed(dp);
  };
  const H = 3600000;
  return {
    alerts: [
      { id: 'demo-al1', symbol: 'XLBD', kind: 'price', op: '>=', value: at('XLBD', 1.043), active: true, repeat: false, note: '到前高附近，考虑减仓一半' },
      { id: 'demo-al2', symbol: 'DLJY', kind: 'price', op: '<=', value: at('DLJY', 0.972), active: true, repeat: false, note: '' },
      { id: 'demo-al3', symbol: 'IDX300', kind: 'pct', op: '<=', value: -0.025, active: true, repeat: true, note: '大盘急跌时检查仓位' },
      { id: 'demo-al4', symbol: 'BTC', kind: 'pct', op: '>=', value: 0.06, active: true, repeat: true, note: '' },
      { id: 'demo-al5', symbol: 'LCDC', kind: 'indicator', indicator: 'rsi', op: '<=', value: 25, active: true, repeat: false, note: '超卖后再看基本面' },
      { id: 'demo-al6', symbol: 'HQYH', kind: 'indicator', indicator: 'ma60', op: '<=', value: -0.12, active: false, repeat: false, note: '' },
    ],
    alertlog: [
      { id: 'demo-log1', alertId: 'demo-al4', symbol: 'BTC', text: '比特币 当日涨跌幅高于或等于 6.00%', value: 0.0612, t: now - 74 * H, read: true },
      { id: 'demo-log2', alertId: 'demo-al3', symbol: 'IDX300', text: '沪深 300 模拟 当日涨跌幅低于或等于 −2.50%', value: -0.0253, t: now - 220 * H, read: true },
    ],
  };
}
