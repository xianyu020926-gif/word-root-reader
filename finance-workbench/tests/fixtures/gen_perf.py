"""生成 perf.js 的对照值 perf-golden.json。用法：python gen_perf.py    依赖 numpy、pandas、scipy。"""
import json
import math
import pathlib

import numpy as np
import pandas as pd
from scipy import stats

HERE = pathlib.Path(__file__).parent
f = lambda x: [f(a) for a in x] if np.ndim(x) else None if not np.isfinite(x) else float(f"{float(x):.13g}")
RF, PPY = 0.02, 252

if __name__ == "__main__":
    r = np.random.RandomState(11)
    days = pd.bdate_range("2023-03-06", periods=330)
    mkt = r.normal(0.0003, 0.011, 330)
    bench = pd.Series(np.round(3000 * np.exp(np.cumsum(mkt)), 2), index=days)
    nav = pd.Series(np.round(np.exp(np.cumsum(0.8 * mkt + r.normal(0.0002, 0.006, 330))), 5), index=days)
    ret, rb = nav.pct_change().dropna(), bench.pct_change().dropna()
    rfp = (1 + RF) ** (1 / PPY) - 1
    years = (days[-1] - days[0]) / pd.Timedelta(days=365.2425)
    dd = nav / nav.cummax() - 1
    cagr = (nav.iloc[-1] / nav.iloc[0]) ** (1 / years) - 1
    ex, diff = ret - rfp, ret - rb
    q = np.quantile(ret, 0.05)
    fit = stats.linregress(rb - rfp, ret - rfp)
    geo = lambda s: stats.gmean(1 + s) - 1

    # 回撤明细：以“回到前高”切段，逐段取最低点
    group = (nav >= nav.cummax()).cumsum()
    rows = []
    for _, seg in nav.groupby(group):
        if len(seg) == 1:
            continue
        end = nav.index.get_loc(seg.index[-1]) + 1
        back = nav.index[end] if end < len(nav) else None
        rows.append(dict(peak=seg.index[0], trough=seg.idxmin(), recovery=back, depth=seg.min() / seg.iloc[0] - 1, days=((back or nav.index[-1]) - seg.index[0]).days))
    rows.sort(key=lambda a: a["depth"])
    iso = lambda d: None if d is None else d.strftime("%Y-%m-%d")
    first = rows[0]
    loc = nav.index.get_loc

    def periods(rule):
        last = nav.resample(rule).last()
        base = last.shift()
        base.iloc[0] = nav.iloc[0]
        return last / base - 1

    out = dict(
        times=[iso(d) for d in days], nav=f(nav), bench=f(bench),
        perf=dict(
            total=f(nav.iloc[-1] / nav.iloc[0] - 1), cagr=f(cagr), vol=f(ret.std() * math.sqrt(PPY)), sharpe=f(ex.mean() / ret.std() * math.sqrt(PPY)),
            sortino=f(ex.mean() / math.sqrt((ex.clip(upper=0) ** 2).mean()) * math.sqrt(PPY)), calmar=f(cagr / -dd.min()), maxDD=f(dd.min()),
            ddLength=loc(first["recovery"] or nav.index[-1]) - loc(first["peak"]), ddDays=first["days"],
            best=f(ret.max()), worst=f(ret.min()), winRate=f((ret > 0).sum() / (ret != 0).sum()), skew=f(ret.skew()), kurt=f(ret.kurt()),
            var95=f(-q), cvar95=f(-ret[ret <= q].mean()), ulcer=f(math.sqrt((dd**2).mean())), omega=f(ex.clip(lower=0).sum() / -ex.clip(upper=0).sum()),
            beta=f(fit.slope), alpha=f(fit.intercept * PPY), te=f(diff.std() * math.sqrt(PPY)), ir=f(diff.mean() / diff.std() * math.sqrt(PPY)),
            corr=f(ret.corr(rb)), upCapture=f(geo(ret[rb > 0]) / geo(rb[rb > 0])), downCapture=f(geo(ret[rb < 0]) / geo(rb[rb < 0])),
        ),
        monthly=[dict(y=d.year, m=d.month, r=f(v)) for d, v in periods("ME").items()],
        yearly=[dict(y=d.year, r=f(v)) for d, v in periods("YE").items()],
        drawdowns=[dict(peak=iso(a["peak"]), trough=iso(a["trough"]), recovery=iso(a["recovery"]), depth=f(a["depth"]), days=a["days"]) for a in rows[:5]],
    )
    (HERE / "perf-golden.json").write_text(json.dumps(out, separators=(",", ":")) + "\n")
