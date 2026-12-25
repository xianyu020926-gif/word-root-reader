// 画布笔：对齐设备像素的细线、等宽数字、K 线与指标的画法。坐标一律用 CSS 像素，笔内部换算。
import { withAlpha, inkOn } from './kline-theme.js';

export const OVER = 1, MAIN = 2; // 重画范围：只画光标层，还是连主画布一起

export class Pen {
  constructor(ctx) {
    this.ctx = ctx;
    this.sx = this.sy = 1;
    this.family = 'sans-serif';
    this.widths = new Map(); // 字体 → {digit, runs}
  }

  /** 开始新的一帧；w/h 是 CSS 尺寸，画布的像素尺寸由调用方设好 */
  begin(w, h, theme) {
    const { ctx } = this;
    this.sx = ctx.canvas.width / w;
    this.sy = ctx.canvas.height / h;
    this.family = theme.font;
    this.inks = [theme.get('bg'), theme.get('ink')];
    this.lw = Math.max(1, Math.floor(Math.min(this.sx, this.sy) + 0.01)); // 细线的设备像素宽
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.setTransform(this.sx, 0, 0, this.sy, 0, 0);
    ctx.globalAlpha = 1;
    this.font = '';
  }

  /** 在设备像素坐标里画 */
  device(fn) {
    this.ctx.save();
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    fn(this.ctx, this.sx, this.sy);
    this.ctx.restore();
  }

  clip(x, y, w, h, fn) {
    const { ctx } = this;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    fn();
    ctx.restore();
    this.font = '';
  }

  /** 水平或垂直细线，落在整数设备像素上。lw 以细线为 1 */
  hline(x1, x2, y, color, { dash, lw = 1 } = {}) { this.#rule(x1, y, x2, y, color, dash, lw); }
  vline(x, y1, y2, color, { dash, lw = 1 } = {}) { this.#rule(x, y1, x, y2, color, dash, lw); }
  #rule(x1, y1, x2, y2, color, dash, k) {
    const w = Math.max(1, Math.round(this.lw * k));
    const snap = (v) => Math.round(v) - (w >> 1);
    this.device((ctx, sx, sy) => {
      const flat = y1 === y2;
      if (dash) {
        ctx.strokeStyle = color;
        ctx.lineWidth = w;
        ctx.setLineDash(dash.map((d) => Math.round(d * sx)));
        ctx.beginPath();
        if (flat) {
          ctx.moveTo(Math.round(x1 * sx), snap(y1 * sy) + w / 2);
          ctx.lineTo(Math.round(x2 * sx), snap(y1 * sy) + w / 2);
        } else {
          ctx.moveTo(snap(x1 * sx) + w / 2, Math.round(y1 * sy));
          ctx.lineTo(snap(x1 * sx) + w / 2, Math.round(y2 * sy));
        }
        ctx.stroke();
        return;
      }
      ctx.fillStyle = color;
      const [ax, bx, ay, by] = [Math.round(x1 * sx), Math.round(x2 * sx), Math.round(y1 * sy), Math.round(y2 * sy)];
      if (flat) ctx.fillRect(ax, snap(y1 * sy), bx - ax, w);
      else ctx.fillRect(snap(x1 * sx), ay, w, by - ay);
    });
  }

  rect(x, y, w, h, color, { r = 0, border } = {}) {
    const { ctx, sx, sy } = this;
    const [l, t] = [Math.round(x * sx) / sx, Math.round(y * sy) / sy];
    const [rw, rh] = [Math.round(w * sx) / sx, Math.round(h * sy) / sy];
    ctx.beginPath();
    if (r) ctx.roundRect(l, t, rw, rh, r);
    else ctx.rect(l, t, rw, rh);
    if (color) {
      ctx.fillStyle = color;
      ctx.fill();
    }
    if (border) {
      const b = this.lw / sx;
      ctx.beginPath();
      if (r) ctx.roundRect(l + b / 2, t + b / 2, rw - b, rh - b, r);
      else ctx.rect(l + b / 2, t + b / 2, rw - b, rh - b);
      ctx.strokeStyle = border;
      ctx.lineWidth = b;
      ctx.stroke();
    }
  }

  #use(size, weight) {
    const font = `${weight} ${size}px ${this.family}`;
    if (this.font !== font) this.ctx.font = this.font = font;
    let m = this.widths.get(font);
    if (!m) {
      m = { digit: Math.max(...[...'0123456789'].map((c) => this.ctx.measureText(c).width)), runs: new Map() };
      this.widths.set(font, m);
    }
    return m;
  }

