"""独立实现 DCF、股利模型和报表评分，生成 valuation.js 的对照值 → val-golden.json

运行：<venv>/bin/python tests/fixtures/gen_valuation.py
依赖：numpy numpy_financial scipy pandas
"""
import json
from pathlib import Path

import numpy as np
import numpy_financial as npf
import pandas as pd
from scipy import optimize

OUT = Path(__file__).with_name('val-golden.json')


# ---------- DCF ----------

def dcf_value(c):
    k, term = c['wacc'], c['terminal']
    growth = []
    for s in c['stages']:
        n = s['years']
        growth += list(np.linspace(s['growth'], s['to'], n)) if 'to' in s else [s['growth']] * n
    growth = np.array(growth)
    n = len(growth)
    if 'fcf0' in c:
        fcf = c['fcf0'] * np.cumprod(1 + growth)
        after, base = fcf[-1] * (1 + term.get('g', 0)), fcf[-1]
    else:
        m = c['margins']
        rev = c['revenue0'] * np.cumprod(np.append(1 + growth, 1 + term.get('g', 0)))
        before = np.append(c['revenue0'], rev[:-1])
        flow = rev * m['ebit'] * (1 - m['tax']) + rev * (m['da'] - m['capex']) - (rev - before) * m['nwc']
        fcf, after, base = flow[:-1], flow[-1], rev[-2] * (m['ebit'] + m['da'])
    half = (1 + k) ** 0.5 if c.get('midYear') else 1.0
    pv = npf.npv(k, np.append(0, fcf)) * half
    if term['method'] == 'gordon':
        tv = after / (k - term['g'])
        pv_tv = tv / (1 + k) ** n * half
    else:
        tv = term['multiple'] * base
        pv_tv = tv / (1 + k) ** n
    ev = pv + pv_tv
    return dict(ev=ev, perShare=(ev - c['netDebt']) / c['shares'], tv=tv, tvShare=pv_tv / ev, fcf=[float(x) for x in fcf])


def dcf_cases():
    margins = dict(ebit=0.18, tax=0.25, da=0.04, capex=0.055, nwc=0.12)
    common = dict(netDebt=350.0, shares=120.0)
    cases = [
        dict(fcf0=100.0, stages=[dict(years=5, growth=0.12), dict(years=5, growth=0.06)], wacc=0.09, terminal=dict(method='gordon', g=0.025)),
        dict(fcf0=100.0, stages=[dict(years=8, growth=0.15, to=0.03)], wacc=0.1, terminal=dict(method='gordon', g=0.03), midYear=True),
        dict(revenue0=1000.0, margins=margins, stages=[dict(years=3, growth=0.2), dict(years=4, growth=0.1, to=0.04)], wacc=0.085, terminal=dict(method='gordon', g=0.02), midYear=True),
        dict(revenue0=1000.0, margins=margins, stages=[dict(years=6, growth=0.08)], wacc=0.085, terminal=dict(method='multiple', multiple=9.0)),
        dict(fcf0=40.0, stages=[dict(years=5, growth=-0.03)], wacc=0.07, terminal=dict(method='multiple', multiple=12.0), midYear=True),
    ]
    out = []
    for c in cases:
        c = {**c, **common}
        out.append(dict(input=c, out=dcf_value(c)))
    # 反向：第一阶段增速为多少时每股价值等于给定价格
    base = {**cases[0], **common}
    price = 22.0

    def gap(g):
        s = [dict(base['stages'][0], growth=g), base['stages'][1]]
        return dcf_value({**base, 'stages': s})['perShare'] - price
    return out, dict(input=base, price=price, growth=optimize.brentq(gap, -0.5, 1, xtol=1e-14))


# ---------- 股利与剩余收益：把无穷级数加够长 ----------

def series_cases():
    n = np.arange(1, 4001)
    g1, g2, r, years, d0 = 0.14, 0.04, 0.105, 7, 1.6
    growth = np.where(n <= years, g1, g2)
    two = float(np.sum(d0 * np.exp(np.cumsum(np.log1p(growth)) - n * np.log1p(r))))

    book, ri, w = 12.0, 0.0, 0.62
    roe, payout, r2 = [0.18, 0.17, 0.16, 0.15, 0.14], 0.35, 0.1
    last = 0.0
    for t in range(1, 2001):
        if t <= len(roe):
            eps = book * roe[t - 1]
            last = eps - r2 * book
            book += eps * (1 - payout)
        else:
            last *= w
        ri += last * np.exp(-t * np.log1p(r2))
    return dict(two=dict(d0=d0, g1=g1, years=years, g2=g2, r=r, value=two),
                ri=dict(bps=12.0, roe=roe, r=r2, payout=payout, persistence=w, value=12.0 + float(ri)))


# ---------- 报表 ----------

