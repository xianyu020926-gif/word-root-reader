#!/usr/bin/env python3
"""把 PyPI 开源包自带的真实行情样本整理成 data/history.json 和 data/history-long.json。

只用标准库；直接读 wheel 里的数据文件，不安装、不执行包里的代码，并核对每个数据文件的 SHA-256。
先把固定版本下载到仓库外的空目录，再运行：
  pip download --no-deps --only-binary :all: -d 目录 \
      skfolio==1.18.3 arch==9.0.0 bokeh-sampledata==2026.3 CurrencyConverter==0.18.24
  python3 -I tests/tools/build_history.py 目录
"""
import csv
import datetime as dt
import glob
import gzip
import hashlib
import io
import json
import os
import statistics
import sys
import zipfile

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'data')

# 来源代号 → (包和版本, 许可, 界面上的来源说明)
SOURCES = {
    'skfolio': ('skfolio 1.18.3', 'BSD-3-Clause', 'skfolio 示例数据集'),
    'arch': ('arch 9.0.0', 'NCSA', 'arch 示例数据集'),
    'fred': ('arch 9.0.0', 'NCSA', 'FRED（取自 arch 示例数据集）'),
    'wiki': ('bokeh_sampledata 2026.3', '公有领域', 'Quandl WIKI Prices（取自 bokeh_sampledata）'),
    'ecb': ('CurrencyConverter 0.18.24', '注明来源即可再利用', '欧洲央行参考汇率（取自 CurrencyConverter）'),
}

# 数据文件 → (wheel 文件名, SHA-256)
FILES = {
    'skfolio/datasets/data/sp500_dataset.csv.gz': ('skfolio-1.18.3-*.whl', 'ee21cac28befb1d0a739a9ceb22184f995394726aa0cfde9a21941d1ac04ac0d'),
    'skfolio/datasets/data/sp500_index.csv.gz': ('skfolio-1.18.3-*.whl', '894c34431c284f86aa64a467e176e2a3c9b697c857eb9ab35006c2dd55d3fdf2'),
    'skfolio/datasets/data/factors_dataset.csv.gz': ('skfolio-1.18.3-*.whl', '6eb089953db90c9a38d3283582751701a90db6f59965847fd64b0578de497161'),
    'arch/data/sp500/sp500.csv.gz': ('arch-9.0.0-*.whl', '1e028cbb9c400cc018c816ccc439b33c919387e726c3ed5ca2c05c82746059de'),
    'arch/data/nasdaq/nasdaq.csv.gz': ('arch-9.0.0-*.whl', 'b2009535343ebb14e0aa11ed086788d2997a416ffe4f9450eed9a561ae30ac59'),
    'arch/data/vix/vix.csv.gz': ('arch-9.0.0-*.whl', '410bd07360dc798f7206d681b8347c6150e7fbd8b05fb1ae29bbe2c9985d66ef'),
    'arch/data/wti/wti.csv.gz': ('arch-9.0.0-*.whl', 'b83498894138a65cdc14a67fc1716aa90b3cfda274f976bd3692cc3f1500084d'),
    'bokeh_sampledata/_data/stocks.csv.gz': ('bokeh_sampledata-2026.3-*.whl', '5abadf99b2d394f920120a27de6f0df129859d71d4cfb0bf661bcc99446ab1fd'),
    'currency_converter/eurofxref-hist.zip': ('currencyconverter-0.18.24-*.whl', 'ad45d7480341692c5e77d779b57fb4a601a63b6e0f28c32fe7d4ab9386ec7145'),
}

