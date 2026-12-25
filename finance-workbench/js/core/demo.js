// 示例数据入口。全部带 demo 标记，不落库；用户一键清除后不再出现。
import { portfolioDemo } from '../demo/portfolio.js';
import { financeDemo } from '../demo/finance.js';
import { goalsDemo } from '../demo/goals.js';
import { researchDemo } from '../demo/research.js';
import { alertsDemo } from '../demo/alerts.js';
import { journalDemo } from '../demo/journal.js';
import { paperDemo } from '../demo/paper.js';

const PARTS = [portfolioDemo, financeDemo, goalsDemo, researchDemo, alertsDemo, journalDemo, paperDemo];

export function demoData() {
  const out = { $docs: {} };
  for (const make of PARTS) {
    try {
      const { $docs, ...rest } = make();
      Object.assign(out, rest);
      Object.assign(out.$docs, $docs);
    } catch (e) {
      console.error('示例数据生成失败', e); // 示例出错不能拖垮用户自己的数据
    }
  }
  return out;
}
