"""用 numpy_financial / pyxirr 生成 tvm.js 的对照值 → tvm-golden.json

运行：<venv>/bin/python tests/fixtures/gen_tvm.py
依赖：numpy numpy_financial pyxirr
"""
import datetime as dt
import json
import math
from pathlib import Path

import numpy as np
import numpy_financial as npf
import pyxirr

OUT = Path(__file__).with_name('tvm-golden.json')
rng = np.random.default_rng(11)


def annuity_cases():
    out = []
    for i in range(24):
        r = float(rng.choice([0.0, 0.0025, 0.004, 0.01, 0.05, 0.12, -0.01]))
        n = int(rng.choice([6, 12, 60, 240, 360]))
        due = i % 2
        when = ('end', 'begin')[due]
        pay, pv = -float(rng.integers(100, 5000)), float(rng.integers(0, 50000))
        fv = float(npf.fv(r, n, pay, pv, when))
        out.append(dict(r=r, n=n, pmt=pay, pv=pv, due=due, fv=fv, back=float(npf.pv(r, n, pay, fv, when)), pay=float(npf.pmt(r, n, pv, fv, when))))
    return out


def flow_cases():
    out = []
    for _ in range(12):
        n = int(rng.integers(3, 30))
        flows = [-float(rng.integers(500, 5000))] + [float(x) for x in rng.integers(-100, 900, n)]
        r, f = float(rng.uniform(0, 0.15)), float(rng.uniform(0, 0.12))
        out.append(dict(flows=flows, r=r, f=f, npv=float(npf.npv(r, flows)), irr=float(pyxirr.irr(flows)), mirr=float(npf.mirr(flows, f, r))))
    return out


def xirr_cases():
    out = []
    for i in range(14):
        n = int(rng.integers(2, 25))
        days = np.sort(rng.integers(1, (60, 900, 6000)[i % 3], n))
        start = dt.date(2019, 3, 5) + dt.timedelta(days=int(rng.integers(0, 900)))
        dates = [start] + [start + dt.timedelta(days=int(x)) for x in days]
        amounts = [-float(rng.integers(1000, 9000))] + [float(x) for x in rng.integers(-300, 900, n - 1)] + [float(rng.integers(500, 12000))]
        out.append(dict(items=[[x.isoformat(), a] for x, a in zip(dates, amounts)], xirr=pyxirr.xirr(dates, amounts), xnpv=pyxirr.xnpv(0.07, dates, amounts)))
    return out


def loan_cases():
    """不做分位取整的等额本息，取若干期的本金、利息"""
    out = []
    for p, r, n in [(1000000, 0.049, 360), (680000, 0.031, 240), (30000, 0.18, 24)]:
        rows = [[k, float(-npf.ppmt(r / 12, k, n, p)), float(-npf.ipmt(r / 12, k, n, p))] for k in (1, 2, n // 2, n - 1, n)]
        out.append(dict(principal=p, rate=r, months=n, payment=float(-npf.pmt(r / 12, n, p)), rows=rows))
    return out


def instalment_cases():
    """分期手续费：每期还 本金/期数 + 本金×费率，月利率用 pyxirr 求"""
    out = []
    for n, fee in [(3, 0.0095), (6, 0.0075), (12, 0.006), (24, 0.0065), (36, 0.005)]:
        i = float(pyxirr.irr([-1.0] + [1 / n + fee] * n))
        out.append(dict(months=n, fee=fee, monthly=i, ear=(1 + i) ** 12 - 1))
    return out


data = dict(about='gen_tvm.py 生成；numpy_financial ' + npf.__version__ + '，pyxirr ' + pyxirr.__version__,
            annuity=annuity_cases(), flows=flow_cases(), xirr=xirr_cases(), loan=loan_cases(), instalment=instalment_cases())
assert all(math.isfinite(x['xirr']) for x in data['xirr'])
OUT.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf8')
print(OUT.name, OUT.stat().st_size)