STOCKS = [
    ('AAPL', '苹果', 'Apple', '消费电子'), ('AMD', '超威半导体', 'Advanced Micro Devices', '半导体'),
    ('BAC', '美国银行', 'Bank of America', '银行'), ('BBY', '百思买', 'Best Buy', '零售消费'),
    ('CVX', '雪佛龙', 'Chevron', '石油天然气'), ('GE', '通用电气', 'General Electric', '高端制造'),
    ('HD', '家得宝', 'Home Depot', '零售消费'), ('JNJ', '强生', 'Johnson & Johnson', '医药'),
    ('JPM', '摩根大通', 'JPMorgan Chase', '银行'), ('KO', '可口可乐', 'Coca-Cola', '食品饮料'),
    ('LLY', '礼来', 'Eli Lilly', '医药'), ('MRK', '默沙东', 'Merck', '医药'),
    ('MSFT', '微软', 'Microsoft', '软件与云'), ('PEP', '百事', 'PepsiCo', '食品饮料'),
    ('PFE', '辉瑞', 'Pfizer', '医药'), ('PG', '宝洁', 'Procter & Gamble', '日用品'),
    ('RRC', '山脉资源', 'Range Resources', '石油天然气'), ('UNH', '联合健康', 'UnitedHealth Group', '医药'),
    ('WMT', '沃尔玛', 'Walmart', '零售消费'), ('XOM', '埃克森美孚', 'Exxon Mobil', '石油天然气'),
]
FACTORS = [
    ('MTUM', '动量因子 ETF', 'iShares MSCI USA Momentum Factor ETF'), ('QUAL', '质量因子 ETF', 'iShares MSCI USA Quality Factor ETF'),
    ('SIZE', '小市值因子 ETF', 'iShares MSCI USA Size Factor ETF'), ('USMV', '低波动 ETF', 'iShares MSCI USA Min Vol Factor ETF'),
    ('VLUE', '价值因子 ETF', 'iShares MSCI USA Value Factor ETF'),
]
# 代码, 中文名, 基准币, 计价币, 小数位
PAIRS = [
    ('USDCNY', '美元/人民币 历史', 'USD', 'CNY', 4), ('EURCNY', '欧元/人民币 历史', 'EUR', 'CNY', 4),
    ('CNYJPY', '人民币/日元 历史', 'CNY', 'JPY', 3), ('EURUSD', '欧元/美元 历史', 'EUR', 'USD', 4),
    ('USDJPY', '美元/日元 历史', 'USD', 'JPY', 2), ('GBPUSD', '英镑/美元 历史', 'GBP', 'USD', 4),
    ('AUDUSD', '澳元/美元 历史', 'AUD', 'USD', 4),
]
CLOSE_ONLY = '只有收盘价，没有开高低和成交量'


def read(folder, member):
    """取出 wheel 里的数据文件并核对摘要，返回 CSV 的行"""
    pattern, digest = FILES[member]
    found = glob.glob(os.path.join(folder, pattern))
    if len(found) != 1:
        sys.exit(f'目录里应当恰好有一个 {pattern}')
    raw = zipfile.ZipFile(found[0]).read(member)
    if hashlib.sha256(raw).hexdigest() != digest:
        sys.exit(f'{member} 的 SHA-256 不符，数据可能已变')
    if member.endswith('.zip'):
        inner = zipfile.ZipFile(io.BytesIO(raw))
        raw = inner.read(inner.namelist()[0])
    else:
        raw = gzip.decompress(raw)
    return list(csv.reader(io.StringIO(raw.decode('utf-8-sig'))))


def day(text):
    """接受 2005-01-03 和 1/3/2005 两种写法"""
    if '/' in text:
        m, d, y = map(int, text.split('/'))
        return dt.date(y, m, d)
    return dt.date.fromisoformat(text)


def columns(rows, name):
    i = rows[0].index(name)
    return [(day(r[0]), float(r[i])) for r in rows[1:] if r[i].strip() not in ('', '.', 'N/A')]


def digit(n):
    """间隔天数写成一个 36 进制字符"""
    if not 0 < n < 36:
        raise ValueError(f'日期间隔 {n} 天超出范围')
    return '0123456789abcdefghijklmnopqrstuvwxyz'[n]


