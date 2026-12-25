import { html } from '../../vendor/preact.js';
import { Panel, Table } from '../../ui/kit.js';
import { BRACKETS, LABOR_BRACKETS, MONTHLY_BRACKETS, POLICY, SPECIAL_DEDUCTIONS } from '../../lib/tax.js';
import { fmt } from '../../core/format.js';
import { yuan } from './shared.js';

const range = b => (Number.isFinite(b.upTo) ? `${fmt.int(b.from)} 至 ${fmt.int(b.upTo)}` : `超过 ${fmt.int(b.from)}`);
const Rates = ({ rows }) => html`<${Table} rows=${rows} rowKey=${b => b.level} columns=${[{ key: 'level', label: '级数' }, { key: 'r', label: '应纳税所得额（元）', render: range }, { key: 'rate', label: '税率', align: 'r', render: b => fmt.pct(b.rate, 0) }, { key: 'quick', label: '速算扣除', align: 'r', render: b => fmt.int(b.quick) }]} />`;
export function Rules() {
  return html`
    <div class="grid g2"><${Panel} title="综合所得（全年）" sub="工资、劳务、稿酬、特许权合并计算"><${Rates} rows=${BRACKETS} /><//><${Panel} title="年终奖单独计税" sub="奖金除以 12 后查这张表"><${Rates} rows=${MONTHLY_BRACKETS} /><//></div>
    <${Panel} title="劳务报酬预扣率"><${Rates} rows=${LABOR_BRACKETS} /><//>
    <${Panel} title="专项附加扣除标准"><${Table} stack rows=${SPECIAL_DEDUCTIONS} rowKey=${x => x.key} columns=${[{ key: 'name', label: '项目', render: x => html`<strong>${x.name}</strong>` }, { key: 'amount', label: '标准', align: 'r', render: x => `${x.floor ? '最高 ' : ''}${yuan(x.amount)}${x.per === 'month' ? '/月' : '/年'}` }, { key: 'unit', label: '口径' }, { key: 'rule', label: '条件' }, { key: 'source', label: '依据', hideSm: true }]} /><//>
    <${Panel} title="政策依据" sub=${`核对日期 ${POLICY.asOf}`}><${Table} stack rows=${POLICY.sources} rowKey=${x => x.id} columns=${[{ key: 'title', label: '文件' }, { key: 'note', label: '内容' }]} /><//>`;
}
