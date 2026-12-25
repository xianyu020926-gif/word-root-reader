// 示例数据入口。全部带 demo 标记，不落库；用户一键清除后不再出现。
import { portfolioDemo } from '../demo/portfolio.js';
import { financeDemo } from '../demo/finance.js';
import { researchDemo } from '../demo/research.js';
import { tradingDemo } from '../demo/trading.js';

export function demoData() {
  const out = { $docs: {} };
  for (const part of [portfolioDemo(), financeDemo(), researchDemo(), tradingDemo()]) {
    const { $docs, ...rest } = part;
    Object.assign(out, rest);
    Object.assign(out.$docs, $docs);
  }
  return out;
}
