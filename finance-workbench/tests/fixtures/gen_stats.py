"""生成 stats.js 的对照值 stats-golden.json。用法：python gen_stats.py    依赖 numpy、scipy。

ADF 这里用 numpy 最小二乘按定义另写一遍；装有 statsmodels 时再与它的 adfuller 核对。
"""
import json
import math
import pathlib

import numpy as np
from scipy import stats

HERE = pathlib.Path(__file__).parent
f = lambda x: [f(a) for a in x] if np.ndim(x) else float(f"{float(x):.13g}")


def adf_ref(x, lags=None):
    """Δx = c + b·x(-1) + Σγ·Δx(-i)。lags=None 时在同一段样本上按 AIC 选阶，再用全部样本重估。"""
    d = np.diff(x)

    def fit(p, start):
        y = d[start:]
        X = np.column_stack([x[start:-1], *[d[start - i:len(d) - i] for i in range(1, p + 1)], np.ones(len(y))])
        coef = np.linalg.lstsq(X, y, rcond=None)[0]
        e = y - X @ coef
        ssr, n, k = e @ e, len(y), X.shape[1]
        se = math.sqrt(ssr / (n - k) * np.linalg.inv(X.T @ X)[0, 0])
        return coef[0] / se, n * math.log(ssr / n) + 2 * k, n

    auto = lags is None
    if auto:
        cap = min(len(x) // 2 - 2, math.ceil(12 * (len(x) / 100) ** 0.25))
        lags = min(range(cap + 1), key=lambda p: fit(p, cap)[1])
    t, _, n = fit(lags, lags)
    crit = {}
    for key, b in {"1%": (-3.43035, -6.5393, -16.786, -79.433), "5%": (-2.86154, -2.8903, -4.234, -40.040), "10%": (-2.56677, -1.5384, -2.809, 0)}.items():
        crit[key] = b[0] + b[1] / n + b[2] / n**2 + b[3] / n**3
    c = [2.1659, 1.4412, 0.038269] if t <= -1.61 else [1.7339, 0.93202, -0.12745, -0.010368]
    p = stats.norm.cdf(sum(a * t**i for i, a in enumerate(c)))
    try:
        from statsmodels.tsa.stattools import adfuller
    except ImportError:
        pass
    else:
        ref = adfuller(x) if auto else adfuller(x, maxlag=lags, autolag=None)
        np.testing.assert_allclose([t, p, lags, crit["1%"], crit["5%"], crit["10%"]], [*ref[:3], *ref[4].values()], rtol=1e-7)
    return dict(t=f(t), p=f(p), lags=lags, n=n, crit={k: f(v) for k, v in crit.items()})


if __name__ == "__main__":
    r = np.random.RandomState(7)
    x = np.round(r.standard_t(4, 80) * 0.01, 6)
    y = np.round(0.6 * x + r.normal(0.0005, 0.008, 80), 6)
    z = np.round(-0.3 * x + r.normal(0, 0.01, 80), 6)
    # 增量带自相关的随机游走，AIC 应选出非零阶
    step = [0.0, 0.0]
    for e in r.normal(0, 1, 250):
        step.append(0.5 * step[-1] - 0.3 * step[-2] + e)
    walk = np.round(100 + np.cumsum(step[2:]), 4)
    ar = [0.0]
    for e in r.normal(0, 1, 249):
        ar.append(0.85 * ar[-1] + e)
    ar = np.round(ar, 4)

    ps = [0, 0.01, 0.05, 0.25, 0.5, 0.75, 0.95, 0.999, 1]
    lr = stats.linregress(x, y)
    resid = y - lr.intercept - lr.slope * x
    m = np.array([[4.0, 1.2, -0.5], [1.2, 3.0, 0.8], [-0.5, 0.8, 2.0]])
    rolling = [np.corrcoef(x[i - 19:i + 1], y[i - 19:i + 1])[0, 1] for i in range(19, 80)]
    v, ewma = x[0] ** 2, []
    for a in x:
        v = 0.94 * v + 0.06 * a * a
        ewma.append(math.sqrt(v))
    counts, edges = np.histogram(x, 12)
    c = x - x.mean()
    lag_std = [np.std(walk[k:] - walk[:-k]) for k in range(2, 21)]
    phi = np.polyfit(ar[:-1], ar[1:], 1)[0]
    zs = [-37, -20, -8, -3.5, -1.2, -0.3, 0, 1e-9, 0.4, 1, 2.5, 6, 9]
    qs = [1e-300, 1e-50, 1e-9, 0.001, 0.025, 0.07, 0.3, 0.5, 0.6, 0.925, 0.99, 1 - 1e-12]

    out = dict(
        x=f(x), y=f(y), z=f(z), walk=f(walk), ar=f(ar),
        mean=f(x.mean()), median=f(np.median(x)), var=f(x.var(ddof=1)), std=f(x.std(ddof=1)), std0=f(x.std()),
        skew=f(stats.skew(x, bias=False)), skew_pop=f(stats.skew(x)), kurt=f(stats.kurtosis(x, bias=False)), kurt_pop=f(stats.kurtosis(x)),
        quantile=[[p, f(np.quantile(x, p))] for p in ps],
        cov=f(np.cov([x, y, z])), corr=f(np.corrcoef([x, y, z])),
        linreg=dict(a=f(lr.intercept), b=f(lr.slope), r2=f(lr.rvalue**2), se=f(lr.stderr), t=f(lr.slope / lr.stderr), n=80,
                    seA=f(lr.intercept_stderr), tA=f(lr.intercept / lr.intercept_stderr), s=f(math.sqrt(resid @ resid / 78))),
        jb=dict(zip(["stat", "p"], map(f, stats.jarque_bera(x)))),
        acf=[f(c[k:] @ c[:-k] / (c @ c)) for k in range(1, 6)],
        rolling_corr=f(rolling), ewma=f(ewma), hist=dict(n=counts.tolist(), edges=f(edges)),
        cdf=[[a, f(stats.norm.cdf(a))] for a in zs], pdf=[[a, f(stats.norm.pdf(a))] for a in (-3, 0, 1.7)], inv=[[a, f(stats.norm.ppf(a))] for a in qs],
        adf={"walk": adf_ref(walk), "ar": adf_ref(ar), "ar_lag2": adf_ref(ar, 2), "ret_lag0": adf_ref(x, 0)},
        half_life=f(math.log(0.5) / math.log(phi)), hurst=f(np.polyfit(np.log(np.arange(2, 21)), np.log(lag_std), 1)[0]),
        matrix=dict(a=f(m), inv=f(np.linalg.inv(m)), chol=f(np.linalg.cholesky(m)), b=[1, -2, 0.5], solve=f(np.linalg.solve(m, [1, -2, 0.5])), square=f(m @ m)),
    )
    (HERE / "stats-golden.json").write_text(json.dumps(out, separators=(",", ":")) + "\n")
