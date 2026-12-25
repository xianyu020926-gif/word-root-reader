"""生成技术指标的对照值：ind-bars.json（样本 K 线）和 ind-golden.json（参考结果）。

为了控制体积，ind-golden.json 只存抽样下标 at 上的值，另记每条序列的首个有效下标 first；
tail 是 TA-Lib 默认起步口径在末根的值，用来检验不同起步方式会收敛到一起。

用法：python gen_ind.py    依赖 numpy、pandas、TA-Lib。
TA-Lib 有的直接取 TA-Lib；口径不同的（EMA 以首值起步、KDJ 初值 50、MACD 柱 ×2 等）用 pandas 按公式另写一遍，
写法刻意与 js/lib/indicators.js 不同，避免两边犯同一个错。
"""
import json
import math
import pathlib

import numpy as np
import pandas as pd
import talib

HERE = pathlib.Path(__file__).parent
N = 260


def make_bars():
    """带跳空、一字板、连续横盘和零成交量的日线样本。RandomState 的随机流不随 numpy 版本变化。"""
    r = np.random.RandomState(20261225)
    days = pd.bdate_range("2024-01-02", periods=N)
    o, h, l, c, v = (np.zeros(N) for _ in range(5))
    prev = 50.0
    for i in range(N):
        drift = 0.004 if 130 <= i < 175 else -0.003 if 200 <= i < 235 else 0.0
        gap = {60: 0.07, 150: -0.08}.get(i, r.normal(0, 0.005))
        o[i] = prev * math.exp(gap)
        c[i] = o[i] * math.exp(r.normal(drift, 0.018))
        h[i] = max(o[i], c[i]) * math.exp(abs(r.normal(0, 0.006)))
        l[i] = min(o[i], c[i]) * math.exp(-abs(r.normal(0, 0.006)))
        v[i] = round(1e5 * math.exp(r.normal(0, 0.6)))
        if 100 <= i < 120:  # 停牌式横盘：四价相同，前半段还没有成交
            o[i] = h[i] = l[i] = c[i] = prev
            v[i] = 0 if i < 110 else 1000
        if i in (180, 181):  # 一字板
            o[i] = h[i] = l[i] = c[i] = prev * 1.1
        if i in (30, 31, 205):
            v[i] = 0
        o[i], h[i], l[i], c[i] = (round(x[i], 2) for x in (o, h, l, c))
        prev = c[i]
    t = [int(d.value // 10**6) if d.unit == "ns" else int(d.timestamp() * 1000) for d in days]
    return pd.DataFrame(dict(t=t, o=o, h=h, l=l, c=c, v=v))


def wma_ref(x, n):
    w = np.arange(1, n + 1)
    return x.rolling(n).apply(lambda a: (a * w).sum() / w.sum(), raw=True)


def ema_ref(x, n):
    """首值起步的 EMA，前 n−1 根屏蔽。x 开头可以有 NaN。"""
    k = int(x.first_valid_index())
    e = x.iloc[k:].ewm(span=n, adjust=False).mean()
    e.iloc[: n - 1] = np.nan
    return e.reindex(x.index)


def ema_talib(x, n):
    """同上，但递推交给 TA-Lib：前面补 n−1 个首值，它用来起步的均值就等于首值。"""
    k = int(x.first_valid_index())
    a = x.iloc[k:].to_numpy()
    e = talib.EMA(np.concatenate([np.full(n - 1, a[0]), a]), n)[n - 1:]
    e[: n - 1] = np.nan
    return pd.Series(e, index=x.index[k:]).reindex(x.index)


def supertrend_ref(df, atr, k):
    """按 TradingView 文档里的 pine_supertrend 逐句翻译。pine 里 direction 1 为空、-1 为多，输出时取反。"""
    st, direction = [np.nan] * len(df), [np.nan] * len(df)
    pl = pu = pst = None
    for i, row in enumerate(df.itertuples()):
        if np.isnan(atr[i]):
            continue
        hl2 = (row.h + row.l) / 2
        upper, lower = hl2 + k * atr[i], hl2 - k * atr[i]
        pc = df.c[i - 1]
        if pl is not None:
            lower = lower if lower > pl or pc < pl else pl
            upper = upper if upper < pu or pc > pu else pu
        if pst is None:
            d = 1
        elif pst == pu:
            d = -1 if row.c > upper else 1
        else:
            d = 1 if row.c < lower else -1
        pst = lower if d == -1 else upper
        pl, pu = lower, upper
        st[i], direction[i] = pst, -d
    return st, direction


def chandelier_ref(df, atr, n, k):
    hh, ll = df.h.rolling(n).max(), df.l.rolling(n).min()
    raw_long, raw_short = hh - k * atr, ll + k * atr
    out, dirs, d, pl, ps = [], [], 1, None, None
    for i in range(len(df)):
        if np.isnan(raw_long[i]):
            out.append(np.nan), dirs.append(np.nan)
            continue
        lo, sh = raw_long[i], raw_short[i]
        if pl is not None:
            if df.c[i - 1] > pl:
                lo = max(lo, pl)
            if df.c[i - 1] < ps:
                sh = min(sh, ps)
            d = 1 if df.c[i] > ps else -1 if df.c[i] < pl else d
        pl, ps = lo, sh
        dirs.append(d), out.append(lo if d == 1 else sh)
    return out, dirs


def golden(df):
    o, h, l, c, v = (df[k].to_numpy(float) for k in "ohlcv")
    H, L, C, V = df.h, df.l, df.c, df.v
    tp = (H + L + C) / 3
    g = {}

    # —— TA-Lib ——
    g["sma20"] = talib.SMA(c, 20)
    g["wma15"] = talib.WMA(c, 15)
    g["stdev20"] = talib.STDDEV(c, 20, 1)
    up, mid, low = talib.BBANDS(c, 20, 2, 2, 0)
    g["boll_up"], g["boll_mid"], g["boll_low"] = up, mid, low
    g["highest20"], g["lowest20"] = talib.MAX(h, 20), talib.MIN(l, 20)
    g["roc12"], g["mom10"] = talib.ROCP(c, 12), talib.MOM(c, 10)
    g["rsi14"], g["rsi6"] = talib.RSI(c, 14), talib.RSI(c, 6)
    g["tr"], g["atr14"] = talib.TRANGE(h, l, c), talib.ATR(h, l, c, 14)
    g["pdi14"], g["mdi14"] = talib.PLUS_DI(h, l, c, 14), talib.MINUS_DI(h, l, c, 14)
    g["adx14"], g["adxr14"] = talib.ADX(h, l, c, 14), talib.ADXR(h, l, c, 14)
    g["cci14"] = talib.CCI(h, l, c, 14)
    g["obv"] = talib.OBV(c, v)
    g["sar"], g["sar_fast"] = talib.SAR(h, l, 0.02, 0.2), talib.SAR(h, l, 0.05, 0.3)
    down, upa = talib.AROON(h, l, 25)
    g["aroon_up"], g["aroon_down"] = upa, down
    # 区间为零或没有资金流时 TA-Lib 给 0，本库取中性值 50
    span = H.rolling(14).max() - L.rolling(14).min()
    g["wr14"] = np.where(span == 0, 50, -talib.WILLR(h, l, c, 14))
    flow = (tp * V).where(tp.diff() != 0, 0).rolling(14).sum()
    g["mfi14"] = np.where(flow == 0, 50, talib.MFI(h, l, c, v, 14))
    # 首值起步的 EMA 系列：递推用 TA-Lib，并与 pandas 的写法互相核对
    e = lambda x, n: ema_talib(x, n)
    np.testing.assert_allclose(e(C, 12), ema_ref(C, 12), rtol=1e-12)
    g["ema12"] = e(C, 12)
    g["dema20"] = 2 * e(C, 20) - e(e(C, 20), 20)
    g["tema10"] = 3 * e(C, 10) - 3 * e(e(C, 10), 10) + e(e(e(C, 10), 10), 10)
    triple = e(e(e(C, 12), 12), 12)
    g["trix12"] = triple / triple.shift() - 1

    # —— pandas 按公式另写 ——
    g["hma16"] = wma_ref(2 * wma_ref(C, 8) - wma_ref(C, 16), 4)
    dif = C.ewm(span=12, adjust=False).mean() - C.ewm(span=26, adjust=False).mean()
    dea = dif.ewm(span=9, adjust=False).mean()
    g["macd_dif"], g["macd_dea"] = dif.where(C.index >= 25), dea.where(C.index >= 33)
    g["macd_hist"] = (2 * (dif - dea)).where(C.index >= 33)

    hh, ll = H.rolling(9).max(), L.rolling(9).min()
    rsv = ((C - ll) / (hh - ll) * 100).where(hh != ll, 50).iloc[8:]
    seed = lambda s: pd.concat([pd.Series([50.0]), s]).ewm(alpha=1 / 3, adjust=False).mean().iloc[1:]
    k = seed(rsv)
    d = seed(k)
    g["k"], g["d"], g["j"] = (s.reindex(C.index) for s in (k, d, 3 * k - 2 * d))

    g["donchian_up"], g["donchian_low"] = H.rolling(20).max(), L.rolling(20).min()
    atr10 = pd.Series(talib.ATR(h, l, c, 10))
    g["kc_up"], g["kc_low"] = ema_ref(C, 20) + 2 * atr10, ema_ref(C, 20) - 2 * atr10
    g["st_line"], g["st_dir"] = supertrend_ref(df, atr10, 3)
    g["ce_line"], g["ce_dir"] = chandelier_ref(df, pd.Series(talib.ATR(h, l, c, 22)), 22, 3)

    mid_of = lambda n: (H.rolling(n).max() + L.rolling(n).min()) / 2
    g["tenkan"], g["kijun"] = mid_of(9), mid_of(26)
    g["span_a"], g["span_b"] = ((mid_of(9) + mid_of(26)) / 2).shift(25), mid_of(52).shift(25)
    g["chikou"] = C.shift(-25)

    g["dma"] = C.rolling(10).mean() - C.rolling(50).mean()
    g["ama"] = g["dma"].rolling(10).mean()
    g["bias6"] = C / C.rolling(6).mean() - 1
    g["psy12"] = (C.diff() > 0).astype(float).where(C.diff().notna()).rolling(12).mean() * 100
    rsi = pd.Series(g["rsi14"])
    lo, hi = rsi.rolling(14).min(), rsi.rolling(14).max()
    fast = ((rsi - lo) / (hi - lo) * 100).where(hi - lo > 1e-9, 50).where(hi.notna())
    g["stochrsi_k"], g["stochrsi_d"] = fast.rolling(3).mean(), fast.rolling(3).mean().rolling(3).mean()
    g["hv20"] = np.log(C / C.shift()).rolling(20).std(ddof=1) * math.sqrt(252)

    pos = ((C - L) - (H - C)) / (H - L)
    vsum = V.rolling(20).sum()
    g["cmf20"] = ((pos.fillna(0) * V).rolling(20).sum() / vsum).where(vsum > 0, 0).where(vsum.notna())
    v5 = V.rolling(5).sum()
    g["vwap5"] = ((tp * V).rolling(5).sum() / v5).where(v5 > 0, tp.rolling(5).mean())
    g["vwap_cum"] = (tp * V).cumsum() / V.cumsum()
    avg5 = V.shift().rolling(5).mean()
    g["volratio5"] = (V / avg5).where(avg5 > 0)
    diff = C.diff()
    part = lambda m: V.where(m, 0).where(diff.notna()).rolling(26).sum()
    g["vr26"] = 100 * (2 * part(diff > 0) + part(diff == 0)) / (2 * part(diff < 0) + part(diff == 0))

    ha_c = (df.o + H + L + C) / 4
    ha_o = [(o[0] + c[0]) / 2]
    for i in range(1, len(df)):
        ha_o.append((ha_o[-1] + ha_c[i - 1]) / 2)
    ha = pd.DataFrame(dict(h=H, l=L, o=ha_o, c=ha_c))
    g["ha_o"], g["ha_c"] = ha.o, ha.c
    g["ha_h"], g["ha_l"] = ha[["h", "o", "c"]].max(axis=1), ha[["l", "o", "c"]].min(axis=1)
    return g


def clean(x, digits=12):
    return [None if not np.isfinite(a) else float(f"{a:.{digits}g}") for a in np.asarray(x, float)]


def sampled(g):
    """每 5 根取一个；特殊行情段（横盘、跳空、一字板、零成交）逐根取。"""
    special = [*range(28, 34), *range(58, 63), *range(98, 123), *range(149, 153), *range(179, 184), *range(204, 208), N - 1]
    at = sorted({*range(0, N, 5), *special})
    series = {}
    for key, s in g.items():
        s = np.asarray(s, float)
        series[key] = dict(first=int(np.flatnonzero(np.isfinite(s))[0]), v=clean(s[at], 10))
    return at, series


if __name__ == "__main__":
    bars = make_bars()
    dump = lambda name, obj: (HERE / name).write_text(json.dumps(obj, separators=(",", ":")) + "\n")
    dump("ind-bars.json", {k: [int(a) for a in bars[k]] if k in "tv" else clean(bars[k]) for k in "tohlcv"})
    at, series = sampled(golden(bars))
    c = bars.c.to_numpy(float)
    tail = dict(ema12=talib.EMA(c, 12), dema20=talib.DEMA(c, 20), tema10=talib.TEMA(c, 10), trix12=talib.TRIX(c, 12) / 100)
    dump("ind-golden.json", dict(at=at, tail={k: float(f"{s[-1]:.12g}") for k, s in tail.items()}, series=series))
