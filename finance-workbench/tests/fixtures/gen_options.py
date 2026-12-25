"""用 QuantLib / SciPy 生成 options.js 的对照值 → opt-golden.json

运行：<venv>/bin/python tests/fixtures/gen_options.py
依赖：numpy scipy QuantLib
"""
import json
import math
from pathlib import Path

import numpy as np
import QuantLib as ql
from scipy import integrate, optimize, special

OUT = Path(__file__).with_name('opt-golden.json')
rng = np.random.default_rng(20261225)
KIND = {'call': ql.Option.Call, 'put': ql.Option.Put}
TODAY = ql.Date(1, 1, 2026)
ql.Settings.instance().evaluationDate = TODAY
DC = ql.Actual365Fixed()


def diff(f, x, rel=2e-3):
    """六阶中心差分"""
    h = x * rel
    return (45 * (f(x + h) - f(x - h)) - 9 * (f(x + 2 * h) - f(x - 2 * h)) + (f(x + 3 * h) - f(x - 3 * h))) / (60 * h)


# ---------- 欧式：BlackCalculator 直接接受任意 T ----------

def calc(payoff, S, T, r, q, v):
    return ql.BlackCalculator(payoff, S * math.exp((r - q) * T), v * math.sqrt(T), math.exp(-r * T))


def european(type_, S, K, T, r, q, v):
    """返回按 options.js 口径换算的价格和希腊值"""
    payoff = ql.PlainVanillaPayoff(KIND[type_], K)
    c = calc(payoff, S, T, r, q, v)
    # QuantLib 1.44 的 volga() 比定义多除了一个 √T，这里改用 vega 对波动率的数值微分
    volga = diff(lambda x: calc(payoff, S, T, r, q, x).vega(T), v)
    charm = -diff(lambda t: calc(payoff, S, t, r, q, v).delta(S), T)
    # itmCashProbability() 不分认购认沽，返回的都是 N(d2)
    n2 = c.itmCashProbability()
    return dict(price=c.value(), delta=c.delta(S), gamma=c.gamma(S), theta=c.theta(S, T) / 365,
                vega=c.vega(T) / 100, rho=c.rho(T) / 100, phi=c.dividendRho(T) / 100,
                vanna=c.vanna(S, T) / 100, volga=volga / 1e4, charm=charm / 365,
                itm=n2 if type_ == 'call' else 1 - n2)


def bs_cases():
    out = []
    for i in range(80):
        type_ = ('call', 'put')[i % 2]
        T = float(rng.choice([1 / 365, 7 / 365, 30 / 365, 0.25, 0.5, 1, 2, 5, 10]))
        v = float(rng.choice([0.05, 0.12, 0.2, 0.35, 0.6, 1.2]))
        r = float(rng.choice([-0.01, 0.0, 0.02, 0.05, 0.1]))
        q = float(rng.choice([0.0, 0.01, 0.03, 0.08]))
        S = float(rng.choice([2.9, 42.0, 100.0, 3900.0]))
        z = float(rng.uniform(-2.5, 2.5))
        K = round(S * math.exp(z * v * math.sqrt(T)), 3)
        out.append(dict(type=type_, S=S, K=K, T=T, r=r, q=q, v=v, out=european(type_, S, K, T, r, q, v)))
    return out


def tail_cases():
    xs = [-37, -30, -20, -12, -8, -6, -5.6568, -5, -3, -1.5, -0.7, -0.67448975, -0.5, -1e-3, 0, 1e-3, 0.6, 1, 2.5, 5.7, 8]
    return [dict(x=x, p=float(special.ndtr(x))) for x in xs]


def black_cases():
    out = []
    for type_ in ('call', 'put'):
        for F, K, T, r, v in [(20, 20, 4 / 12, 0.09, 0.25), (3600, 3400, 0.4, 0.02, 0.18), (75, 90, 1.5, 0.03, 0.4), (0.9, 1.1, 0.1, 0.0, 0.8)]:
            def price(t):
                return ql.BlackCalculator(ql.PlainVanillaPayoff(KIND[type_], K), F, v * math.sqrt(t), math.exp(-r * t)).value()
            c = ql.BlackCalculator(ql.PlainVanillaPayoff(KIND[type_], K), F, v * math.sqrt(T), math.exp(-r * T))
            out.append(dict(type=type_, F=F, K=K, T=T, r=r, v=v, out=dict(
                price=c.value(), delta=c.deltaForward(), gamma=c.gammaForward(), vega=c.vega(T) / 100,
                theta=-diff(price, T) / 365, rho=-T * c.value() / 100)))
    return out


# ---------- 需要日期的引擎：T 取整天数，Actual/365 ----------

def process(S, r, q, v):
    return ql.BlackScholesMertonProcess(
        ql.QuoteHandle(ql.SimpleQuote(S)),
        ql.YieldTermStructureHandle(ql.FlatForward(TODAY, q, DC)),
        ql.YieldTermStructureHandle(ql.FlatForward(TODAY, r, DC)),
        ql.BlackVolTermStructureHandle(ql.BlackConstantVol(TODAY, ql.NullCalendar(), v, DC)))