  /** 切成单个数字和其余文字段；数字按等宽排，跳动时不左右晃 */
  #runs(s, m) {
    return (String(s).match(/\d|\D+/g) ?? []).map((run) => {
      if (!m.runs.has(run)) {
        if (m.runs.size > 600) m.runs.clear();
        m.runs.set(run, this.ctx.measureText(run).width);
      }
      const own = m.runs.get(run);
      const digit = run.length === 1 && run >= '0' && run <= '9';
      return { run, w: digit ? m.digit : own, dx: digit ? (m.digit - own) / 2 : 0 };
    });
  }

  textWidth(s, size = 12, weight = 400) {
    const m = this.#use(size, weight);
    return this.#runs(s, m).reduce((a, r) => a + r.w, 0);
  }

  /** (x, y)：y 是文字的垂直中线。返回宽度 */
  text(s, x, y, { size = 12, weight = 400, color, align = 'left', halo } = {}) {
    const { ctx } = this;
    const runs = this.#runs(s, this.#use(size, weight));
    const width = runs.reduce((a, r) => a + r.w, 0);
    let at = align === 'right' ? x - width : align === 'center' ? x - width / 2 : x;
    const base = Math.round((y + size * 0.36) * this.sy) / this.sy;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    if (halo) {
      ctx.strokeStyle = halo;
      ctx.lineWidth = 3;
      ctx.lineJoin = 'round';
      let hx = at;
      for (const r of runs) {
        ctx.strokeText(r.run, hx + r.dx, base);
        hx += r.w;
      }
    }
    ctx.fillStyle = color;
    for (const r of runs) {
      ctx.fillText(r.run, at + r.dx, base);
      at += r.w;
    }
    return width;
  }

  /** 实底标签，文字颜色按底色自动取黑白 */
  /** 压在色块上的文字颜色 */
  inkOn(fill) { return inkOn(fill, this.inks); }

  tag(s, x, y, { w, h = 18, bg, color, size = 12, weight = 500, pad = 6, r = 2, border } = {}) {
    this.rect(x, y - h / 2, w, h, bg, { r, border });
    this.text(s, x + pad, y, { size, weight, color: color ?? this.inkOn(bg) });
  }
}

/** 实体宽度（设备像素）。与影线同奇偶，影线才能落在正中 */
export function bodyWidth(spacing, sx, lw) {
  const px = spacing * sx;
  if (px < 2) return Math.max(1, Math.floor(px));
  const k = spacing < 4 ? 0.8 : 0.8 - 0.1 * Math.min(1, (spacing - 4) / 30);
  let w = Math.max(lw, Math.round(px * k));
  if (w >= px && w > 1) w -= 1; // 相邻两根之间总要留出缝
  if (w > 1 && w % 2 !== lw % 2) w -= 1;
  return Math.max(1, w);
}

/** 价格图：type 为 candle | hollow | ohlc | ha。c = {bars, i0, i1, vp, scale, rise, fall} */
export function paintCandles(pen, c, type) {
  const { bars, i0, i1, vp, scale, rise, fall } = c;
  pen.device((ctx, sx, sy) => {
    if (vp.spacing * sx < 1.5) {
      paintDense(ctx, sx, sy, c);
      return;
    }
    const lw = pen.lw;
    const bw = bodyWidth(vp.spacing, sx, lw);
    const half = bw >> 1;
    const hollow = type === 'hollow' && bw >= 3 * lw;
    for (const up of [true, false]) {
      ctx.fillStyle = up ? rise : fall;
      for (let i = i0; i <= i1; i++) {
        const b = bars[i];
        if (isUp(bars, i) !== up || !Number.isFinite(b.c)) continue;
        const cx = Math.round(vp.x(i) * sx);
        const left = cx - (lw >> 1);
        const [yo, yc] = [Math.round(scale.y(b.o) * sy), Math.round(scale.y(b.c) * sy)];
        const [yh, yl] = [Math.round(scale.y(b.h) * sy), Math.round(scale.y(b.l) * sy)];
        if (type === 'ohlc') {
          const arm = Math.max(lw, half);
          ctx.fillRect(left, yh, lw, Math.max(lw, yl - yh + lw));
          ctx.fillRect(left - arm, yo, arm, lw);
          ctx.fillRect(left + lw, yc, arm, lw);
          continue;
        }
        const top = Math.min(yo, yc);
        const height = Math.max(lw, Math.abs(yc - yo));
        // 上下影线分开画，空心实体里就不会透出影线
        if (yh < top) ctx.fillRect(left, yh, lw, top - yh);
        if (yl > top + height) ctx.fillRect(left, top + height, lw, yl - top - height);
        const x = cx - half;
        if (hollow && up && height > 2 * lw) {
          ctx.fillRect(x, top, bw, lw);
          ctx.fillRect(x, top + height - lw, bw, lw);
          ctx.fillRect(x, top, lw, height);
          ctx.fillRect(x + bw - lw, top, lw, height);
        } else ctx.fillRect(x, top, bw, height);
      }
    }
  });
}