class Book:
    """一个输出文件：相同的交易日历只存一份"""

    def __init__(self):
        self.calendars, self.ids, self.series = {}, {}, []

    def calendar(self, dates):
        text = '0' + ''.join(digit((b - a).days) for a, b in zip(dates, dates[1:]))
        key = (dates[0].isoformat(), text)
        if key not in self.ids:
            self.ids[key] = f'd{len(self.ids) + 1}'
            self.calendars[self.ids[key]] = {'t0': key[0], 'dt': text}
        return self.ids[key]

    def add(self, symbol, name, en, kind, sector, currency, source, note, rows, scale, dp):
        """rows：[(日期, 收盘)] 或 [(日期, 开, 高, 低, 收, 量)]"""
        rows = sorted(rows)
        package, licence, origin = SOURCES[source]
        ohlc = len(rows[0]) == 6
        to_int = lambda v: round(v * 10 ** scale)
        c = [to_int(r[4] if ohlc else r[1]) for r in rows]
        if min(c) <= 0:
            raise ValueError(f'{symbol} 出现非正价格')
        item = {
            'symbol': f'H.{symbol}', 'name': name, 'en': en, 'type': 'history', 'kind': kind, 'currency': currency, 'sector': sector,
            'dp': dp, 'interval': '1d', 'ohlc': ohlc, 'note': note, 'origin': origin, 'source': package, 'license': licence,
            'from': rows[0][0].isoformat(), 'to': rows[-1][0].isoformat(), 'n': len(rows),
            'cal': self.calendar([r[0] for r in rows]), 'scale': scale,
            'c': c[:1] + [b - a for a, b in zip(c, c[1:])],
        }
        if ohlc:
            o, h, l = ([to_int(r[k]) for r in rows] for k in (1, 2, 3))
            if any(h[i] < max(o[i], c[i]) or l[i] > min(o[i], c[i]) or l[i] <= 0 for i in range(len(c))):
                raise ValueError(f'{symbol} 的开高低收互相矛盾')
            unit = 10 ** max(0, len(str(int(statistics.median(r[5] for r in rows)))) - 4)
            item.update({
                'o': [x - p for x, p in zip(o, [0] + c)],
                'h': [h[i] - max(o[i], c[i]) for i in range(len(c))],
                'l': [min(o[i], c[i]) - l[i] for i in range(len(c))],
                'v': [round(r[5] / unit) for r in rows], 'vUnit': unit,
            })
        self.series.append(item)

    def save(self, filename):
        pack = lambda x: json.dumps(x, ensure_ascii=False, separators=(',', ':'))
        lines = ',\n'.join(pack(s) for s in self.series)
        text = f'{{"version":1,"calendars":{pack(self.calendars)},"series":[\n{lines}\n]}}\n'
        path = os.path.normpath(os.path.join(OUT, filename))
        with open(path + '.tmp', 'w', encoding='utf-8') as f:
            f.write(text)
        os.replace(path + '.tmp', path)
        print(f'{path}  {len(text.encode()) / 1000:.0f} KB')
        for s in self.series:
            print(f"  {s['symbol']:<10} {s['from']} → {s['to']} {s['n']:>5} 根  {'开高低收量' if s['ohlc'] else '收盘'}  {s['name']}")


