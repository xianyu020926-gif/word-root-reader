"""组合核算对照值：独立的 Python 账本（移动加权 / 先进先出）+ pyxirr。
运行：python gen_pf.py  →  pf-golden.json"""
import json, math, random
from collections import deque
from datetime import date, timedelta
from pathlib import Path
from pyxirr import xirr

random.seed(20261225)
START, DAYS = date(2025, 1, 6), 420
day = lambda i: (START + timedelta(days=i)).isoformat()
SYMS = ["AAA", "BBB", "CCC"]


def make_prices():
    out = {}
    for s in SYMS:
        p, row = random.uniform(8, 60), []
        for _ in range(DAYS):
            p *= math.exp(random.gauss(0.0004, 0.018))
            row.append(round(p, 2))
        out[s] = row
    return out


def make_txs(prices, allow_short):
    txs, held, cash = [], {s: 0 for s in SYMS}, 0.0
    factor = {s: 1 for s in SYMS}
    def add(i, **k):
        txs.append({"date": day(i), "currency": "CNY", **k})
    add(0, type="deposit", amount=200000); cash += 200000
    for i in sorted(random.sample(range(1, DAYS - 1), 70)):
        s, r, p = random.choice(SYMS), random.random(), None
        p = prices[s][i]
        if r < 0.42:
            q = random.choice([100, 200, 300, 500])
            if cash < q * p * 1.01: continue
            fee = round(max(5, q * p * 0.0003), 2)
            add(i, type="buy", symbol=s, qty=q, price=p, fee=fee); held[s] += q; cash -= q * p + fee
        elif r < 0.75:
            q = random.choice([100, 150, 300, 400])
            if held[s] < q and not allow_short: continue
            fee, tax = round(max(5, q * p * 0.0003), 2), round(q * p * 0.0005, 2)
            add(i, type="sell", symbol=s, qty=q, price=p, fee=fee, tax=tax); held[s] -= q; cash += q * p - fee - tax
        elif r < 0.85:
            a = round(random.uniform(20, 400), 2)
            add(i, type="dividend", symbol=s, amount=a, tax=round(a * 0.1, 2)); cash += a - round(a * 0.1, 2)
        elif r < 0.9:
            add(i, type="deposit", amount=5000); cash += 5000
        elif r < 0.94 and cash > 9000:
            add(i, type="withdraw", amount=3000); cash -= 3000
        elif r < 0.97:
            add(i, type="fee", amount=12.5); cash -= 12.5
        else:
            add(i, type="interest", amount=8.8); cash += 8.8
    return txs


def book(txs, method, upto=None):
    pos, cash = {}, 0.0
    for t in txs:
        if upto and t["date"] > upto: break
        k, s = t["type"], t.get("symbol")
        fee = t.get("fee", 0) + t.get("tax", 0)
        if s: p = pos.setdefault(s, {"lots": deque(), "realized": 0.0, "div": 0.0})
        if k in ("buy", "sell"):
            d = 1 if k == "buy" else -1
            cash -= d * t["qty"] * t["price"] + fee
            left, lots = t["qty"], p["lots"]
            unit = t["price"] + d * fee / t["qty"]          # 含费单价
            if method == "avg" and lots:                     # 移动加权：把批次合并成一批
                q = sum(l[0] for l in lots); c = sum(l[0] * l[1] for l in lots)
                lots.clear(); lots.append([q, c / q])
            while left > 0 and lots and lots[0][0] * d < 0:
                m = min(left, abs(lots[0][0]))
                p["realized"] += m * (unit - lots[0][1]) * -d
                lots[0][0] += d * m; left -= m
                if lots[0][0] == 0: lots.popleft()
            if left > 0: lots.append([d * left, unit])
        elif k == "dividend":
            p["div"] += t["amount"] - fee; cash += t["amount"] - fee
        elif k in ("deposit", "interest"): cash += t["amount"] - fee
        else: cash -= t["amount"] + fee
    return cash, {s: {"qty": sum(l[0] for l in p["lots"]), "cost": sum(l[0] * l[1] for l in p["lots"]), "realized": p["realized"], "dividends": p["div"]} for s, p in pos.items()}


cases = []
for allow_short in (False, True):
    prices = make_prices()
    txs = make_txs(prices, allow_short)
    c = {"prices": prices, "transactions": txs}
    for m in ("avg", "fifo"):
        cash, pos = book(txs, m)
        c[m] = {"cash": cash, "positions": pos}
    # 逐日净值、时间加权、资金加权
    values, flows = [], []
    for i in range(DAYS):
        cash, pos = book(txs, "avg", day(i))
        values.append(cash + sum(p["qty"] * prices[s][i] for s, p in pos.items()))
        flows.append(sum({"deposit": 1, "withdraw": -1}.get(t["type"], 0) * t.get("amount", 0) for t in txs if t["date"] == day(i)))
    nav, prev = 1.0, 0.0
    for v, f in zip(values, flows):
        nav *= v / (prev + f); prev = v
    dates = [START + timedelta(days=i) for i in range(DAYS) if flows[i]] + [START + timedelta(days=DAYS - 1)]
    amts = [-f for f in flows if f] + [values[-1]]
    c["curve"] = {"to": day(DAYS - 1), "first": values[0], "mid": values[200], "last": values[-1], "twr": nav - 1, "mwr": xirr(dates, amts)}
    cases.append(c)

xs = []
for _ in range(400):
    if len(xs) == 12: break
    n = random.randint(2, 9)
    ds = [0] + sorted(random.sample(range(5, 2500), n))
    a = [-round(random.uniform(1000, 9000), 2)] + [round(random.uniform(-6000, 4000), 2) for _ in range(n - 1)]
    a.append(round(-sum(a) * random.uniform(0.6, 1.9), 2) if sum(a) < 0 else 5000.0)
    if a[-1] <= 0 or sum(1 for i in range(1, len(a)) if a[i] * a[i - 1] < 0) != 1: continue
    xs.append({"days": ds, "amounts": a, "rate": xirr([START + timedelta(days=d) for d in ds], a)})

Path(__file__).with_name("pf-golden.json").write_text(json.dumps({"cases": cases, "xirr": xs}, separators=(",", ":")))
print(len(cases[0]["transactions"]), len(cases[1]["transactions"]), len(xs), cases[0]["curve"], cases[1]["curve"])
