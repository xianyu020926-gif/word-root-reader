"""风险指标对照值（numpy / scipy）。运行：python gen_risk.py  →  risk-golden.json"""
import json
import numpy as np
from pathlib import Path
from scipy import stats

rs = np.random.default_rng(11)
r = np.round(stats.t(5).rvs(400, random_state=rs) * 0.009 + 0.0004, 6)
out = {"rets": r.tolist(), "single": {}}
for c in (0.9, 0.95, 0.99):
    q, z = np.quantile(r, 1 - c), stats.norm.ppf(1 - c)
    m, s = r.mean(), r.std(ddof=1)
    S, K = stats.skew(r), stats.kurtosis(r)
    zc = z + (z**2 - 1) * S / 6 + (z**3 - 3 * z) * K / 24 - (2 * z**3 - 5 * z) * S**2 / 36
    out["single"][str(c)] = {"varHist": -q, "cvarHist": -r[r <= q].mean(), "varParam": -(m + z * s), "cvarParam": -m + s * stats.norm.pdf(z) / (1 - c), "varCF": -(m + zc * s)}

A = rs.normal(size=(5, 5)); cov = np.round(A @ A.T * 1e-4 + np.diag(rs.uniform(1e-4, 4e-4, 5)), 9)
w = np.array([0.3, 0.25, 0.2, 0.15, 0.1])
vol = float(np.sqrt(w @ cov @ w)); mc = cov @ w / vol
out["port"] = {"cov": cov.tolist(), "w": w.tolist(), "vol": vol, "mc": mc.tolist(), "cc": (w * mc).tolist(), "var95": -stats.norm.ppf(0.05) * vol}

n = 60
hist = np.full(len(r), np.nan)
for t in range(n, len(r)): hist[t] = -np.quantile(r[t - n:t], 0.05)
hit = (r[n:] < -hist[n:]).astype(int); x, N, p = int(hit.sum()), len(hit), 0.05
ll = lambda k, n, p: stats.binom.logpmf(k, n, p)
lr = -2 * (ll(x, N, p) - ll(x, N, x / N))
a, b = hit[:-1], hit[1:]
n00, n01, n10, n11 = [int(((a == i) & (b == j)).sum()) for i in (0, 1) for j in (0, 1)]
L = lambda s, h, q: (s * np.log(1 - q) if s else 0) + (h * np.log(q) if h else 0)
lri = -2 * (L(n00 + n10, n01 + n11, (n01 + n11) / (N - 1)) - L(n00, n01, n01 / (n00 + n01)) - (L(n10, n11, n11 / (n10 + n11)) if n10 + n11 else 0))
out["backtest"] = {"n": n, "last": float(hist[-1]), "breaches": x, "lr": float(lr), "p": float(stats.chi2.sf(lr, 1)), "counts": [n00, n01, n10, n11], "lrInd": float(lri), "pInd": float(stats.chi2.sf(lri, 1)), "pCC": float(stats.chi2.sf(lr + lri, 2))}
# 储蓄与退休计划：numpy 独立模拟（montecarlo.test.mjs 用）
def plan(start, monthly, years, mu, sigma, inflation, withdrawAfter, withdraw, N=200000):
    g, v, dead = np.random.default_rng(1), np.full(N, float(start)), np.zeros(N, int)
    d, s = (np.log1p(mu) - sigma**2 / 2) / 12, sigma / 12**0.5
    for m in range(1, years * 12 + 1):
        if m > withdrawAfter * 12:
            need = withdraw * (1 + inflation) ** ((m - 1) / 12)
            dead[(dead == 0) & (v < need)] = m
            v = np.where(dead > 0, 0, v - need)
        v = v * np.exp(d + s * g.standard_normal(N)) + (monthly if m <= withdrawAfter * 12 else 0)
    return {"successRate": float((dead == 0).mean()), "ruinAge": float(np.median(dead[dead > 0]) / 12), "p75": float(np.quantile(v, 0.75)), "p95": float(np.quantile(v, 0.95))}

out["plans"] = [{"opt": o, **plan(**o)} for o in (
    dict(start=1e6, monthly=0, years=30, mu=0.05, sigma=0.12, inflation=0.02, withdrawAfter=0, withdraw=4000),
    dict(start=1e5, monthly=3000, years=45, mu=0.055, sigma=0.14, inflation=0.02, withdrawAfter=25, withdraw=5000))]
Path(__file__).with_name("risk-golden.json").write_text(json.dumps(out, separators=(",", ":")))
print(out["backtest"], out["plans"])
