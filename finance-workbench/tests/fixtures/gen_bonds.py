"""用 QuantLib / SciPy 生成 bonds.js 的对照值 → bond-golden.json

运行：<venv>/bin/python tests/fixtures/gen_bonds.py
依赖：numpy scipy QuantLib
"""
import json
import math
from pathlib import Path

import numpy as np
import QuantLib as ql
from scipy import interpolate, optimize

OUT = Path(__file__).with_name('bond-golden.json')
rng = np.random.default_rng(7)
NULL = ql.NullCalendar()
FREQ = {1: ql.Annual, 2: ql.Semiannual, 4: ql.Quarterly}


def d(iso):
    y, m, day = map(int, iso.split('-'))
    return ql.Date(day, m, y)


def iso(x):
    return f'{x.year():04d}-{x.month():02d}-{x.dayOfMonth():02d}'


def day_cases():
    out = []
    usa, isda = ql.Thirty360(ql.Thirty360.USA), ql.ActualActual(ql.ActualActual.ISDA)
    special = [('2023-02-28', '2023-08-31'), ('2024-02-29', '2025-02-28'), ('2023-01-31', '2023-03-31'), ('2023-01-30', '2023-02-28'), ('2023-12-31', '2024-02-29')]
    base = ql.Date(1, 1, 2019)
    pairs = [(d(a), d(b)) for a, b in special]
    pairs += [(base + int(a), base + int(a) + int(n)) for a, n in zip(rng.integers(0, 2500, 25), rng.integers(1, 1500, 25))]
    for a, b in pairs:
        out.append([iso(a), iso(b), usa.dayCount(a, b), b - a, isda.yearFraction(a, b)])
    return out


def bond_cases():
    """30/360 与 ACT/ACT 直接用 QuantLib；按 ICMA 全程复利（lastSimple:false）

    付息日含 2 月末时只用 ACT/ACT：QuantLib 的 30/360 会把 11-30→2-28 算成 88 天并据此改变票息，
    而市场惯例是每期票息固定为 年息/freq。
    """
    out = []
    mats = ['2028-03-15', '2031-08-31', '2036-02-29', '2046-06-30', '2027-01-31', '2026-11-20', '2055-10-31', '2030-12-31']
    for i, mat in enumerate(mats * 3):
        freq = (1, 2, 4)[i % 3] if i % 4 else 2
        conv = 'ACT/ACT' if mat[5:7] in ('02', '08') and mat[8:] != '15' else ('30/360', 'ACT/ACT')[i % 2]
        settle = ql.Date(5, 1, 2026) + int(rng.integers(0, 300))
        coupon, y = round(float(rng.uniform(0, 0.07)), 4), round(float(rng.uniform(-0.005, 0.09)), 5)
        end = d(mat)
        ql.Settings.instance().evaluationDate = settle
        sch = ql.Schedule(end - ql.Period(40, ql.Years), end, ql.Period(FREQ[freq]), NULL, ql.Unadjusted, ql.Unadjusted, ql.DateGeneration.Backward, ql.Date.isEndOfMonth(end))
        dc = ql.Thirty360(ql.Thirty360.USA) if conv == '30/360' else ql.ActualActual(ql.ActualActual.ISMA, sch)
        bond = ql.FixedRateBond(0, 100.0, sch, [coupon], dc)
        args = (dc, ql.Compounded, FREQ[freq], settle)
        fn = ql.BondFunctions
        clean, accrued = fn.cleanPrice(bond, y, *args), bond.accruedAmount(settle)
        rate = ql.InterestRate(y, dc, ql.Compounded, FREQ[freq])
        future = [c for c in bond.cashflows() if c.date() > settle]
        out.append(dict(
            settle=iso(settle), maturity=mat, freq=freq, conv=conv, coupon=coupon, ytm=y,
            clean=clean, accrued=accrued,
            macaulay=fn.duration(bond, rate, ql.Duration.Macaulay, settle),
            modified=fn.duration(bond, rate, ql.Duration.Modified, settle),
            convexity=fn.convexity(bond, rate, settle),
            dates=sorted({iso(c.date()) for c in future})[:3], count=len({iso(c.date()) for c in future})))
    return out


def excel_price(settle, prev, nxt, n, coupon, y, freq, basis):
    """Excel PRICE 文档公式，独立实现，用于 ACT/360（basis 2）与 ACT/365（basis 3）及最后一期单利"""
    e = {'ACT/360': 360, 'ACT/365': 365}[basis] / freq
    a, dsc = settle - prev, nxt - settle
    c, w = 100 * coupon / freq, dsc / e
    if n == 1:
        return (100 + c) / (1 + w * y / freq) - c * a / e, c * a / e
    pv = sum(c / (1 + y / freq) ** (k + w) for k in range(n)) + 100 / (1 + y / freq) ** (n - 1 + w)
    return pv - c * a / e, c * a / e


