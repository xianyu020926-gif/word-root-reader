"""组合优化对照值：scipy SLSQP（多起点）、scipy 层次聚类、numpy 版 Ledoit–Wolf 与 Black–Litterman。
运行：python gen_opt2.py  →  opt2-golden.json"""
import json
import numpy as np
from pathlib import Path
from scipy.cluster.hierarchy import linkage
from scipy.optimize import linprog, minimize
from scipy.spatial.distance import pdist

rs = np.random.default_rng(5)
rnd = lambda x, k=10: np.round(np.asarray(x, float), k).tolist()


def slsqp(f, n, lo, hi, cons=(), jac=None):
    best = None
    for k in range(12):
        x0 = np.full(n, 1 / n) if k == 0 else rs.dirichlet(np.ones(n))
        x0 = np.clip(x0, lo, hi)
        r = minimize(f, x0, jac=jac, bounds=list(zip(lo, hi)), constraints=[{"type": "eq", "fun": lambda w: w.sum() - 1}, *cons], options={"ftol": 1e-15, "maxiter": 2000})
        ok = abs(r.x.sum() - 1) < 1e-7 and all(abs(c["fun"](r.x)) < 1e-7 for c in cons)
        if ok and (best is None or r.fun < best.fun): best = r
    assert best is not None, "SLSQP 没有找到可行解"
    return best.x


def hrp(cov):
    sd = np.sqrt(np.diag(cov)); corr = cov / np.outer(sd, sd); D = np.sqrt(np.clip((1 - corr) / 2, 0, None))
    Z, n = linkage(pdist(D), "single"), len(cov)
    def leaves(i): return [i] if i < n else leaves(int(Z[i - n, 0])) + leaves(int(Z[i - n, 1]))
    order, w = leaves(2 * n - 2), np.ones(n)
    def cvar(ix):
        c = cov[np.ix_(ix, ix)]; iv = 1 / np.diag(c); iv /= iv.sum(); return iv @ c @ iv
    stack = [order]
    while stack:
        c = stack.pop()
        if len(c) < 2: continue
        a, b = c[:len(c) // 2], c[len(c) // 2:]
        al = 1 - cvar(a) / (cvar(a) + cvar(b)); w[a] *= al; w[b] *= 1 - al; stack += [a, b]
    return w


cases = []
for n, box in ((3, None), (5, None), (8, None), (6, (0.05, 0.35)), (7, (-0.2, 0.5))):
    B = rs.normal(0.8, 0.5, (n, 2)) * [0.15, 0.08]; d = rs.uniform(0.05, 0.25, n)
    cov = np.round(B @ B.T + np.diag(d**2), 8); mu = np.round(rs.uniform(0.01, 0.16, n), 4); rf = 0.02
    lo, hi = (np.zeros(n), np.ones(n)) if box is None else (np.full(n, box[0]), np.full(n, box[1]))
    var = lambda w: w @ cov @ w * 100
    mv = slsqp(var, n, lo, hi)
    ms = slsqp(lambda w: -(w @ mu - rf) / np.sqrt(w @ cov @ w), n, lo, hi)
    md = slsqp(lambda w: -(w @ np.sqrt(np.diag(cov))) / np.sqrt(w @ cov @ w), n, lo, hi)
    mk = slsqp(lambda w: -(w @ mu - w @ cov @ w / 2) * 10, n, lo, hi)
    # 可行收益范围由线性规划给出，目标只取范围内的值
    ends = [linprog(d * mu, A_eq=[np.ones(n)], b_eq=[1], bounds=list(zip(lo, hi))).x @ mu for d in (1, -1)]
    r0 = mv @ mu
    goals = [round(float(g), 6) for g in (r0 + (ends[1] - r0) * 0.35, r0 + (ends[1] - r0) * 0.8, ends[0] + (r0 - ends[0]) * 0.6)]
    tg = []
    for g in goals:
        x = slsqp(var, n, lo, hi, [{"type": "eq", "fun": lambda w, g=g: (w @ mu - g) * 10}])
        tg.append({"ret": g, "var": float(x @ cov @ x), "w": rnd(x)})
    c = {"mu": mu.tolist(), "cov": cov.tolist(), "rf": rf, "lo": lo.tolist(), "hi": hi.tolist(), "minVar": rnd(mv), "maxSharpe": rnd(ms), "maxDiv": rnd(md), "maxKelly": rnd(mk), "target": tg, "range": rnd(ends)}
    if box is None:
        def rp(w):
            rc = w * (cov @ w); return ((rc / rc.sum() - 1 / n) ** 2).sum() * 1e4
        c["riskParity"] = rnd(slsqp(rp, n, lo + 1e-6, hi)); c["hrp"] = rnd(hrp(cov))
    cases.append(c)

# Ledoit–Wolf（等相关目标 / 单位阵目标），全矩阵写法
T, n = 60, 6
F = rs.normal(size=(T, 1)); X = np.round(F * 0.01 * rs.uniform(0.5, 1.5, n) + rs.normal(size=(T, n)) * 0.01 * rs.uniform(0.5, 2.5, n), 6)
Y = X - X.mean(0); S = Y.T @ Y / T; sd = np.sqrt(np.diag(S)); R = S / np.outer(sd, sd); rb = (R.sum() - n) / (n * (n - 1))
Fc = rb * np.outer(sd, sd); np.fill_diagonal(Fc, np.diag(S))
Pm = (Y**2).T @ (Y**2) / T - S**2
Th = (Y**3).T @ Y / T - np.diag(S)[:, None] * S
rho = np.trace(Pm) + rb * (np.outer(1 / sd, sd) * Th * (1 - np.eye(n))).sum()
k = np.clip((Pm.sum() - rho) / ((Fc - S) ** 2).sum() / T, 0, 1)
mI = np.trace(S) / n * np.eye(n); ki = min(1, Pm.sum() / T / ((S - mI) ** 2).sum()); J = T / (T - 1)
lw = {"list": X.T.tolist(), "corr": {"intensity": float(k), "cov": rnd((k * Fc + (1 - k) * S) * J, 14)}, "identity": {"intensity": float(ki), "cov": rnd((ki * mI + (1 - ki) * S) * J, 14)}}

# Black–Litterman：标准的逆矩阵公式
C = np.array(cases[1]["cov"]); m = 5; wm = np.array([.3, .25, .2, .15, .1]); P = np.array([[1, -1, 0, 0, 0], [0, 0, 1, 0, 0.]]); Q = np.array([.02, .07]); conf = np.array([.3, .8]); tau, de = 0.05, 2.5
Om = np.diag((1 / conf - 1) * np.diag(P @ (tau * C) @ P.T)); iS = np.linalg.inv(tau * C); M = np.linalg.inv(iS + P.T @ np.linalg.inv(Om) @ P)
bl = {"case": 1, "wMkt": wm.tolist(), "P": P.tolist(), "Q": Q.tolist(), "conf": conf.tolist(), "mu": rnd(M @ (iS @ (de * C @ wm) + P.T @ np.linalg.inv(Om) @ Q), 12), "cov": rnd(C + M, 12)}
Path(__file__).with_name("opt2-golden.json").write_text(json.dumps({"cases": cases, "lw": lw, "bl": bl}, separators=(",", ":")))
print([len(c["mu"]) for c in cases], k, ki, bl["mu"])
