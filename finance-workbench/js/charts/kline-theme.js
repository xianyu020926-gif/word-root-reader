// 把 CSS 令牌解析成画布能用的真实颜色。
// light-dark() 和层层引用的变量只有落到元素的 color 上才会算出结果，所以借一组隐藏元素来读。

const TOKENS = [
  'bg', 'sunken', 'raised', 'ink', 'ink-2', 'ink-3', 'rule', 'rule-2', 'teal', 'teal-ink', 'rise', 'fall', 'warn', 'danger',
  'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c-rest',
];

/** '#rgb'、'rgb()'、'color(srgb …)' → [r, g, b, a]，r/g/b 为 0–255 */
export function parseColor(s) {
  const hex = /^#([0-9a-f]{3,8})$/i.exec(s);
  if (hex) {
    const h = hex[1].length < 6 ? [...hex[1]].map((c) => c + c).join('') : hex[1];
    const n = [0, 2, 4, 6].map((i) => parseInt(h.slice(i, i + 2), 16));
    return [n[0], n[1], n[2], Number.isNaN(n[3]) ? 1 : n[3] / 255];
  }
  const v = (s.match(/-?[\d.]+(e-?\d+)?/gi) ?? []).map(Number);
  if (v.length < 3) return null;
  const k = s.startsWith('color(') ? 255 : 1;
  return [v[0] * k, v[1] * k, v[2] * k, v[3] ?? 1];
}

export function withAlpha(color, a) {
  const c = parseColor(color);
  return c ? `rgba(${c.slice(0, 3).map(Math.round).join(',')},${+(c[3] * a).toFixed(3)})` : color;
}

function luminance(color) {
  const c = parseColor(color);
  if (!c) return 0;
  const [r, g, b] = c.slice(0, 3).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** 压在色块上的文字：从备选里挑对比度最高的 */
export function inkOn(fill, inks) {
  const base = luminance(fill) + 0.05;
  const contrast = (ink) => {
    const k = (luminance(ink) + 0.05) / base;
    return Math.max(k, 1 / k);
  };
  return inks.reduce((best, ink) => (contrast(ink) > contrast(best) ? ink : best));
}

export class Theme {
  constructor(host, onChange) {
    this.box = document.createElement('div');
    this.box.className = 'kl-probe';
    this.box.setAttribute('aria-hidden', 'true');
    host.append(this.box);
    this.cells = new Map();
    this.colors = new Map();

    const changed = () => {
      this.colors.clear();
      this.family = null;
      onChange();
    };
    this.observer = new MutationObserver(changed);
    this.observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-updown', 'class', 'style'] });
    this.media = matchMedia('(prefers-color-scheme: dark)');
    this.media.addEventListener('change', changed);
    this.changed = changed;
  }

  /** 令牌名、'var(--x)' 或任意 CSS 颜色 → 真实颜色 */
  get(name) {
    if (!this.colors.size) this.#readAll();
    const key = String(name || 'ink-2').replace(/^var\(--([\w-]+)\)$/, '$1');
    if (!this.colors.has(key)) {
      this.#cell(key);
      this.colors.set(key, getComputedStyle(this.cells.get(key)).color);
    }
    return this.colors.get(key);
  }

  #cell(key) {
    if (this.cells.has(key)) return;
    const el = document.createElement('i');
    const token = /^[\w-]+$/.test(key) && getComputedStyle(document.documentElement).getPropertyValue(`--${key}`);
    el.style.color = token ? `var(--${key})` : key;
    this.box.append(el);
    this.cells.set(key, el);
  }

  #readAll() {
    TOKENS.forEach((k) => this.#cell(k));
    for (const [key, el] of this.cells) this.colors.set(key, getComputedStyle(el).color);
  }

  get font() {
    return (this.family ??= getComputedStyle(this.box).fontFamily || 'sans-serif');
  }

  destroy() {
    this.observer.disconnect();
    this.media.removeEventListener('change', this.changed);
    this.box.remove();
  }
}