/** 收平时与前收比较，仍持平算涨 */
export function isUp(bars, i) {
  const b = bars[i];
  if (b.c !== b.o) return b.c > b.o;
  return !(i > 0 && b.c < bars[i - 1].c);
}

/** 一像素里挤着好几根时，按像素列合并成高低线 */
function paintDense(ctx, sx, sy, { bars, i0, i1, vp, scale, rise, fall }) {
  let col = null, hi, lo, open, close;
  const flush = () => {
    if (col === null) return;
    const top = Math.round(scale.y(hi) * sy);
    ctx.fillStyle = close >= open ? rise : fall;
    ctx.fillRect(col, top, 1, Math.max(1, Math.round(scale.y(lo) * sy) - top));
  };
  for (let i = i0; i <= i1; i++) {
    const b = bars[i];
    if (!Number.isFinite(b.c)) continue;
    const x = Math.round(vp.x(i) * sx);
    if (x !== col) {
      flush();
      [col, hi, lo, open] = [x, b.h, b.l, b.o];
    } else {
      hi = Math.max(hi, b.h);
      lo = Math.min(lo, b.l);
    }
    close = b.c;
  }
  flush();
}

/** 折线路径。缺失处断开；点比像素密时按列保留首尾和极值 */
function trace(ctx, values, i0, i1, vp, scale) {
  const thin = vp.spacing < 0.6;
  let on = false, col = NaN, lo, hi, last;
  const flush = () => {
    if (!thin || !on) return;
    ctx.lineTo(col, lo);
    ctx.lineTo(col, hi);
    ctx.lineTo(col, last);
  };
  for (let i = i0; i <= i1; i++) {
    const y = Number.isFinite(values[i]) ? scale.y(values[i]) : NaN;
    if (!Number.isFinite(y)) {
      flush();
      on = false;
      col = NaN;
      continue;
    }
    const x = vp.x(i);
    if (!on) ctx.moveTo(x, y);
    if (!thin) {
      if (on) ctx.lineTo(x, y);
    } else if (!(Math.abs(x - col) < 0.7)) {
      flush();
      if (on) ctx.lineTo(x, y);
      [col, lo, hi] = [x, y, y];
    } else {
      lo = Math.min(lo, y);
      hi = Math.max(hi, y);
    }
    last = y;
    on = true;
  }
  flush();
}

export function paintLine(pen, values, { i0, i1, vp, scale }, { color, width = 1.5, dash } = {}) {
  const { ctx } = pen;
  ctx.save();
  ctx.beginPath();
  trace(ctx, values, i0, i1, vp, scale);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineJoin = 'round';
  if (dash) ctx.setLineDash(dash);
  ctx.stroke();
  ctx.restore();
}

export function paintArea(pen, values, { i0, i1, vp, scale }, { color, floor }) {
  const { ctx } = pen;
  let from = -1;
  const close = (to) => {
    if (from < 0) return;
    ctx.beginPath();
    trace(ctx, values, from, to, vp, scale);
    ctx.lineTo(vp.x(to), floor);
    ctx.lineTo(vp.x(from), floor);
    ctx.fillStyle = withAlpha(color, 0.1);
    ctx.fill();
    from = -1;
  };
  for (let i = i0; i <= i1; i++) {
    if (Number.isFinite(values[i])) from = from < 0 ? i : from;
    else close(i - 1);
  }
  close(i1);
}

/** 柱：从 base 向值延伸。colorAt(i) 给颜色，ratio 是相对 K 线实体的宽度 */
export function paintBars(pen, values, { i0, i1, vp, scale }, { colorAt, base = 0, ratio = 1 }) {
  pen.device((ctx, sx, sy) => {
    const full = bodyWidth(vp.spacing, sx, pen.lw);
    let w = Math.max(1, Math.round(full * ratio));
    if (w > 1 && w % 2 !== pen.lw % 2) w -= 1;
    const y0 = Math.round(scale.y(base) * sy);
    let col = null, peak = 0, color;
    for (let i = i0; i <= i1; i++) {
      const v = values[i];
      if (!Number.isFinite(v) || v === base) continue;
      const x = Math.round(vp.x(i) * sx) - (w >> 1);
      const y = Math.round(scale.y(v) * sy);
      const h = Math.max(pen.lw, Math.abs(y - y0));
      if (vp.spacing * sx < 1.5) {
        // 太密时每列只画最高的一根
        if (x === col && h <= peak) continue;
        [col, peak] = [x, h];
      }
      const next = colorAt(i, v);
      if (next !== color) ctx.fillStyle = color = next;
      ctx.fillRect(x, y < y0 ? y0 - h : y0, w, h);
    }
  });
}

