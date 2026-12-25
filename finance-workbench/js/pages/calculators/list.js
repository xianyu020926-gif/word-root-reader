import { INVEST } from './invest.js';
import { LIFE } from './life.js';

const ORDER = ['储蓄与利率', '投资回报', '交易', '生活与生意'];
export const CALCS = [...LIFE, ...INVEST];
export const GROUPS = ORDER.map(name => ({ name, items: CALCS.filter(c => c.group === name) }));
export const defaults = c => Object.fromEntries(c.fields.map(f => [f.k, typeof f.def === 'function' ? f.def() : f.def]));
