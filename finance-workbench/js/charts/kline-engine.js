// K 线图引擎：数据与布局、主画布和十字光标画布的绘制、画线的增删改。手势在 kline-input.js。
import { INDICATORS } from '../lib/indicators.js';
import { Viewport, PriceScale, fmt, clamp, cleanBars, alignShift, sameBars, sameSeries, floorIndex, extent, heikin, guessDp, valueFormat, bigNumber, decimals, priceTicks, percentTicks, spreadLabels, intervalName, barStep, barText, timeToIndex, indexToTime, timeWeights, pickTicks, tickText, spanText } from './kline-scale.js';
import { shapeOf, hitShape, normalizeDrawings, createDrawing } from './kline-tools.js';
import { OVER, MAIN, Pen, paintCandles, paintLine, paintArea, paintBars, paintDots, paintCloud, paintPrims, isUp } from './kline-draw.js';
import { Theme, withAlpha } from './kline-theme.js';
import { Input } from './kline-input.js';

const registry = new Map(INDICATORS.map((d) => [d.key, d]));
const TAG = 18; // 轴标签高
const EMPTY = [];
const isVolume = (key) => /^vol(ume)?$/i.test(key);
const TONES = { up: 'rise', down: 'fall', mute: 'ink-3', buy: 'c5', sell: 'c2' };
const toneOf = (t) => TONES[t] ?? t ?? 'ink-2';

/** 依次发放分类色，跳过已占用的；八种用完后统一用灰 */
const palette = (taken = EMPTY) => {
  const free = [1, 2, 3, 4, 5, 6, 7, 8].map((k) => `c${k}`).filter((c) => !taken.includes(c));
  return () => free.shift() ?? 'c-rest';
};

export const DEFAULTS = {
  bars: EMPTY, interval: '1d', type: 'candle', overlays: EMPTY, panes: EMPTY, marks: EMPTY, lines: EMPTY, compare: EMPTY,
  log: false, count: undefined, dp: undefined, name: '', volume: true, compact: false, tool: null, magnet: false, drawings: undefined,
  onDrawings: undefined, onToolDone: undefined, onHover: undefined, onTextRequest: undefined,
};

/** 按内容比较；函数一律视为相同，长序列只看首尾，免得每次渲染都触发重画 */
function same(a, b) {
  if (a === b || (typeof a === 'function' && typeof b === 'function')) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return Number.isNaN(a) && Number.isNaN(b);
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    if (a.length > 2000) return same(a[0], b[0]) && same(a[a.length - 1], b[b.length - 1]);
    return a.every((x, i) => same(x, b[i]));
  }
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => same(a[k], b[k]));
}

const signature = (bars) => {
  const b = bars[bars.length - 1];
  return b ? [bars.length, bars[0].t, b.t, b.o, b.h, b.l, b.c, b.v].join('|') : '0';
};

export class KLineChart {
  constructor(host, options = {}) {
    this.host = host;
    host.classList.add('kl-stage');
    host.tabIndex = 0;
    host.setAttribute('role', 'application');
    host.setAttribute('aria-roledescription', 'K 线图');
    const layer = () => host.appendChild(Object.assign(document.createElement('canvas'), { className: 'kl-canvas' }));
    this.pens = [layer(), layer()].map((c) => new Pen(c.getContext('2d')));
    this.hots = host.appendChild(Object.assign(document.createElement('div'), { className: 'kl-hots' }));
    this.theme = new Theme(host, () => this.invalidate(MAIN));

    this.o = { ...DEFAULTS };
    this.w = this.h = 0;
    this.vp = new Viewport(5);
    this.auto = true; // 用户还没动过视口，宽度变化时按 count 重算
    this.scales = new Map(); // 面板 → 纵轴刻度，手动缩放后要记住
    this.share = new Map(); // 面板 → 用户拖出来的高度比例
    this.axisW = 0;
    this.bars = EMPTY;
    this.shown = null;
    this.studies = new Map();
    this.drawings = [];
    this.shapes = new Map();
    this.selected = null; // 选中的画线 id
    this.hovered = null;
    this.draft = null; // 正在拖动的画线
    this.pending = null; // 正在画、还没点完的图形
    this.dragLine = null; // 正在拖动的价格线 {id, price}
    this.cross = null; // 十字光标 {x, y, src} 或 {t, src}
    this.stats = { main: 0, over: 0 };

    this.sizer = new ResizeObserver(([e]) => {
      const { width, height } = e.contentRect;
      const box = e.devicePixelContentBoxSize?.[0];
      const exact = box && Math.abs(box.inlineSize - width * devicePixelRatio) < 2; // 有的环境给的是未缩放的值
      this.resize(width, height, exact ? box.inlineSize : undefined, exact ? box.blockSize : undefined);
    });
    const canvas = this.pens[0].ctx.canvas;
    try {
      this.sizer.observe(canvas, { box: 'device-pixel-content-box' });
    } catch {
      this.sizer.observe(canvas); // 旧版 Safari 不支持设备像素盒
    }
    this.onFonts = () => {
      this.pens.forEach((p) => p.widths.clear());
      this.invalidate(MAIN);
    };
    document.fonts?.addEventListener?.('loadingdone', this.onFonts);
    this.live = host.appendChild(Object.assign(document.createElement('span'), { className: 'kl-sr' }));
    this.live.setAttribute('aria-live', 'polite');
    this.input = new Input(this);
    this.set(options);
  }

  destroy() {
    this.dead = true;
    cancelAnimationFrame(this.raf);
    this.sizer.disconnect();
    this.theme.destroy();
    this.input.destroy();
    document.fonts?.removeEventListener?.('loadingdone', this.onFonts);
    this.host.replaceChildren();
  }

  /* ---------- 选项与数据 ---------- */

  set(next) {
    const prev = this.o;
    const o = (this.o = { ...prev });
    for (const [k, v] of Object.entries(next)) o[k] = v === undefined ? DEFAULTS[k] : v;
    let dirty = 0;
    if ('bars' in next || o.interval !== prev.interval) dirty |= this.#setBars(o, prev);
    const changed = (k) => !same(o[k], prev[k]);
    if (['type', 'log', 'dp', 'volume', 'compact', 'name'].some(changed)) dirty = MAIN;
    if (['overlays', 'panes', 'lines', 'marks', 'compare'].some(changed)) dirty = MAIN;
    if (o.log !== prev.log) this.#main().manual = false;
    if (changed('count') || changed('compact')) {
      this.vp.pad = o.compact ? 2 : 5;
      this.auto = true;
      this.#applyCount();
      dirty = MAIN;
    }
    if (o.type !== prev.type) this.shown = null;
    if (o.tool !== prev.tool) {
      this.pending = null;
      if (o.tool) this.selected = null;
      dirty |= OVER;
    }
    if (o.drawings !== prev.drawings && o.drawings !== this.emitted) {
      this.drawings = normalizeDrawings(o.drawings);
      if (!this.drawings.some((d) => d.id === this.selected)) this.selected = null;
      dirty |= OVER;
    }
    if (dirty & MAIN) this.loose = true;
    if (dirty) this.invalidate(dirty);
  }

