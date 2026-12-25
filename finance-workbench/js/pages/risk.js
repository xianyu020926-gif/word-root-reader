// 风险分析：选一组资产，看波动、VaR、风险来源、相关性、压力情景、因子暴露和流动性。
import { html, useEffect, useMemo } from '../vendor/preact.js';
import { DemoNote, Page, Tabs, useLocal } from '../ui/kit.js';
import { AskAI } from '../ui/ai.js';
import { SCENARIOS, stress } from '../lib/risk.js';
import { measure } from '../lib/risk-page.js';
import { BasketBar, BasketEmpty, useBasket } from './risk/basket.js';
import { Overview, VarView } from './risk/overview.js';
import { Contrib, Corr, contributions } from './risk/structure.js';
import { Stress } from './risk/stress.js';
import { Factors, Liquidity } from './risk/factors.js';
import { WhatIf } from './risk/whatif.js';

const VIEWS = [
  { id: 'overview', label: '概览', view: Overview }, { id: 'var', label: 'VaR', view: VarView }, { id: 'contrib', label: '风险贡献', view: Contrib },
  { id: 'corr', label: '相关性', view: Corr }, { id: 'stress', label: '压力测试', view: Stress }, { id: 'factor', label: '因子暴露', view: Factors },
  { id: 'liquidity', label: '流动性', view: Liquidity }, { id: 'whatif', label: '假设调仓', view: WhatIf },
];

const digest = (b, m) => ({
  说明: '模拟市场的价格和公司都是虚构的；风险按当前权重回看样本期得到', 对象: b.name, 币种: b.base, 总额: b.total, 现金占比: b.cash / b.total, 样本: b.winText, 天数: b.rets[0].length,
  年化波动率: m.vol, Beta: m.beta, 基准: b.benchName, 单日VaR95: m.var95, 单日CVaR95: m.cvar95, 单日VaR99: m.var99, 最大回撤: m.maxDD, 最差一天: m.worstRet, 分散化比率: m.div,
  持仓: contributions(b).map(x => ({ 名称: x.name, 行业: x.sector, 币种: x.currency, 权重: x.weight, 风险占比: x.pct })),
  压力情景: SCENARIOS.map(x => ({ 情景: x.name, 占总额: stress(b.positions, x, { base: b.base }).total / b.total })),
});

export default function Risk({ params }) {
  const b = useBasket();
  const [tab, setTab] = useLocal('risk.tab', 'overview');
  useEffect(() => { if (VIEWS.some(v => v.id === params.tab)) setTab(params.tab); }, [params]);
  const m = useMemo(() => (b.ok ? measure(b.w, { rets: b.rets, bench: b.benchRets, ppy: b.ppy }) : null), [b]);
  const { view: View } = VIEWS.find(v => v.id === tab) ?? VIEWS[0];
  return html`<${Page} title="风险分析" actions=${b.ok && html`<${AskAI} title="风险解读" data=${() => digest(b, m)}
    prompt="根据这份风险数据，说明这个组合最主要的两三个风险来自哪里、在什么情况下会亏得最多、分散是否有效，并列出值得检查的问题。" />`}>
    ${b.kind === 'portfolio' && html`<${DemoNote} names=${['transactions']} />`}
    <${BasketBar} b=${b} />
    ${b.ok ? html`<${Tabs} value=${tab} onChange=${setTab} items=${VIEWS} /><${View} b=${b} m=${m} goTab=${setTab} />` : html`<${BasketEmpty} b=${b} />`}
  <//>`;
}