def crr(type_, S, K, T, r, q, v, n, american):
    """独立的 numpy 版 CRR，用于逐位比对"""
    w = 1 if type_ == 'call' else -1
    dt = T / n
    u = math.exp(v * math.sqrt(dt))
    p = (math.exp((r - q) * dt) - 1 / u) / (u - 1 / u)
    disc = math.exp(-r * dt)
    val = np.maximum(w * (S * u ** (2 * np.arange(n + 1) - n) - K), 0)
    for i in range(n - 1, -1, -1):
        val = disc * (p * val[1:] + (1 - p) * val[:-1])
        if american:
            val = np.maximum(val, w * (S * u ** (2 * np.arange(i + 1) - i) - K))
    return float(val[0])


def american_cases():
    out = []
    for i in range(24):
        type_ = ('put', 'call')[i % 2]
        S, days = 100.0, int(rng.choice([30, 91, 182, 365, 730]))
        K = float(rng.choice([80, 90, 100, 110, 125]))
        r, q, v = float(rng.choice([0.01, 0.04, 0.08])), float(rng.choice([0.0, 0.03, 0.07])), float(rng.choice([0.12, 0.25, 0.5]))
        T = days / 365
        opt = ql.VanillaOption(ql.PlainVanillaPayoff(KIND[type_], K), ql.AmericanExercise(TODAY, TODAY + days))
        opt.setPricingEngine(ql.QdFpAmericanEngine(process(S, r, q, v), ql.QdFpAmericanEngine.highPrecisionScheme()))
        out.append(dict(type=type_, S=S, K=K, T=T, r=r, q=q, v=v, american=opt.NPV(),
                        crr101=crr(type_, S, K, T, r, q, v, 101, True), crr100e=crr(type_, S, K, T, r, q, v, 100, False)))
    return out


def barrier_cases():
    types = {'down-in': ql.Barrier.DownIn, 'down-out': ql.Barrier.DownOut, 'up-in': ql.Barrier.UpIn, 'up-out': ql.Barrier.UpOut}
    out = []
    for kind, code in types.items():
        for type_ in ('call', 'put'):
            for K in (80.0, 100.0, 108.0, 125.0):
                H = {'d': (90.0, 98.0), 'u': (108.0, 120.0)}[kind[0]]
                for h in H:
                    days, r, q, v = [(182, 0.08, 0.04, 0.25), (365, 0.02, 0.05, 0.35), (45, 0.03, 0.0, 0.15)][int(rng.integers(3))]
                    opt = ql.BarrierOption(code, h, 0.0, ql.PlainVanillaPayoff(KIND[type_], K), ql.EuropeanExercise(TODAY + days))
                    opt.setPricingEngine(ql.AnalyticBarrierEngine(process(100.0, r, q, v)))
                    out.append(dict(kind=kind, type=type_, S=100.0, K=K, H=h, T=days / 365, r=r, q=q, v=v, price=opt.NPV()))
    return out


def digital_cases():
    out = []
    for i in range(8):
        type_ = ('call', 'put')[i % 2]
        S, K = 100.0, float(rng.choice([85, 100, 115]))
        T, r, q, v = float(rng.choice([0.1, 0.75, 2])), float(rng.choice([0.0, 0.06])), float(rng.choice([0.0, 0.04])), float(rng.choice([0.15, 0.35]))
        for kind, payoff in (('cash', ql.CashOrNothingPayoff(KIND[type_], K, 10.0)), ('asset', ql.AssetOrNothingPayoff(KIND[type_], K))):
            c = calc(payoff, S, T, r, q, v)
            out.append(dict(kind=kind, type=type_, S=S, K=K, T=T, r=r, q=q, v=v, payout=10.0, out=dict(
                price=c.value(), delta=c.delta(S), gamma=c.gamma(S), theta=c.theta(S, T) / 365, vega=c.vega(T) / 100, rho=c.rho(T) / 100)))
    return out


def asian_cases():
    """观察日取整天。几何平均对照闭式解；算术平均对照 QuantLib 带控制变量的蒙特卡洛（200 万条路径）"""
    out = []
    for type_, K, n, gap, r, q, v in [('call', 100, 12, 30, 0.05, 0.0, 0.2), ('put', 105, 52, 7, 0.03, 0.02, 0.35), ('call', 110, 4, 91, 0.02, 0.05, 0.5),
                                      ('put', 90, 10, 20, 0.0, 0.0, 0.3), ('call', 95, 26, 14, 0.08, 0.01, 0.15)]:
        T = n * gap / 365
        dates = [TODAY + gap * (i + 1) for i in range(n)]
        payoff, ex = ql.PlainVanillaPayoff(KIND[type_], K), ql.EuropeanExercise(dates[-1])
        proc = process(100.0, r, q, v)
        geo = ql.DiscreteAveragingAsianOption(ql.Average.Geometric, 1.0, 0, dates, payoff, ex)
        geo.setPricingEngine(ql.AnalyticDiscreteGeometricAveragePriceAsianEngine(proc))
        ari = ql.DiscreteAveragingAsianOption(ql.Average.Arithmetic, 0.0, 0, dates, payoff, ex)
        ari.setPricingEngine(ql.MCDiscreteArithmeticAPEngine(proc, 'pseudorandom', False, False, True, 2_000_000, None, None, 42))
        out.append(dict(type=type_, S=100.0, K=float(K), T=T, r=r, q=q, v=v, steps=n, geo=geo.NPV(), arith=ari.NPV(), se=ari.errorEstimate()))
    return out