  #setBars(o, prev) {
    const bars = cleanBars(o.bars);
    const sig = signature(bars);
    // 页面每秒重渲染一次，行情没动就什么也不用做；签名用来识别原地修改过的末根
    if (o.interval === prev.interval && sig === this.sig && sameBars(bars, this.bars)) return 0;
    const old = this.bars;
    const shift = o.interval === prev.interval ? alignShift(old, bars) : null;
    this.bars = bars;
    this.shown = null;
    this.sig = sig;
    this.studies.clear();
    this.dpAuto = guessDp(bars);
    this.step = barStep(bars, o.interval);
    this.hasVolume = bars.some((b) => b.v > 0);
    const n = bars.length;
    // 只有末根在变时，时间刻度不用重算
    if (!this.weights || shift !== 0 || n !== old.length) {
      this.weights = timeWeights(bars, o.interval);
      this.tickCache = new Map();
    }
    this.host.setAttribute('aria-label', this.summary());
    if (shift === null) {
      this.vp.n = n;
      this.auto = true;
      this.scales.forEach((s) => { s.manual = false; });
      this.#applyCount();
    } else {
      this.vp.update(n, shift);
      this.#applyCount();
      if (!sameSeries(old, bars, shift)) this.scales.forEach((s) => { s.manual = false; }); // 换了标的，旧价格范围作废
    }
    return MAIN;
  }

  /** 画出来的 K 线：平均 K 线要换算，其余直接用原数据 */
  get view() { return (this.shown ??= this.o.type === 'ha' ? heikin(this.bars) : this.bars); }
  get dp() { return this.o.dp ?? this.dpAuto ?? 2; }

  summary() {
    const { bars, o } = this;
    if (!bars.length) return `${o.name} K 线图，暂无数据`.trim();
    const b = bars[bars.length - 1], p = bars[bars.length - 2];
    const chg = p ? `，较前一根 ${fmt.spct(b.c / p.c - 1)}` : '';
    return `${o.name} ${intervalName(o.interval)}，${barText(bars[0].t, o.interval)} 至 ${barText(b.t, o.interval)}，共 ${bars.length} 根，最新 ${fmt.num(b.c, this.dp)}${chg}`.trim();
  }

  #applyCount() {
    const { vp, o } = this;
    if (!this.auto || !(vp.w > 0)) return;
    // 没指定根数时，窄屏上每根至少留 5 像素
    const want = o.count ?? Math.min(120, vp.w / 5);
    vp.setCount(Math.min(want, Math.max(vp.n, 20)), 26);
  }

  #main() { return this.#scale('main'); }
  #scale(id) {
    if (!this.scales.has(id)) this.scales.set(id, new PriceScale());
    return this.scales.get(id);
  }

  /** 指标结果按参数缓存，K 线一变整体作废 */
  #study({ key, params }) {
    const def = registry.get(key);
    if (!def) return null;
    const full = { ...Object.fromEntries((def.params ?? []).map((p) => [p.key, p.def])), ...params };
    const id = key + JSON.stringify(full);
    if (!this.studies.has(id)) {
      if (this.studies.size > 40) this.studies.clear();
      const out = def.calc(this.bars, full);
      // 成对的 cloud 线合成一条云带，ahead 是末根之后的延伸
      const lines = out.lines.flatMap((l, i, all) => {
        if (l.style !== 'cloud') return [l];
        const k = all.findIndex((x) => x.key === l.pair);
        return k > i ? [{ ...l, values: [...l.values, ...(l.ahead ?? [])], values2: [...all[k].values, ...(all[k].ahead ?? [])] }] : [];
      });
      this.studies.set(id, { ...out, def, params: full, lines });
    }
    return this.studies.get(id);
  }

  /* ---------- 尺寸与调度 ---------- */

  resize(w, h, dw = Math.round(w * devicePixelRatio), dh = Math.round(h * devicePixelRatio)) {
    if (this.dead) return;
    this.dpr = devicePixelRatio;
    this.w = w;
    this.h = h;
    for (const { ctx: { canvas } } of this.pens) {
      canvas.width = dw;
      canvas.height = dh;
    }
    this.loose = true;
    this.dirty = MAIN;
    this.flush(); // 画布改尺寸会清空，当场重画才不会闪
  }

  invalidate(level) {
    this.dirty |= level;
    if (!this.raf && !this.dead) this.raf = requestAnimationFrame(() => this.flush());
  }

  flush() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    if (this.dead || this.w < 40 || this.h < 40) return;
    if (this.dpr !== devicePixelRatio) {
      this.resize(this.w, this.h);
      return;
    }
    const { dirty } = this;
    this.dirty = 0;
    if (dirty & MAIN) {
      this.frame = this.#layout();
      this.#paintMain(this.pens[0], this.frame);
      this.#placeHots(this.frame);
      this.stats.main++;
      this.o.onView?.({ pinned: this.vp.pinned || !this.bars.length, plotW: this.frame.plotW, mainH: this.frame.panes[0].bottom });
    }
    this.#paintOver(this.pens[1], this.frame);
    this.stats.over++;
    this.#report();
  }

  /* ---------- 布局 ---------- */

  /** 价格轴宽度取决于刻度文字，文字又取决于画面范围，所以要试排几次 */
  #layout() {
    let f;
    for (let pass = 0; pass < 3; pass++) {
      f = this.#arrange();
      const need = Math.ceil(f.need / 4) * 4;
      if (need === this.axisW || (need < this.axisW && !this.loose)) break;
      this.axisW = need;
    }
    this.loose = false; // 平移、缩放中轴只加宽不收窄，免得来回抖
    return f;
  }

  #arrange() {
    const { w, h, o, vp } = this;
    const axisH = o.compact ? 20 : 26;
    const plotW = Math.max(20, w - this.axisW), plotH = h - axisH;
    if (vp.w !== plotW) {
      vp.w = plotW;
      if (this.auto) this.#applyCount();
      else vp.clamp();
    }
    const [i0, i1] = vp.range();
    // 窄屏上图例用小一号的字、短一些的写法，尽量排进一行
    const legend = plotW < 380 ? { tight: true, size: 12, row: 17, gap: 8, key: 7, pad: 10 } : { size: 13, row: 19, gap: 11, key: 9, pad: 13 };
    const f = { w, h, plotW, plotH, axisH, i0, i1, legend, need: 0 };
    f.panes = this.#split(plotH);
    const pen = this.pens[0];
    pen.family = this.theme.font;
    for (const pane of f.panes) {
      if (pane.id === 'main') this.#fillMain(pen, f, pane);
      else this.#fillSub(pen, f, pane);
      f.need = Math.max(f.need, ...[...pane.ticks, ...pane.tags].map((t) => pen.textWidth(t.text, 12, 500) + 13));
    }
    f.ticks = this.#timeTicks(f);
    return f;
  }

  #split(plotH) {
    const { o } = this;
    const subs = [];
    const add = (id, spec) => {
      const n = subs.filter((p) => p.key === id).length;
      subs.push({ id: n ? `${id}#${n}` : id, key: id, spec });
    };
    // 没有数据时不留空面板；没有成交量的品种不出成交量面板
    const wanted = this.bars.length ? (o.panes ?? EMPTY).filter((p) => (isVolume(p.key) ? this.hasVolume : registry.has(p.key))) : EMPTY;
    if (o.volume && !o.compact && this.hasVolume && !wanted.some((p) => isVolume(p.key))) add('vol', {});
    wanted.forEach((p) => add(isVolume(p.key) ? 'vol' : p.key, p));

    const custom = subs.some((p) => this.share.has(p.id));
    const auto = clamp(plotH * 0.18, 48, 116) / plotH;
    const parts = subs.map((p) => (this.share.get(p.id) ?? auto) * plotH);
    const room = plotH - Math.max(plotH * (custom ? 0.25 : 0.44), 80);
    const sum = parts.reduce((a, b) => a + b, 0);
    const k = sum > room ? Math.max(0, room) / sum : 1;
    let y = plotH;
    const panes = subs.map((p, i) => ({ ...p, h: Math.round(parts[i] * k) }));
    for (const p of [...panes].reverse()) {
      p.bottom = y;
      y -= p.h;
      p.top = y;
    }
    return [{ id: 'main', key: 'main', top: 0, bottom: y, h: y }, ...panes].map((p) => ({ ...p, scale: this.#scale(p.id), ticks: [], tags: [], items: [] }));
  }

  /** 图例：每项占固定宽度，数值跳动时后面的不跟着挪 */
  #flow(pen, items, { plotW, legend: L }) {
    let x = 0, row = 0;
    for (const it of items) {
      it.nameW = it.name ? pen.textWidth(it.name, L.size) + (it.text ? 4 : 0) : 0;
      it.w = (it.color ? L.pad : 0) + it.nameW + (it.slot ?? 0);
      if (x > 0 && (it.br || x + it.w > plotW - 14)) {
        x = 0;
        row++;
      }
      [it.x, it.row] = [x, row];
      x += it.w + L.gap;
    }
    return items.length ? row + 1 : 0;
  }

  #fillMain(pen, f, pane) {
    const { o, vp, view, bars, dp } = this;
    const { i0, i1 } = f;
    const s = pane.scale;
    const lineType = o.type === 'line' || o.type === 'area';
    const get = (k) => { // 只看可见的一段
      let lo = Infinity, hi = -Infinity;
      for (let i = i0; i <= i1; i++) {
        const b = view[i];
        const [a, c] = k ? [b[k], b[k]] : [b.l, b.h];
        if (a < lo) lo = a;
        if (c > hi) hi = c;
      }
      return lo <= hi ? [lo, hi] : null;
    };
    const core = get(lineType ? 'c' : null);
    s.log = !!o.log && !!core && core[0] > 0;

    // 叠加指标
    const cmp = o.compare ?? EMPTY;
    const taken = cmp.map((c) => String(c.color ?? '').replace(/^var\(--|\)$/g, '')); // 对比序列占用的颜色让开
    pane.studies = this.#studies(o.overlays, palette(taken));

    // 对比：各自以画面第一根为 0%，换算成主图的等价价格来画
    pane.base = NaN;
    pane.compare = [];
    if (cmp.length && core) {
      const from = vp.inside()[0];
      for (let i = from; i <= i1 && !(pane.base > 0); i++) pane.base = bars[i].c;
      pane.compare = cmp.map((c, k) => {
        const raw = this.#aligned(c.points);
        let b = NaN;
        for (let i = from; i <= i1 && !(b > 0); i++) b = raw[i];
        const values = [];
        for (let i = Math.max(0, i0 - 1); i <= Math.min(bars.length - 1, i1 + 1); i++) values[i] = (raw[i] / b) * pane.base;
        return { name: c.name, color: c.color ?? `c${(k % 8) + 1}`, values };
      });
    }
    const percent = (pane.percent = pane.base > 0);
    const show = percent ? (p) => fmt.spct(p / pane.base - 1) : (p) => fmt.num(p, dp);
    pane.show = show;

    // 范围
    let [lo, hi] = core ?? [NaN, NaN];
    if (core) {
      const room = (hi - lo || hi * 0.01) * 0.4; // 远离价格的长均线最多把范围撑大四成
      const widen = (r, limit) => {
        if (!r) return;
        lo = Math.min(lo, Math.max(r[0], core[0] - limit));
        hi = Math.max(hi, Math.min(r[1], core[1] + limit));
      };
      pane.studies.forEach((st) => st.lines.forEach((l) => {
        widen(extent(l.values, i0, i1), room);
        if (l.values2) widen(extent(l.values2, i0, i1), room);
      }));
      pane.compare.forEach((c) => widen(extent(c.values, i0, i1), Infinity));
      for (const l of o.lines ?? EMPTY) if (l.price >= core[0] - room && l.price <= core[1] + room) widen([l.price, l.price], room);
      if (s.log) lo = Math.max(lo, core[0] * 0.2);
    }

    // 图例
    const ref = core ? [show(lo), show(hi)] : ['0'];
    const widest = (texts) => Math.max(...texts.map((t) => pen.textWidth(t, f.legend.size)));
    const slot = widest(ref);
    if (!o.compact && bars.length) {
      const priceSlot = widest((core ?? [0]).map((v) => fmt.num(v, dp)));
      const cell = (name, k, br) => ({ name, br, slot: priceSlot, text: (i) => fmt.num(view[i][k], dp), tone: () => 'ink' });
      const move = (i) => bars[i].c - (bars[i - 1]?.c ?? bars[i].o);
      const tone = (i) => (move(i) > 0 ? 'rise' : move(i) < 0 ? 'fall' : 'ink-2');
      let most = 0;
      for (let i = i0; i <= i1; i++) most = Math.max(most, Math.abs(move(i)) || 0);
      const change = [
        { slot: widest([fmt.signed(-most, dp)]), text: (i) => fmt.signed(move(i), dp), tone },
        { slot: widest(['+00.00%']), text: (i) => fmt.spct(move(i) / (bars[i].c - move(i))), tone },
      ];
      if (o.type === 'ha') pane.items.push({ name: '平均 K 线' });
      if (f.legend.tight) pane.items.push(cell('收', 'c'), ...change, cell('开', 'o', true), cell('高', 'h'), cell('低', 'l'));
      else pane.items.push(cell('开', 'o'), cell('高', 'h'), cell('低', 'l'), cell('收', 'c'), ...change);
      const second = [];
      if (percent) {
        if (o.name) second.push({ name: o.name, color: lineType ? 'ink' : 'ink-3', slot, text: (i) => show(bars[i].c), tone: () => 'ink' });
        pane.compare.forEach((c) => second.push({ name: c.name, color: c.color, slot, text: (i) => show(c.values[i]), tone: () => 'ink' }));
      }
      second.push(...this.#studyItems(pen, f, pane.studies, (v) => (percent ? show(v) : fmt.num(v, dp))));
      if (second.length) second[0].br = true;
      pane.items.push(...second);
    }
    pane.rows = this.#flow(pen, pane.items, f);
    pane.head = pane.rows ? Math.min(pane.rows * f.legend.row + 6, pane.h * 0.4) : 0;

    // 买卖点画在 K 线外侧，给它们留出位置
    pane.marks = this.#marks(i0, i1);
    const air = o.compact ? 6 : 12;
    s.top = pane.top + pane.head + air + (pane.marks.some((m) => m.side < 0) ? 20 : 0);
    s.bottom = pane.bottom - air - (pane.marks.some((m) => m.side > 0) ? 20 : 0);
    if (s.bottom - s.top < 20) [s.top, s.bottom] = [pane.top + 4, pane.bottom - 4];
    if (!s.manual) s.fit(lo, hi);

    const gap = o.compact ? 34 : 38;
    const [y0, y1] = [pane.bottom - 9, pane.top + pane.head + 5];
    pane.ticks = !core ? [] : percent
      ? percentTicks(s, gap, pane.base, y0, y1).map((t) => ({ y: s.y(t.p), text: fmt.spct(t.r, 1) }))
      : priceTicks(s, gap, dp, y0, y1).map((p) => ({ y: s.y(p), text: fmt.num(p, dp) }));
    if (core) this.#axisTags(f, pane);
  }

  /** 价格轴上的实底标签：最新价、价格线、对比序列末值 */
  #axisTags(f, pane) {
    const { o, bars, theme } = this;
    const s = pane.scale;
    const inside = (y) => y >= pane.top && y <= pane.bottom;
    const n = bars.length;
    const last = bars[n - 1], prev = bars[n - 2];
    if (Number.isFinite(last?.c)) {
      const y = s.y(last.c);
      const tone = last.c > (prev?.c ?? last.o) ? 'rise' : last.c < (prev?.c ?? last.o) ? 'fall' : 'ink-3';
      if (inside(y)) pane.tags.push({ y, text: pane.show(last.c), bg: theme.get(tone), last: true });
    }
    for (const c of pane.compare) {
      const v = c.values.findLast?.((x) => Number.isFinite(x));
      if (Number.isFinite(v) && inside(s.y(v))) pane.tags.push({ y: s.y(v), text: pane.show(v), bg: theme.get(c.color) });
    }
    const lines = (o.lines ?? EMPTY).map((l, k) => ({ l, id: l.id ?? k }))
      .filter(({ l, id }) => Number.isFinite(l.price) && !(s.log && l.price <= 0) && this.dragLine?.id !== id)
      .sort((a, b) => b.l.price - a.l.price); // 贴在同一边的也按价格高低排
    for (const { l, id } of lines) {
      const y = s.y(l.price);
      // 越界的价格线贴边显示，加箭头指出方向
      const off = y < pane.top + pane.head ? '↑' : y > pane.bottom ? '↓' : '';
      pane.tags.push({ y: clamp(y, pane.top + pane.head + 10, pane.bottom - 10), text: pane.show(l.price), bg: theme.get(toneOf(l.tone)), line: l, id, lineY: off ? null : y, off });
    }
    const top = pane.top + (lines.length ? pane.head : 0); // 名称牌不压到图例上
    const ys = spreadLabels(pane.tags.map((t) => t.y), TAG + 1, top + TAG / 2, pane.bottom - TAG / 2 - 1);
    pane.tags.forEach((t, i) => {
      t.at = ys[i];
      if (!t.line) return;
      const drag = typeof t.line.onDrag === 'function';
      const text = `${t.off}${t.line.label ?? ''}`;
      const w = (text ? this.pens[0].textWidth(text, 12) + 12 : 6) + (drag ? 11 : 0);
      if (text || drag) t.name = { text, drag, x: 6, y: ys[i] - TAG / 2, w, h: TAG }; // 放在左端，免得盖住最新的 K 线
    });
  }

  #fillSub(pen, f, pane) {
    const { bars } = this;
    const { i0, i1 } = f;
    const { tight } = f.legend;
    const s = pane.scale;
    const compact = this.o.compact;
    const nextColor = palette();
    s.log = false;
    s.bottom = pane.bottom - 4;
    let range, format;

    if (pane.key === 'vol') {
      const values = bars.map((b) => b.v);
      const periods = Object.values({ n1: 5, n2: 10, ...pane.spec.params }).filter((n) => n > 0);
      const st = this.#volumeAverages(values, periods);
      pane.studies = [{ lines: [
        { name: tight ? '量' : '成交量', values, style: 'hist', byBar: true, bare: true },
        ...st.map((l) => ({ ...l, style: 'line', color: nextColor() })),
      ] }];
      const top = extent(values, i0, i1)?.[1] || 1;
      range = [0, top];
      s.bottom = pane.bottom;
      format = (v) => bigNumber(v, false, tight ? 1 : 2);
    } else {
      pane.studies = this.#studies([pane.spec], nextColor);
      const st = pane.studies[0];
      let lo = Infinity, hi = -Infinity;
      const widen = (r) => { if (r) [lo, hi] = [Math.min(lo, r[0]), Math.max(hi, r[1])]; };
      for (const l of st?.lines ?? EMPTY) {
        widen(extent(l.values, i0, i1));
        if (l.values2) widen(extent(l.values2, i0, i1));
        if (l.style === 'hist') widen([0, 0]);
      }
      if (st?.range?.length === 2) widen(st.range);
      range = lo <= hi ? [lo, hi] : [0, 1];
      format = valueFormat(...range, tight);
      if (!st) pane.items.push({ name: `没有「${pane.key}」这个指标` });
    }
    pane.show = format;
    pane.items.push(...(compact ? [] : this.#studyItems(pen, f, pane.studies, format, true)));
    pane.rows = this.#flow(pen, pane.items, f);
    pane.head = compact ? 4 : Math.min(pane.rows, pane.h > 90 ? 2 : 1) * f.legend.row + 3;
    s.top = pane.top + pane.head;
    if (!s.manual) s.fit(...range);

    const y0 = pane.bottom - 9, y1 = pane.top + pane.head + 2;
    const levels = pane.studies[0]?.levels ?? [];
    pane.levels = levels.map((v) => s.y(v)).filter((y) => y > pane.top && y < pane.bottom);
    // 有参考线的指标（如 RSI 30/70）直接拿参考线当刻度，挤不下时留最外面两条
    let ticks = levels.filter((v) => s.y(v) <= y0 && s.y(v) >= y1);
    if (ticks.length < 2) ticks = priceTicks(s, Math.max(24, (y0 - y1) / 2.6), 6, y0, y1);
    else if (Math.abs(s.y(ticks[0]) - s.y(ticks[1])) < 15) ticks = [ticks[0], ticks.at(-1)];
    const dp = Math.min(6, Math.max(...ticks.map(decimals), 0));
    const big = Math.max(...range.map(Math.abs)) >= 1e4;
    pane.ticks = ticks.map((v) => ({ y: s.y(v), text: big ? bigNumber(v, true) : fmt.num(v, dp) }));
  }

  #volumeAverages(values, periods) {
    const id = `vol${periods.join()}`;
    if (!this.studies.has(id)) {
      this.studies.set(id, periods.map((n) => {
        let sum = 0;
        return { name: `MA${n}`, values: values.map((v, i) => {
          sum += (v || 0) - (i >= n ? values[i - n] || 0 : 0);
          return i >= n - 1 ? sum / n : NaN;
        }) };
      }));
    }
    return this.studies.get(id);
  }

  /** 解析指标并给每条线分配颜色 */
  #studies(specs, nextColor) {
    return (specs ?? EMPTY).map((spec) => {
      const st = this.#study(spec);
      if (!st) return null;
      const lines = st.lines.map((l) => ({
        ...l, color: l.color ?? TONES[l.tone] ?? (l.sign || l.updown || l.style === 'cloud' ? null : spec.color ?? nextColor()),
      }));
      return { ...st, lines };
    }).filter(Boolean);
  }

  #studyItems(pen, { i0, i1, legend }, studies, format, titled) {
    return studies.flatMap((st) => {
      const items = [];
      const lines = st.lines.filter((l) => l.style !== 'cloud' && l.name !== '');
      const title = st.def?.name.split(' ')[0] ?? '';
      const args = legend.tight ? [] : Object.values(st.params ?? {});
      // 线名里已经带着指标名（如 MA5、RSI12）就不再重复标题；窄屏上只要有一条同名就省掉
      const named = (l) => l.name.startsWith(title) && (legend.tight || /\d$/.test(l.name));
      if (st.def && (titled || lines.length > 1) && !(legend.tight ? lines.some(named) : lines.every(named))) {
        items.push({ name: args.length ? `${title}(${args.join(',')})` : title });
      }
      for (const l of lines) {
        const r = extent(l.values, i0, i1) ?? [0, 0];
        items.push({
          name: l.name, color: l.bare ? null : l.color ?? null,
          slot: Math.max(...r.map((v) => pen.textWidth(format(v), legend.size))),
          text: (i) => format(l.values[i]),
          tone: l.sign ? (i) => (l.values[i] > 0 ? 'rise' : l.values[i] < 0 ? 'fall' : 'ink') : () => 'ink',
        });
      }
      return items;
    });
  }

  /** 把对比序列按时间贴到每根 K 线上，缺的日子沿用前值 */
  #aligned(points) {
    const key = points ?? EMPTY;
    this.alignCache ??= new WeakMap();
    const hit = this.alignCache.get(key);
    if (hit?.bars === this.bars) return hit.values;
    const values = this.bars.map((b) => {
      const i = floorIndex(key, b.t);
      return i >= 0 ? key[i].v : NaN;
    });
    this.alignCache.set(key, { bars: this.bars, values });
    return values;
  }

  #marks(i0, i1) {
    const { bars, o } = this;
    const groups = new Map();
    for (const m of o.marks ?? EMPTY) {
      const i = timeToIndex(bars, m.t, o.interval, this.step);
      if (!(i >= i0 && i <= i1)) continue;
      const side = m.kind === 'buy' ? 1 : -1;
      const key = `${i}|${m.kind}`;
      if (!groups.has(key)) groups.set(key, { i, side, kind: m.kind, list: [] });
      groups.get(key).list.push(m);
    }
    return [...groups.values()].sort((a, b) => a.i - b.i);
  }

  #timeTicks(f) {
    const { vp, bars, o } = this;
    if (!bars.length) return [];
    const gap = Math.max(1, Math.ceil((f.legend.tight ? 66 : 80) / vp.spacing));
    if (!this.tickCache.has(gap)) {
      if (this.tickCache.size > 60) this.tickCache.clear();
      this.tickCache.set(gap, pickTicks(this.weights, gap));
    }
    const seen = this.tickCache.get(gap).filter((i) => vp.x(i) > 14 && vp.x(i) < f.plotW - 14);
    const hasYear = seen.some((i) => this.weights[i] >= 60);
    return seen.map((i, k) => ({ i, x: vp.x(i), ...tickText(bars[i].t, this.weights[i], o.interval, k === 0 && !hasYear) }));
  }

  /* ---------- 主画布 ---------- */

  #paintMain(pen, f) {
    const { theme } = this;
    pen.begin(f.w, f.h, this.theme);
    const rule = theme.get('rule'), faint = theme.get('rule-2'), dim = theme.get('ink-3');
    for (const p of f.panes) p.ticks.forEach((t) => pen.hline(0, f.plotW, t.y, faint));
    for (const t of f.ticks) pen.vline(t.x, 0, f.plotH, faint);

    for (const p of f.panes) {
      pen.clip(0, p.top, f.plotW, p.h, () => (p.id === 'main' ? this.#paintPrice(pen, f, p) : this.#paintSub(pen, f, p)));
    }

    f.panes.slice(1).forEach((p) => pen.hline(0, f.w, p.top, rule));
    pen.vline(f.plotW, 0, f.plotH, rule);
    pen.hline(0, f.w, f.plotH, rule);
    for (const p of f.panes) {
      for (const t of p.ticks) {
        if (!p.tags.some((g) => Math.abs(g.at - t.y) < 15)) pen.text(t.text, f.plotW + 6, t.y, { color: dim });
      }
    }
    this.#paintTimeAxis(pen, f);
    this.#paintTags(pen, f, f.panes[0]);

    if (!this.bars.length) pen.text('暂无 K 线数据', f.plotW / 2, f.plotH / 2, { size: 14, color: dim, align: 'center' });
  }

  #paintTimeAxis(pen, f) {
    const { theme } = this;
    const y = f.plotH + f.axisH / 2;
    let edge = 0;
    for (const t of f.ticks) {
      const style = t.major ? { weight: 600, color: theme.get('ink-2') } : { color: theme.get('ink-3') };
      const w = pen.textWidth(t.text, 12, style.weight);
      const x = clamp(t.x - w / 2, 2, f.plotW - w);
      if (x < edge) continue;
      t.box = [x, x + w];
      pen.text(t.text, x, y, style);
      edge = x + w + 10;
    }
  }

  #paintPrice(pen, f, pane) {
    const { o, vp, view, theme } = this;
    const s = pane.scale;
    const c = { bars: view, i0: f.i0, i1: f.i1, vp, scale: s, rise: theme.get('rise'), fall: theme.get('fall') };
    const wide = { i0: Math.max(0, f.i0 - 1), i1: Math.min(view.length - 1, f.i1 + 1), vp, scale: s };
    pane.studies.forEach((st) => this.#paintClouds(pen, st, wide));

    if (o.type === 'line' || o.type === 'area') {
      const closes = view.map((b) => b.c);
      const color = theme.get(pane.compare.length ? 'ink' : 'teal'); // 对比时主线用墨色，和第一条对比线分开
      if (o.type === 'area') paintArea(pen, closes, wide, { color, floor: pane.bottom });
      paintLine(pen, closes, wide, { color, width: 1.75 });
    } else paintCandles(pen, c, o.type);

    for (const t of pane.tags) {
      if (t.last) pen.hline(0, f.plotW, t.y, withAlpha(t.bg, 0.75), { dash: [2, 3] });
      else if (t.line && t.lineY != null) pen.hline(0, f.plotW, t.lineY, t.bg, { dash: [6, 4] });
    }
    pane.studies.forEach((st) => this.#paintStudy(pen, st, wide));
    pane.compare.forEach((k) => paintLine(pen, k.values, wide, { color: theme.get(k.color), width: 1.75 }));
    if (!o.compact) this.#paintExtremes(pen, f, pane);
    this.#paintMarks(pen, pane);
  }

  #paintClouds(pen, st, c) {
    const { theme, vp } = this;
    for (const l of st.lines) {
      if (l.style !== 'cloud') continue;
      const i1 = Math.min(l.values.length - 1, Math.ceil(vp.right));
      paintCloud(pen, l.values, l.values2, { ...c, i1 }, { above: withAlpha(theme.get('rise'), 0.12), below: withAlpha(theme.get('fall'), 0.12) });
    }
  }

  #paintStudy(pen, st, c) {
    const { theme, view } = this;
    const [rise, fall] = [theme.get('rise'), theme.get('fall')];
    for (const l of st.lines) {
      const color = l.color ? theme.get(l.color) : theme.get('ink-3');
      if (l.style === 'cloud') continue;
      if (l.style === 'hist') {
        const bySign = (i, v) => (v >= 0 ? rise : fall);
        const byBar = (i) => (isUp(view, i) ? rise : fall);
        const colorAt = l.sign ? bySign : l.byBar || l.updown ? byBar : () => color;
        paintBars(pen, l.values, c, { colorAt, ratio: l.byBar ? 1 : 0.6 });
      } else if (l.style === 'dots') paintDots(pen, l.values, c, { colorAt: () => color });
      else paintLine(pen, l.values, c, { color });
    }
  }

  #paintSub(pen, f, pane) {
    const { theme, vp } = this;
    const c = { i0: Math.max(0, f.i0 - 1), i1: Math.min(this.bars.length - 1, f.i1 + 1), vp, scale: pane.scale };
    pane.levels.forEach((y) => pen.hline(0, f.plotW, y, theme.get('rule'), { dash: [4, 3] }));
    pane.studies.forEach((st) => {
      this.#paintClouds(pen, st, c);
      if (st.lines.some((l) => l.style === 'hist' && !l.byBar)) pen.hline(0, f.plotW, pane.scale.y(0), theme.get('rule'));
      this.#paintStudy(pen, st, c);
    });
  }

  /** 画面内最高、最低价的引线标注 */
  #paintExtremes(pen, f, pane) {
    const { vp, view, theme, o } = this;
    const s = pane.scale;
    const [a, b] = vp.inside();
    if (b - a < 2) return;
    const lineType = o.type === 'line' || o.type === 'area';
    const [hk, lk] = lineType ? ['c', 'c'] : ['h', 'l'];
    let hi = -1, lo = -1;
    for (let i = a; i <= b; i++) {
      if (view[i][hk] > (view[hi]?.[hk] ?? -Infinity)) hi = i;
      if (view[i][lk] < (view[lo]?.[lk] ?? Infinity)) lo = i;
    }
    if (hi < 0 || hi === lo) return;
    for (const [i, k, side] of [[hi, hk, -1], [lo, lk, 1]]) {
      const x = vp.x(i), y = s.y(view[i][k]);
      const text = pane.show(view[i][k]);
      const w = 19 + pen.textWidth(text, 12);
      // 朝空的一侧引线；放不下，或两侧都被买卖点、价格线名称占着就不标，免得叠在一起或被裁掉
      const free = (d) => (d < 0 ? x - w > 0 : x + w < f.plotW)
        && !pane.marks.some((m) => m.side === side && (vp.x(m.i) - x) * d > 0 && (vp.x(m.i) - x) * d < w + 12)
        && !pane.tags.some(({ name: t }) => t && y > t.y - 8 && y < t.y + t.h + 8 && (d < 0 ? x - w < t.x + t.w + 4 : x < t.x + t.w));
      const d = [x > f.plotW / 2 ? -1 : 1, x > f.plotW / 2 ? 1 : -1].find(free);
      if (!d) continue;
      pen.hline(Math.min(x + d * 3, x + d * 15), Math.max(x + d * 3, x + d * 15), y, theme.get('ink-3'));
      pen.text(text, x + d * 19, y, { color: theme.get('ink-2'), align: d < 0 ? 'right' : 'left', halo: withAlpha(theme.get('bg'), 0.85) });
    }
  }

  /** 买卖点：带字母的小标签指向 K 线，太密时收成三角 */
  #paintMarks(pen, pane) {
    const { vp, view, theme } = this;
    const { ctx } = pen;
    const s = pane.scale;
    const rowOf = (kind) => pane.marks.filter((m) => m.kind === kind);
    for (const kind of ['buy', 'sell', 'note']) {
      const row = rowOf(kind);
      const color = theme.get(kind === 'note' ? 'ink-2' : toneOf(kind));
      row.forEach((m, k) => {
        const x = Math.round(vp.x(m.i));
        const crowded = [row[k - 1], row[k + 1]].some((q) => q && Math.abs(vp.x(q.i) - x) < 18) || vp.spacing < 3;
        const d = m.side;
        const y = s.y(d > 0 ? view[m.i].l : view[m.i].h) + d * 5;
        m.x = x;
        m.y = y;
        ctx.fillStyle = color;
        ctx.beginPath();
        if (kind === 'note') {
          ctx.arc(x, y + d * 4, 3.5, 0, Math.PI * 2);
          ctx.fill();
          return;
        }
        const t = crowded ? 4 : 3.5;
        ctx.moveTo(x, y);
        ctx.lineTo(x - t, y + d * (crowded ? 7 : 4.5));
        ctx.lineTo(x + t, y + d * (crowded ? 7 : 4.5));
        ctx.closePath();
        ctx.fill();
        if (crowded) return;
        const label = (kind === 'buy' ? 'B' : 'S') + (m.list.length > 1 ? m.list.length : '');
        const w = Math.max(15, pen.textWidth(label, 11, 600) + 7);
        const cy = y + d * 11.5;
        pen.rect(x - w / 2, cy - 7.5, w, 15, color, { r: 2 });
        pen.text(label, x, cy, { size: 11, weight: 600, align: 'center', color: pen.inkOn(color) });
      });
    }
  }

  #paintTags(pen, f, pane) {
    f.grips = [];
    for (const t of pane.tags) {
      pen.tag(t.text, f.plotW + 1, t.at, { w: f.w - f.plotW - 1, h: TAG, bg: t.bg, pad: 5, r: 0 });
      if (t.name) this.#paintLineTag(pen, f, t);
    }
  }

  /** 价格线的名称牌；可拖动的带抓手 */
  #paintLineTag(pen, f, { name, line, id, at, lineY, bg }) {
    const { theme } = this;
    const { text, drag, x, y, w, h } = name;
    pen.rect(x, y, w, h, withAlpha(theme.get('raised'), 0.94), { r: 2, border: bg });
    if (text) pen.text(text, x + 6, at, { color: theme.get('ink') });
    if (!drag) return;
    for (const dx of [-9, -5.5]) for (const dy of [-4, 0, 4]) pen.rect(x + w + dx - 0.75, at + dy - 0.75, 1.5, 1.5, theme.get('ink-3'));
    f.grips.push({ id, line, x, y, w, h, lineY });
  }

  /** 触屏上能直接拖的区域要关掉页面滚动，用透明元素盖住这些位置 */
  #placeHots(f) {
    const wanted = [
      ...f.panes.slice(1).map((p) => ['kl-hot sep', f.plotW / 2 - 32, p.top - 12, 64, 24]),
      ...f.grips.map((g) => ['kl-hot', g.x - 6, g.y - 11, g.w + 12, g.h + 22]),
    ];
    const { hots } = this;
    while (hots.children.length < wanted.length) hots.append(document.createElement('i'));
    while (hots.children.length > wanted.length) hots.lastChild.remove();
    wanted.forEach(([name, ...rect], i) => {
      const el = hots.children[i];
      const css = ['left', 'top', 'width', 'height'].map((k, j) => `${k}:${Math.round(rect[j])}px`).join(';');
      if (el.className !== name) el.className = name;
      if (el.kl !== css) el.style.cssText = el.kl = css;
    });
  }

  /* ---------- 光标画布 ---------- */

  #paintOver(pen, f, still = false) {
    const { theme } = this;
    pen.begin(f.w, f.h, this.theme);
    this.at = null;
    if (!this.bars.length) return;
    const at = still ? null : this.crossAt(f);
    this.#paintDrawings(pen, f, still);
    if (this.dragLine && !still) this.#paintDragLine(pen, f);
    if (this.sepAt && !still) pen.hline(0, f.w, f.panes[this.sepAt]?.top ?? 0, theme.get('teal'), { lw: 2 });
    if (at) this.#paintCross(pen, f, at);
    this.#paintLegends(pen, f, clamp(at ? at.i : this.bars.length - 1, 0, this.bars.length - 1));
    if (at) this.#paintMarkTip(pen, f, at);
    this.at = at;
  }

  /** 十字光标此刻落在哪根、哪个面板 */
  crossAt(f = this.frame) {
    const { cross: c, vp, bars, o } = this;
    if (!c || !f || !bars.length) return null;
    const byTime = c.t != null;
    const i = byTime ? timeToIndex(bars, c.t, o.interval, this.step) : clamp(Math.round(vp.index(c.x)), 0, Math.max(bars.length - 1, Math.floor(vp.right)));
    const x = vp.x(i);
    if (byTime && (i < 0 || i > bars.length - 1 || x < 0 || x > f.plotW)) return null;
    if (c.src === 'api') return { i, x, y: null, pane: null };
    const b = this.view[Math.min(i, bars.length - 1)];
    const main = f.panes[0];
    // 键盘和小图里横线贴着收盘价走
    const y = c.src === 'key' || o.compact ? main.scale.y(b.c) : c.y;
    return { i, x, y, pane: f.panes.find((p) => y >= p.top && y < p.bottom) ?? null };
  }

  #paintCross(pen, f, at) {
    const { theme, bars, o } = this;
    const line = theme.get('ink-3');
    const dash = [4, 3];
    pen.vline(at.x, 0, f.plotH, line, { dash });
    const solid = theme.get('ink');
    if (at.pane) {
      pen.hline(0, f.plotW, at.y, line, { dash });
      const y = clamp(at.y, TAG / 2, f.plotH - TAG / 2);
      for (const t of at.pane.ticks) if (Math.abs(t.y - y) < TAG / 2 + 7) pen.rect(f.plotW + 1, t.y - 8, f.w - f.plotW - 1, 16, theme.get('bg')); // 被压住一半的刻度整个盖掉
      pen.tag(at.pane.show(at.pane.scale.p(at.y)), f.plotW + 1, y, { w: f.w - f.plotW - 1, h: TAG, bg: solid, pad: 5, r: 0 });
    }
    if ((o.type === 'line' || o.type === 'area') && at.i < bars.length) {
      const { ctx } = pen;
      ctx.beginPath();
      ctx.arc(at.x, f.panes[0].scale.y(this.view[at.i].c), 4, 0, Math.PI * 2);
      ctx.fillStyle = theme.get(f.panes[0].compare.length ? 'ink' : 'teal');
      ctx.strokeStyle = theme.get('bg');
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fill();
    }
    const label = barText(indexToTime(bars, at.i, this.step), o.interval);
    const w = pen.textWidth(label, 12, 500) + 14;
    const lx = clamp(at.x - w / 2, 0, f.plotW - w);
    for (const t of f.ticks) if (t.box && t.box[0] < lx + w + 4 && t.box[1] > lx - 4) pen.rect(t.box[0] - 1, f.plotH + 1, t.box[1] - t.box[0] + 2, f.axisH - 1, theme.get('bg'));
    pen.tag(label, lx, f.plotH + f.axisH / 2, { w, h: Math.min(20, f.axisH), bg: solid, pad: 7 });
  }

  #paintLegends(pen, f, i) {
    const { theme } = this;
    const { size, row, key, pad } = f.legend;
    const veil = withAlpha(theme.get('bg'), 0.8);
    for (const p of f.panes) {
      const rows = Math.max(1, Math.floor((p.h - 4) / row)); // 面板压得太矮时只留放得下的行
      const items = p.items.filter((it) => it.row < rows);
      const yOf = (it) => p.top + row / 2 + 3.5 + it.row * row;
      const widths = [];
      items.forEach((it) => { widths[it.row] = it.x + it.w; });
      widths.forEach((w, k) => pen.rect(4, yOf({ row: k }) - row / 2, w + 8, row, veil));
      for (const it of items) {
        const y = yOf(it);
        let x = 8 + it.x;
        if (it.color) {
          pen.rect(x, y - 1, key, 2, theme.get(it.color));
          x += pad;
        }
        if (it.name) pen.text(it.name, x, y, { size, color: theme.get(it.text ? 'ink-2' : 'ink-3') });
        if (it.text) pen.text(it.text(i), x + it.nameW, y, { size, color: theme.get(it.tone(i)) });
      }
    }
  }

  #paintMarkTip(pen, f, at) {
    const hits = f.panes[0].marks.filter((m) => m.i === at.i && m.y != null);
    const { theme, dp } = this;
    for (const m of hits) {
      const rows = m.list.slice(0, 5).map((k) => [
        { buy: '买入', sell: '卖出' }[k.kind] ?? '', Number.isFinite(k.price) ? fmt.num(k.price, dp) : '', k.text ?? '',
      ].filter(Boolean).join(' ')).filter(Boolean);
      if (!rows.length) continue;
      if (m.list.length > 5) rows.push(`另有 ${m.list.length - 5} 笔`);
      const w = Math.max(...rows.map((r) => pen.textWidth(r, 13))) + 16;
      const h = rows.length * 18 + 8;
      const x = at.x + 14 + w > f.plotW ? at.x - 14 - w : at.x + 14;
      const y = clamp(m.y + (m.side > 0 ? 0 : -h), 4, f.panes[0].bottom - h - 4);
      pen.rect(Math.max(4, x), y, w, h, theme.get('raised'), { r: 3, border: theme.get('rule') });
      rows.forEach((r, k) => pen.text(r, Math.max(4, x) + 8, y + 4 + 9 + k * 18, { size: 13, color: theme.get('ink') }));
    }
  }

  #paintDragLine(pen, f) {
    const { theme, dragLine: g } = this;
    const pane = f.panes[0];
    const color = theme.get(toneOf(g.line.tone));
    const y = pane.scale.y(g.price);
    if (y < pane.top || y > pane.bottom) return;
    pen.hline(0, f.plotW, y, color, { lw: 1.5 });
    const last = this.bars[this.bars.length - 1].c;
    const text = `${g.line.label ?? ''} ${fmt.spct(g.price / last - 1)}`.trim();
    const w = pen.textWidth(text, 12) + 12;
    const x = this.input.touch ? f.plotW - w - 5 : 6; // 手指会挡住左端，触屏上改在右边显示
    pen.rect(x, y - TAG / 2, w, TAG, theme.get('raised'), { r: 2, border: color });
    pen.text(text, x + 6, y, { color: theme.get('ink') });
    pen.tag(pane.show(g.price), f.plotW + 1, y, { w: f.w - f.plotW - 1, h: TAG, bg: color, pad: 5, r: 0 });
  }

  /* ---------- 画线 ---------- */

  /** 数据坐标与画面坐标互换，供画线几何使用 */
  projection(f = this.frame) {
    const { bars, vp, o, step, dp } = this;
    const s = f.panes[0].scale;
    const index = (t) => timeToIndex(bars, t, o.interval, step);
    return {
      w: f.plotW, h: f.panes[0].bottom, full: f.plotH,
      x: (t) => vp.x(index(t)),
      y: (p) => s.y(p),
      p: (y) => +s.p(y).toFixed(dp),
      shift: (t, k) => (k ? indexToTime(bars, index(t) + k, step) : t),
      price: (p) => fmt.num(p, dp),
      change: (a, b) => `${fmt.signed(b - a, dp)}  ${fmt.spct(b / a - 1)}`,
      bars: (a, b) => Math.abs(index(b) - index(a)),
      span: (a, b) => spanText(b - a, o.interval),
      textWidth: (t, size) => this.pens[1].textWidth(t, size),
    };
  }

  /** 画面位置 → 锚点。时间吸附到 K 线，磁吸时价格吸附到最近的开高低收 */
  snap(x, y) {
    const { bars, vp, o, dp, step } = this;
    const s = this.#main();
    const i = Math.round(vp.index(x));
    let p = +s.p(y).toFixed(dp);
    const b = this.view[i];
    if (o.magnet && b) {
      const near = [b.o, b.h, b.l, b.c].filter(Number.isFinite).map((v) => [Math.abs(s.y(v) - y), v]).sort((m, n) => m[0] - n[0])[0];
      if (near && near[0] <= 24) p = near[1];
    }
    return { t: indexToTime(bars, i, step), p };
  }

  #paintDrawings(pen, f, still) {
    const { theme } = this;
    const v = this.projection(f);
    this.shapes.clear();
    const main = f.panes[0];
    const put = (d, live) => {
      const shape = shapeOf(d, v);
      if (!shape) return;
      if (!still) this.shapes.set(d.id, shape);
      const color = theme.get(d.color);
      const tall = shape.prims.some((q) => q.full);
      pen.clip(0, 0, f.plotW, tall ? f.plotH : main.bottom, () => {
        paintPrims(pen, shape.prims, { theme, color, width: d.width });
        if (live) shape.handles.forEach((h) => this.#paintHandle(pen, h));
      });
      if (d.type === 'hline') {
        const y = v.y(d.points[0].p);
        if (y > 0 && y < main.bottom) pen.tag(main.show(d.points[0].p), f.plotW + 1, y, { w: f.w - f.plotW - 1, h: TAG, bg: color, pad: 5, r: 0 });
      }
    };
    for (const d of this.drawings) {
      if (this.draft?.id === d.id) continue;
      put(d, !still && (d.id === this.selected || d.id === this.hovered));
    }
    if (still) return;
    if (this.draft) put(this.draft, true);
    if (this.pending) {
      const { type, points, cur } = this.pending;
      put({ id: '', type, points: cur ? [...points, cur] : points, width: 2, color: 'teal', text: '' }, true);
    }
  }

  #paintHandle(pen, { x, y }) {
    const { ctx } = pen;
    ctx.beginPath();
    ctx.arc(x, y, this.input.touch ? 7 : 4.5, 0, Math.PI * 2);
    ctx.fillStyle = this.theme.get('bg');
    ctx.fill();
    ctx.strokeStyle = this.theme.get('teal');
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  select(id) {
    if (this.selected === id) return;
    this.selected = id;
    this.invalidate(OVER);
  }

  /** 提交画线改动并通知外部 */
  commit(list) {
    this.drawings = list;
    this.emitted = list.map((d) => ({ ...d, points: d.points.map((p) => ({ ...p })) }));
    this.o.onDrawings?.(this.emitted);
    this.invalidate(OVER);
  }

  update(id, patch) {
    const [next] = normalizeDrawings(this.drawings.filter((d) => d.id === id).map((d) => ({ ...d, ...patch })));
    if (next) this.commit(this.drawings.map((d) => (d.id === id ? next : d)));
  }

  remove(id) {
    if (this.selected === id) this.selected = null;
    this.commit(this.drawings.filter((d) => d.id !== id));
  }

  /** 点够了，生成图形。文字先问内容，取消则不画 */
  async finish(type, points) {
    this.pending = null;
    let text = '';
    if (type === 'text') {
      text = await this.askText('', points[0]);
      if (this.dead) return;
      if (!text?.trim()) {
        this.o.onToolDone?.(null);
        this.invalidate(OVER);
        return;
      }
    }
    const recent = this.bars.slice(-14);
    const risk = recent.reduce((a, b) => a + (b.h - b.l || 0), 0) / recent.length * 1.5 || points[0].p * 0.02;
    const i = timeToIndex(this.bars, points[0].t, this.o.interval, this.step);
    const right = indexToTime(this.bars, i + Math.max(8, Math.round(this.vp.span * 0.16)), this.step);
    const d = createDrawing(type, points, { risk: +risk.toFixed(this.dp) || risk, right, text });
    if (!d) return;
    this.selected = d.id;
    this.commit([...this.drawings, d]);
    this.o.onToolDone?.(d);
  }

  askText(initial, point) {
    const { onTextRequest, onTextEdit } = this.o;
    if (onTextRequest) return Promise.resolve(onTextRequest(initial));
    if (!onTextEdit || !this.frame) return Promise.resolve(null);
    const v = this.projection();
    return onTextEdit(initial, { x: v.x(point.t), y: v.y(point.p) });
  }

  async editText(id) {
    const d = this.drawings.find((x) => x.id === id);
    if (d?.type !== 'text') return;
    const text = await this.askText(d.text, d.points[0]);
    if (!this.dead && text?.trim()) this.update(id, { text });
  }

  /* ---------- 命中 ---------- */

  hit(x, y, tol = 5) {
    const f = this.frame;
    if (!f) return { kind: 'none' };
    const pane = f.panes.find((p) => y >= p.top && y < p.bottom);
    if (y >= f.plotH) return { kind: x < f.plotW ? 'time' : 'none' };
    const k = f.panes.findIndex((p, i) => i > 0 && Math.abs(y - p.top) <= Math.max(3, tol - 1));
    if (x >= f.plotW) return { kind: 'axis', pane };
    if (this.o.tool && pane === f.panes[0]) return { kind: 'plot', pane };
    if (k > 0) return { kind: 'sep', k };
    const ids = [...this.shapes.keys()].reverse();
    if (this.selected) ids.unshift(this.selected);
    for (const id of ids) {
      const shape = this.shapes.get(id);
      const tall = shape?.prims.some((q) => q.full);
      const h = pane === f.panes[0] || tall ? hitShape(shape, x, y, { tol, selected: id === this.selected }) : null;
      if (h) return { kind: 'drawing', id, pane, ...h };
    }
    // 触屏上只认名称牌：线太长，按到就算会抢走平移和页面滚动
    const grip = f.grips.find((g) => x <= g.x + g.w + tol && y >= g.y - tol && y <= g.y + g.h + tol)
      ?? (this.input.touch ? null : f.grips.find((g) => g.lineY != null && Math.abs(y - g.lineY) <= tol));
    if (grip) return { kind: 'line', grip, pane };
    return { kind: 'plot', pane };
  }

  /* ---------- 对外报告 ---------- */

  #report() {
    const { o, at, cross } = this;
    if (o.onHover && cross?.src !== 'api') {
      const i = at ? clamp(at.i, 0, this.bars.length - 1) : -1;
      const key = at ? `${i}|${at.x}|${at.y}` : '';
      if (key !== (this.hoverKey ?? '')) {
        this.hoverKey = key;
        o.onHover(at ? { bar: this.bars[i], index: i, x: at.x, y: at.y } : null);
      }
    }
    this.host.classList.toggle('kl-grab', !!(o.tool || this.selected)); // 画线时整块关掉页面滚动
    const step = o.tool ? this.pending?.points.length ?? 0 : -1;
    if (step !== this.stepKey) {
      this.stepKey = step;
      o.onStep?.(step);
    }
    if (!o.onSelect) return;
    const d = this.drawings.find((x) => x.id === this.selected);
    const shape = d && this.shapes.get(d.id);
    const info = shape && !this.draft ? { ...d, box: this.#bounds(shape), w: this.frame.plotW, h: this.frame.panes[0].bottom } : null;
    const key = JSON.stringify(info);
    if (key !== this.selectKey) {
      this.selectKey = key;
      o.onSelect(info);
    }
  }

  #bounds({ handles }) {
    const xs = handles.map((h) => h.x), ys = handles.map((h) => h.y);
    return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  }

  /* ---------- 对外方法 ---------- */

  touchView() {
    this.auto = false;
    this.invalidate(MAIN);
  }

  zoom(factor, x) {
    const { vp } = this;
    const last = vp.x(vp.n - 1);
    if (vp.zoomAt(x ?? (last > 0 && last <= vp.w ? Math.max(last, vp.w * 0.5) : vp.w / 2), factor)) this.touchView();
  }

  fit() {
    const { vp } = this;
    if (!vp.n) return;
    vp.spacing = Math.min(vp.w / (vp.n + vp.pad), 26);
    vp.right = vp.edge;
    vp.clamp();
    this.scales.forEach((s) => { s.manual = false; });
    this.touchView();
  }

  reset() {
    this.auto = true;
    this.scales.forEach((s) => { s.manual = false; });
    this.#applyCount();
    this.loose = true;
    this.invalidate(MAIN);
  }

  scrollTo(t) {
    const { vp, bars, o } = this;
    const i = timeToIndex(bars, typeof t === 'number' ? t : Date.parse(`${t}T00:00:00Z`), o.interval, this.step);
    if (!Number.isFinite(i)) return;
    vp.right = Math.min(i + vp.span / 2, vp.edge);
    vp.clamp();
    this.touchView();
  }

  toEdge(last = true) {
    const { vp } = this;
    vp.right = last ? vp.edge : vp.span - 0.5;
    vp.clamp();
    this.touchView();
  }

  visible() {
    const { vp, bars } = this;
    const [a, b] = vp.inside();
    if (!bars.length || b < a) return { from: NaN, to: NaN, count: 0 };
    return { from: bars[a].t, to: bars[b].t, count: b - a + 1 };
  }

  hover(t) {
    if (t == null) this.cross = this.cross?.src === 'api' ? null : this.cross;
    else this.cross = { t, src: 'api' };
    this.invalidate(OVER);
  }

  setCross(cross) {
    this.cross = cross;
    this.invalidate(OVER);
  }

  /** 导出图片：不含十字光标和手柄；title、note 写在图上方 */
  toPNG({ title = '', note = '', scale = Math.max(2, devicePixelRatio) } = {}) {
    const { frame: f, theme } = this;
    if (!f) return Promise.resolve(null);
    const head = title || note ? 36 : 0;
    const make = (h) => {
      const c = document.createElement('canvas');
      c.width = Math.round(f.w * scale);
      c.height = Math.round(h * scale);
      return new Pen(c.getContext('2d'));
    };
    const [out, layer] = [make(f.h + head), make(f.h)];
    out.begin(f.w, f.h + head, this.theme);
    out.rect(0, 0, f.w, f.h + head, theme.get('bg'));
    if (title) out.text(title, 10, head / 2, { size: 15, weight: 600, color: theme.get('ink') });
    if (note) out.text(note, f.w - 10, head / 2, { size: 12, color: theme.get('ink-3'), align: 'right' });
    for (const paint of [() => this.#paintMain(layer, f), () => this.#paintOver(layer, f, true)]) {
      paint();
      out.ctx.drawImage(layer.ctx.canvas, 0, head, f.w, f.h);
    }
    this.invalidate(OVER);
    return new Promise((done) => out.ctx.canvas.toBlob(done, 'image/png'));
  }

  autoScale(pane) {
    pane.scale.manual = false;
    this.loose = true;
    this.invalidate(MAIN);
  }

  resetPanes() {
    this.share.clear();
    this.invalidate(MAIN);
  }

  /** 放弃没画完的图形；本来就没开始画时退出画线工具 */
  cancelTool() {
    const started = !!this.pending;
    this.pending = null;
    this.invalidate(OVER);
    if (!started) this.o.onToolDone?.(null);
  }

  get api() {
    return {
      fit: () => this.fit(), reset: () => this.reset(), zoom: (f) => this.zoom(f), scrollTo: (t) => this.scrollTo(t),
      toPNG: (opts) => this.toPNG(opts), visible: () => this.visible(), hover: (t) => this.hover(t),
      select: (id) => this.select(id ?? null), remove: (id) => this.remove(id),
    };
  }
}