export function paintDots(pen, values, { i0, i1, vp, scale }, { colorAt }) {
  const { ctx } = pen;
  const r = Math.min(2.4, Math.max(1, vp.spacing * 0.17));
  for (let i = i0; i <= i1; i++) {
    if (!Number.isFinite(values[i])) continue;
    ctx.beginPath();
    ctx.arc(vp.x(i), scale.y(values[i]), r, 0, Math.PI * 2);
    ctx.fillStyle = colorAt(i, values[i]);
    ctx.fill();
  }
}

/** 两条线之间的云带，按谁在上分两种颜色，交叉点处精确分界 */
export function paintCloud(pen, a, b, { i0, i1, vp, scale }, { above, below }) {
  const { ctx } = pen;
  let top = [], bottom = [], sign = 0;
  const flush = () => {
    if (top.length > 1) {
      ctx.beginPath();
      top.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      bottom.reverse().forEach(([x, y]) => ctx.lineTo(x, y));
      ctx.fillStyle = sign > 0 ? above : below;
      ctx.fill();
    }
    [top, bottom, sign] = [[], [], 0];
  };
  let prev = null;
  for (let i = i0; i <= i1; i++) {
    if (!Number.isFinite(a[i]) || !Number.isFinite(b[i])) {
      flush();
      prev = null;
      continue;
    }
    const cur = { x: vp.x(i), a: scale.y(a[i]), b: scale.y(b[i]), s: a[i] >= b[i] ? 1 : -1 };
    if (prev && cur.s !== prev.s) {
      const k = (prev.a - prev.b) / (prev.a - prev.b - (cur.a - cur.b));
      const cross = [prev.x + (cur.x - prev.x) * k, prev.a + (cur.a - prev.a) * k];
      top.push(cross);
      bottom.push(cross);
      flush();
      top.push(cross);
      bottom.push(cross);
    }
    sign = cur.s;
    top.push([cur.x, cur.a]);
    bottom.push([cur.x, cur.b]);
    prev = cur;
  }
  flush();
}

/** 画线工具的图元。color 是图形本身的颜色，图元可用 tone 指定别的令牌 */
export function paintPrims(pen, prims, { theme, color, width }) {
  const { ctx } = pen;
  for (const q of prims) {
    const tint = q.tone ? theme.get(q.tone) : color;
    if (q.k === 'seg') {
      const w = q.w ?? width;
      const paint = q.a == null ? tint : withAlpha(tint, q.a);
      const opts = { dash: q.dash, lw: w };
      if (q.y1 === q.y2) pen.hline(Math.min(q.x1, q.x2), Math.max(q.x1, q.x2), q.y1, paint, opts);
      else if (q.x1 === q.x2) pen.vline(q.x1, Math.min(q.y1, q.y2), Math.max(q.y1, q.y2), paint, opts);
      else {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(q.x1, q.y1);
        ctx.lineTo(q.x2, q.y2);
        ctx.strokeStyle = paint;
        ctx.lineWidth = w;
        ctx.lineCap = 'round';
        if (q.dash) ctx.setLineDash(q.dash);
        ctx.stroke();
        ctx.restore();
      }
    } else if (q.k === 'area') {
      ctx.beginPath();
      q.pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.closePath();
      ctx.fillStyle = withAlpha(tint, q.a);
      ctx.fill();
    } else {
      if (q.bg) pen.rect(q.x, q.y, q.w, q.h, withAlpha(theme.get(q.bg), 0.92), { r: 2, border: q.border && theme.get(q.border) });
      q.lines.forEach((s, i) => {
        pen.text(s, q.center ? q.x + q.w / 2 : q.x + q.px, q.y + q.py + q.lh * (i + 0.5), {
          size: q.size, align: q.center ? 'center' : 'left',
          color: q.tones ? theme.get(q.tones[i] ?? q.tones[0]) : tint,
          halo: q.halo && withAlpha(theme.get('bg'), 0.85),
        });
      });
    }
  }
}