def excel_cases():
    out = []
    for basis in ('ACT/360', 'ACT/365'):
        for settle, prev, nxt, n, freq in [('2026-04-10', '2025-12-15', '2026-06-15', 9, 2), ('2026-12-01', '2026-03-20', '2027-03-20', 1, 1), ('2026-09-01', '2026-08-31', '2026-11-30', 5, 4)]:
            end = d(nxt) + ql.Period((n - 1) * 12 // freq, ql.Months)
            if ql.Date.isEndOfMonth(d(nxt)):
                end = ql.Date.endOfMonth(end)
            clean, accrued = excel_price(d(settle), d(prev), d(nxt), n, 0.042, 0.035, freq, basis)
            out.append(dict(settle=settle, maturity=iso(end), freq=freq, conv=basis, coupon=0.042, ytm=0.035, clean=clean, accrued=accrued))
    return out


PAR = [(1, 0.0168), (2, 0.0185), (3, 0.0197), (5, 0.0221), (7, 0.0243), (10, 0.0262), (20, 0.0301), (30, 0.0312)]


def curve_case():
    """平价曲线剥离、Z 利差：Thirty360 让整年的 t 恰为整数"""
    today = ql.Date(15, 6, 2026)
    ql.Settings.instance().evaluationDate = today
    dc = ql.Thirty360(ql.Thirty360.BondBasis)
    helpers = []
    for t, r in PAR:
        sch = ql.Schedule(today, today + ql.Period(t, ql.Years), ql.Period(ql.Annual), NULL, ql.Unadjusted, ql.Unadjusted, ql.DateGeneration.Backward, False)
        helpers.append(ql.FixedRateBondHelper(ql.QuoteHandle(ql.SimpleQuote(100.0)), 0, 100.0, sch, [r], dc))
    curve = ql.PiecewiseLogLinearDiscount(today, helpers, dc)
    curve.enableExtrapolation()
    ts = [0.5, 1, 1.5, 4, 6.25, 10, 13, 25, 30]
    at = [today + ql.Period(int(round(t * 360)), ql.Days) for t in ts]
    rows = [[dc.yearFraction(today, x), curve.discount(x)] for x in at]
    nodes = [[t, curve.discount(today + ql.Period(t, ql.Years))] for t, _ in PAR]

    sch = ql.Schedule(today, today + ql.Period(8, ql.Years), ql.Period(ql.Annual), NULL, ql.Unadjusted, ql.Unadjusted, ql.DateGeneration.Backward, False)
    bond = ql.FixedRateBond(0, 100.0, sch, [0.04], dc)
    spreads = {}
    for name, comp in (('annual', ql.Compounded), ('cont', ql.Continuous)):
        spreads[name] = ql.BondFunctions.zSpread(bond, ql.BondPrice(104.0, ql.BondPrice.Clean), curve, dc, comp, ql.Annual, today, 1e-14, 1000, 0.01)

    z = [-math.log(df) / t for t, df in nodes]
    pchip = interpolate.PchipInterpolator([t for t, _ in nodes], z)
    cubic = [[t, float(math.exp(pchip(t)) - 1)] for t in (1, 1.3, 2.5, 4, 6, 8.5, 14, 27, 30)]
    return dict(par=PAR, nodes=nodes, discount=rows, zspread=spreads, cubic=cubic)


def ns_case():
    """带噪声的曲线：全局最优残差由多起点非线性最小二乘给出"""
    t = np.array([0.25, 0.5, 1, 2, 3, 5, 7, 10, 15, 20, 30])
    r = np.array([0.0142, 0.0149, 0.0158, 0.0171, 0.0183, 0.0206, 0.0229, 0.0241, 0.0268, 0.0279, 0.0275])

    def ns(p, sv):
        x = t / p[3]
        l1 = (1 - np.exp(-x)) / x
        y = p[0] + p[1] * l1 + p[2] * (l1 - np.exp(-x))
        if sv:
            x2 = t / p[5]
            y = y + p[4] * ((1 - np.exp(-x2)) / x2 - np.exp(-x2))
        return y

    out = dict(points=[[float(a), float(b)] for a, b in zip(t, r)])
    for name, sv in (('ns', False), ('nss', True)):
        best = min((optimize.least_squares(lambda p: (ns(p, sv) - r) * 1e4, [0.03, -0.015, 0.0, a] + ([0.0, b] if sv else []),
                                           bounds=([-1, -1, -1, 0.1] + ([-1, 0.1] if sv else []), [1, 1, 1, 30] + ([1, 30] if sv else [])),
                                           xtol=1e-15, ftol=1e-15, gtol=1e-15, x_scale=[0.01, 0.01, 0.01, 1] + ([0.01, 1] if sv else []), max_nfev=5000).cost
                    for a in (0.3, 1, 3, 8) for b in ((0.5, 2, 6, 15, 25) if sv else (0,))))
        out[name] = math.sqrt(2 * best / len(t)) / 1e4
    return out


data = dict(about='gen_bonds.py 生成；QuantLib ' + ql.__version__, days=day_cases(), bonds=bond_cases(), excel=excel_cases(), curve=curve_case(), ns=ns_case())
OUT.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf8')
print(OUT.name, OUT.stat().st_size)
