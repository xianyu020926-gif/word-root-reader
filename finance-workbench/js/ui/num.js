// 带标签的数字输入框：计算类页面到处都要用。小于 min 或非数字时不回调，页面始终拿到有效值。
import { html } from '../vendor/preact.js';
import { Field, NumInput } from './kit.js';

export const Num = ({ label, value, onChange, min = 0, hint, optional, ...rest }) => html`<${Field} label=${label} hint=${hint}>
  <${NumInput} ...${rest} min=${min} value=${value} onChange=${v => ((Number.isFinite(v) && v >= min) || (optional && !Number.isFinite(v))) && onChange(v)} />
<//>`;