# ---------- 多腿策略：独立实现定价，scipy 求根和积分 ----------

def value(leg, S, t, r, q):
    if leg['type'] == 'stock':
        return S
    left = max(0.0, leg['T'] - t)
    w = 1 if leg['type'] == 'call' else -1
    if left == 0:
        return max(0.0, w * (S - leg['K']))
    return calc(ql.PlainVanillaPayoff(KIND[leg['type']], leg['K']), S, left, r, q, leg['v']).value()


def strategy_cases():
    def leg(type_, side, qty, K, T, v):
        prem = 100.0 if type_ == 'stock' else value(dict(type=type_, K=K, T=T, v=v), 100.0, 0, 0.03, 0.01)
        return dict(type=type_, side=side, qty=qty, K=K, T=T, v=v, premium=round(prem, 4))
    m = 1 / 12
    sets = {
        'callSpread': [leg('call', 1, 1, 100, 3 * m, 0.22), leg('call', -1, 1, 110, 3 * m, 0.2)],
        'condor': [leg('put', 1, 1, 80, 2 * m, 0.3), leg('put', -1, 1, 90, 2 * m, 0.27), leg('call', -1, 1, 110, 2 * m, 0.22), leg('call', 1, 1, 120, 2 * m, 0.21)],
        'calendar': [leg('call', -1, 1, 100, m, 0.25), leg('call', 1, 1, 100, 4 * m, 0.24)],
        'diagonal': [leg('call', 1, 2, 90, 6 * m, 0.28), leg('call', -1, 2, 105, m, 0.24)],
        'covered': [leg('stock', 1, 1, 0, 0, 0), leg('call', -1, 1, 108, 2 * m, 0.25)],
        'ratio': [leg('put', 1, 1, 100, 2 * m, 0.25), leg('put', -1, 3, 92, 2 * m, 0.28)],
        'straddle': [leg('call', 1, 1, 100, 3 * m, 0.3), leg('put', 1, 1, 100, 3 * m, 0.3)],
    }
    r, q, out = 0.03, 0.01, []
    for name, legs in sets.items():
        near = min(l['T'] for l in legs if l['type'] != 'stock')
        for frac in (1.0, 0.5):
            t = near * frac

            def pnl(S):
                return sum(l['side'] * l['qty'] * (value(l, S, t, r, q) - l['premium']) for l in legs)
            grid = np.unique(np.concatenate([np.linspace(1e-9, 400, 4001), [l['K'] for l in legs if l['K']]]))
            ys = np.array([pnl(s) for s in grid])
            roots = [optimize.brentq(pnl, a, b, xtol=1e-13) for a, b, ya, yb in zip(grid, grid[1:], ys, ys[1:]) if ya * yb < 0]
            vol = sum(l['qty'] * l['v'] for l in legs if l['type'] != 'stock') / sum(l['qty'] for l in legs if l['type'] != 'stock')
            sd, mu = vol * math.sqrt(t), math.log(100) + (r - q - vol * vol / 2) * t

            def dens(z):
                return math.exp(-z * z / 2) / math.sqrt(2 * math.pi) * (pnl(math.exp(mu + sd * z)) > 0)
            cuts = sorted([-9, 9] + [(math.log(x) - mu) / sd for x in roots])
            prob = sum(integrate.quad(dens, a, b, epsabs=1e-13)[0] for a, b in zip(cuts, cuts[1:]))
            out.append(dict(name=name, legs=legs, t=t, r=r, q=q, roots=roots, prob=prob,
                            points=[[s, pnl(s)] for s in (1e-9, 60.0, 85.0, 97.3, 100.0, 104.1, 118.0, 160.0)]))
    return out


data = dict(
    about='gen_options.py 生成；QuantLib ' + ql.__version__,
    cdf=tail_cases(), bs=bs_cases(), black76=black_cases(), american=american_cases(),
    barrier=barrier_cases(), digital=digital_cases(), asian=asian_cases(), strategy=strategy_cases(),
)


def short(x):
    """浮点数保留 14 位有效数字，控制文件大小"""
    if isinstance(x, float):
        return float(f'{x:.14g}')
    if isinstance(x, dict):
        return {k: short(v) for k, v in x.items()}
    return [short(v) for v in x] if isinstance(x, (list, tuple)) else x


OUT.write_text(json.dumps(short(data), ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf8')
print(OUT, OUT.stat().st_size, {k: len(v) for k, v in data.items() if isinstance(v, list)})