def main(folder):
    book, extra = Book(), Book()

    for symbol, name, en, member in (
        ('SPX', '标普 500', 'S&P 500 Index', 'arch/data/sp500/sp500.csv.gz'),
        ('IXIC', '纳斯达克综合指数', 'NASDAQ Composite', 'arch/data/nasdaq/nasdaq.csv.gz'),
    ):
        rows = [(day(r[0]), *map(float, r[1:5]), float(r[6])) for r in read(folder, member)[1:]]
        book.add(symbol, name, en, 'index', '', 'USD', 'arch', '指数点位，不含分红', rows, 2, 2)
    book.add('SPX.C', '标普 500（长期收盘）', 'S&P 500 Index, close', 'index', '', 'USD', 'skfolio', f'指数点位，不含分红；{CLOSE_ONLY}',
             columns(read(folder, 'skfolio/datasets/data/sp500_index.csv.gz'), 'SP500'), 2, 2)

    # WIKI 的 GOOG 价格未复权（期间没有拆股和分红），成交量却按 2014 年拆股后的股数记录，倍数恒为 1.998，这里还原
    wiki = {}
    for r in read(folder, 'bokeh_sampledata/_data/stocks.csv.gz')[1:]:
        wiki.setdefault(r[0], []).append((day(r[1]), *map(float, r[2:])))
    book.add('GOOG', '谷歌', 'Google', 'stock', '互联网', 'USD', 'wiki', '原始价格，期间没有拆股和分红',
             [(d, o, h, l, c, v / 1.998) for d, o, h, l, c, v, _ in wiki['GOOG']], 2, 2)

    book.add('VIX', 'VIX 波动率指数', 'CBOE Volatility Index', 'index', '', 'USD', 'fred', CLOSE_ONLY,
             columns(read(folder, 'arch/data/vix/vix.csv.gz'), 'vix'), 2, 2)
    book.add('WTI', 'WTI 原油现货', 'WTI Crude Oil Spot', 'commodity', '石油天然气', 'USD', 'fred', f'美元/桶，库欣现货价；{CLOSE_ONLY}',
             columns(read(folder, 'arch/data/wti/wti.csv.gz'), 'DCOILWTICO'), 2, 2)

    prices = read(folder, 'skfolio/datasets/data/sp500_dataset.csv.gz')
    for symbol, name, en, sector in STOCKS:
        # 2005 年以前的复权价太小，三位小数的舍入误差会明显影响收益率
        rows = [r for r in columns(prices, symbol) if r[0].year >= 2005]
        book.add(symbol, name, en, 'stock', sector, 'USD', 'skfolio', f'复权价，含分红和拆股；{CLOSE_ONLY}', rows, 3, 3 if min(r[1] for r in rows) < 2 else 2)
    prices = read(folder, 'skfolio/datasets/data/factors_dataset.csv.gz')
    for symbol, name, en in FACTORS:
        book.add(symbol, name, en, 'etf', '', 'USD', 'skfolio', f'复权价，含分红；{CLOSE_ONLY}', columns(prices, symbol), 3, 2)

    # 用「复权收盘 / 收盘」同比例调整开高低，成交量反向调整，保持成交额不变
    for ticker, symbol, name, en, sector in (
        ('AAPL', 'AAPL.K', '苹果（日 K）', 'Apple, OHLCV', '消费电子'), ('MSFT', 'MSFT.K', '微软（日 K）', 'Microsoft, OHLCV', '软件与云'),
        ('IBM', 'IBM', 'IBM', 'IBM', '软件与云'),
    ):
        rows = [(d, o * a / c, h * a / c, l * a / c, a, v * c / a) for d, o, h, l, c, v, a in wiki[ticker]]
        extra.add(symbol, name, en, 'stock', sector, 'USD', 'wiki', '复权价，含分红和拆股，开高低和成交量按复权比例折算', rows, 3, 3 if min(r[4] for r in rows) < 2 else 2)

    rates = read(folder, 'currency_converter/eurofxref-hist.zip')
    euro = {code: dict(columns(rates, code)) for code in ('USD', 'CNY', 'JPY', 'GBP', 'AUD')}
    euro['EUR'] = {d: 1.0 for d in euro['USD']}
    for symbol, name, base, quote, dp in PAIRS:
        rows = [(d, euro[quote][d] / euro[base][d]) for d in euro[base] if d in euro[quote]]
        cross = '' if base == 'EUR' else '由两个欧元参考汇率相除得到；'
        extra.add(symbol, name, f'{base}/{quote}', 'fx', '', quote, 'ecb', f'每个工作日一次的参考价，不是成交价；{cross}{CLOSE_ONLY}', rows, dp, dp)

    book.save('history.json')
    extra.save('history-long.json')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