def statements():
    df = pd.DataFrame(dict(
        period=['2024', '2025'], revenue=[8200.0, 9430.0], cogs=[5330.0, 5987.0], sga=[1180.0, 1301.0], rnd=[410.0, 498.0], da=[330.0, 356.0],
        interest=[96.0, 88.0], taxRate=[0.24, 0.225], cash=[1240.0, 1515.0], receivables=[1010.0, 1246.0], inventory=[930.0, 1012.0],
        otherCurrentAssets=[210.0, 236.0], ppe=[2650.0, 2790.0], goodwill=[420.0, 420.0], otherNonCurrentAssets=[540.0, 611.0],
        payables=[880.0, 969.0], shortDebt=[620.0, 540.0], otherCurrentLiabilities=[610.0, 688.0], longDebt=[1450.0, 1320.0],
        otherNonCurrentLiabilities=[230.0, 241.0], retainedEarnings=[1830.0, 2391.0], cfo=[987.0, 1172.0], capex=[455.0, 496.0],
        dividendsPaid=[260.0, 301.0], buyback=[0.0, 60.0], shares=[500.0, 498.0], price=[24.6, 31.2]))
    df['grossProfit'] = df.revenue - df.cogs
    df['ebit'] = df.grossProfit - df.sga - df.rnd
    df['ebitda'] = df.ebit + df.da
    df['pretax'] = df.ebit - df.interest
    df['tax'] = df.pretax * df.taxRate
    df['netIncome'] = df.pretax - df.tax
    df['currentAssets'] = df[['cash', 'receivables', 'inventory', 'otherCurrentAssets']].sum(axis=1)
    df['totalAssets'] = df[['currentAssets', 'ppe', 'goodwill', 'otherNonCurrentAssets']].sum(axis=1)
    df['currentLiabilities'] = df[['payables', 'shortDebt', 'otherCurrentLiabilities']].sum(axis=1)
    df['totalLiabilities'] = df[['currentLiabilities', 'longDebt', 'otherNonCurrentLiabilities']].sum(axis=1)
    df['equity'] = df.totalAssets - df.totalLiabilities
    df['fcf'] = df.cfo - df.capex
    df['eps'] = df.netIncome / df.shares
    df['marketCap'] = df.price * df.shares
    return df.drop(columns='taxRate')


def statement_golden(df):
    p, c = df.iloc[0], df.iloc[1]
    mean = df.mean(numeric_only=True)
    debt = df.shortDebt + df.longDebt
    invested = (df.equity + debt - df.cash).mean()
    ev = c.marketCap + debt[1] - c.cash
    rec, inv, pay = (mean.receivables / c.revenue * 365, mean.inventory / c.cogs * 365, mean.payables / c.cogs * 365)
    ratios = dict(roe=c.netIncome / mean.equity, roa=c.netIncome / mean.totalAssets, roic=c.ebit * (1 - c.tax / c.pretax) / invested,
                  assetTurnover=c.revenue / mean.totalAssets, cashCycle=rec + inv - pay, quickRatio=(c.currentAssets - c.inventory) / c.currentLiabilities,
                  netDebtToEbitda=(debt[1] - c.cash) / c.ebitda, interestCover=c.ebit / c.interest, evEbitda=ev / c.ebitda, pfcf=c.marketCap / c.fcf,
                  epsGrowth=c.eps / p.eps - 1, payout=c.dividendsPaid / c.netIncome, debtRatio=c.totalLiabilities / c.totalAssets)
    z = (1.2 * (c.currentAssets - c.currentLiabilities) + 1.4 * c.retainedEarnings + 3.3 * c.ebit + c.revenue) / c.totalAssets + 0.6 * c.marketCap / c.totalLiabilities
    z2 = (6.56 * (c.currentAssets - c.currentLiabilities) + 3.26 * c.retainedEarnings + 6.72 * c.ebit) / c.totalAssets + 1.05 * c.equity / c.totalLiabilities
    dep = df.da / (df.da + df.ppe)
    soft = 1 - (df.currentAssets + df.ppe) / df.totalAssets
    lev = (df.longDebt + df.currentLiabilities) / df.totalAssets
    idx = dict(dsri=(c.receivables / c.revenue) / (p.receivables / p.revenue), gmi=(p.grossProfit / p.revenue) / (c.grossProfit / c.revenue),
               aqi=soft[1] / soft[0], sgi=c.revenue / p.revenue, depi=dep[0] / dep[1], sgai=(c.sga / c.revenue) / (p.sga / p.revenue),
               tata=(c.netIncome - c.cfo) / c.totalAssets, lvgi=lev[1] / lev[0])
    m = (-4.84 + 0.920 * idx['dsri'] + 0.528 * idx['gmi'] + 0.404 * idx['aqi'] + 0.892 * idx['sgi'] + 0.115 * idx['depi']
         - 0.172 * idx['sgai'] + 4.679 * idx['tata'] - 0.327 * idx['lvgi'])
    return dict(ratios={k: float(v) for k, v in ratios.items()}, z=float(z), z2=float(z2), m=float(m), index={k: float(v) for k, v in idx.items()})


dcfs, reverse = dcf_cases()
frame = statements()
data = dict(about='gen_valuation.py 生成', dcf=dcfs, reverse=reverse, **series_cases(),
            statements=json.loads(frame.to_json(orient='records', double_precision=12)), golden=statement_golden(frame))
OUT.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf8')
print(OUT.name, OUT.stat().st_size)
