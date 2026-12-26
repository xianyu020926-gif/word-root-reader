// 金融词典。每行：id|中文|English|日本語|假名|缩写|解释|公式|例子|相关页面。片假名词不另注假名。
export const CATEGORIES = [
  { id: 'macro', name: '宏观与央行' }, { id: 'equity', name: '股票与基金' }, { id: 'value', name: '财报与估值' }, { id: 'bond', name: '债券与利率' }, { id: 'fx', name: '外汇' },
  { id: 'deriv', name: '期权与期货' }, { id: 'risk', name: '风险与组合' }, { id: 'tech', name: '技术分析' }, { id: 'trade', name: '交易' }, { id: 'crypto', name: '加密资产' }, { id: 'personal', name: '个人财务' },
];
const RAW = {
  macro: `
gdp|国内生产总值|Gross domestic product|国内総生産|こくないそうせいさん|GDP|一个国家在一段时间内生产的全部最终产品和服务的市场价值，常用来看经济规模和增速。|消费 + 投资 + 政府支出 + 出口 − 进口||calendar
cpi|居民消费价格指数|Consumer price index|消費者物価指数|しょうひしゃぶっかしすう|CPI|一篮子日常商品和服务的价格变化，是衡量通胀最常用的指标。||同比 2.4%，就是这篮子东西比一年前贵了 2.4%。|calendar
ppi|生产者价格指数|Producer price index|生産者物価指数|せいさんしゃぶっかしすう|PPI|工厂卖出产品时的价格变化，往往先于消费价格变动。日本的对应统计叫企業物価指数。||
inflation|通货膨胀|Inflation|インフレーション|||物价总体持续上涨，同样的钱能买到的东西变少。||每年 3% 的通胀持续 24 年，物价大约翻一倍。|calculators
deflation|通货紧缩|Deflation|デフレーション|||物价总体持续下跌。人们会推迟消费，企业收入和工资跟着下降。||
core-inflation|核心通胀|Core inflation|コアインフレ率|コアインフレりつ||去掉食品和能源后的通胀，用来看长期趋势。日本的“コア”只去掉生鲜食品，再去掉能源的叫“コアコア”。||
policy-rate|政策利率|Policy rate|政策金利|せいさくきんり||中央银行直接设定或引导的短期利率，会影响存款、贷款和汇率。||加息 25 个基点，就是政策利率上调 0.25 个百分点。|calendar
rrr|存款准备金率|Reserve requirement ratio|預金準備率|よきんじゅんびりつ|RRR|银行必须存放在央行的存款比例。下调后，银行可以放出的贷款变多。||
omo|公开市场操作|Open market operations|公開市場操作|こうかいしじょうそうさ|OMO|央行买卖国债或做回购，向市场投放或收回资金。||
qe|量化宽松|Quantitative easing|量的緩和|りょうてきかんわ|QE|利率已经很低时，央行大量买入国债等资产来压低长期利率。||
qt|量化紧缩|Quantitative tightening|量的引き締め|りょうてきひきしめ|QT|央行缩减持有的资产，把资金收回来，和量化宽松相反。||
ycc|收益率曲线控制|Yield curve control|イールドカーブ・コントロール||YCC|央行同时给短期和长期利率定目标。日本央行 2016 年开始实行，2024 年 3 月结束。||
m2|广义货币|Broad money|マネーストック||M2|流通中的现金加上活期、定期等存款，用来观察社会上有多少钱。||
lpr|贷款市场报价利率|Loan prime rate|ローンプライムレート||LPR|中国的贷款基准，每月 20 日公布，遇节假日顺延。房贷多参考 5 年期以上的品种。||房贷利率写作“LPR 减 30 个基点”，LPR 变了，下次调整日月供也会变。|loans
pmi|采购经理指数|Purchasing managers' index|購買担当者景気指数|こうばいたんとうしゃけいきしすう|PMI|向企业采购经理做的月度调查。50 是分界线，高于 50 表示比上个月扩张。||
nfp|非农就业人数|Nonfarm payrolls|非農業部門雇用者数|ひのうぎょうぶもんこようしゃすう|NFP|美国农业以外的就业人数月度变化，通常每月第一个周五公布，常引起汇率和利率的大幅波动。|||calendar
unemployment|失业率|Unemployment rate|失業率|しつぎょうりつ||想工作并且正在找工作、却没有工作的人占劳动力的比例。|失业人数 ÷ 劳动力人数||
fomc|联邦公开市场委员会|Federal Open Market Committee|連邦公開市場委員会|れんぽうこうかいしじょういいんかい|FOMC|美联储决定利率的会议，每年开 8 次例会。|||calendar
tankan|日银短观|Tankan survey|日銀短観|にちぎんたんかん||日本央行每季度对约 9 千家企业做的景气问卷，正式名称是全国企業短期経済観測調査。||
trade-balance|贸易差额|Trade balance|貿易収支|ぼうえきしゅうし||出口减去进口。为正叫顺差，为负叫逆差。|出口 − 进口||
current-account|经常账户|Current account|経常収支|けいじょうしゅうし||一国和国外之间贸易、服务、投资收益和转移支付的总差额。||日本的贸易有时是逆差，但海外投资收益很高，经常账户仍是顺差。|
fiscal-deficit|财政赤字|Fiscal deficit|財政赤字|ざいせいあかじ||政府一年的支出超过收入的部分，通常靠发行国债补上。||
recession|经济衰退|Recession|景気後退|けいきこうたい||经济活动明显而广泛地收缩。粗略的判断是国内生产总值连续两个季度环比下降。||
stagflation|滞胀|Stagflation|スタグフレーション|||经济停滞，同时物价上涨。加息会伤害经济，降息又会推高物价，政策很难两全。||
soft-landing|软着陆|Soft landing|ソフトランディング|||央行加息压低了通胀，经济又没有陷入衰退。||`,
  equity: `
stock|股票|Stock|株式|かぶしき||公司所有权的一小份。股东可以分享利润、参加投票，公司破产时最后才分到剩余财产。|||markets
ipo|首次公开募股|Initial public offering|新規株式公開|しんきかぶしきこうかい|IPO|公司第一次向公众出售股票，并在交易所上市。||
market-cap|市值|Market capitalization|時価総額|じかそうがく||按现在的股价计算，整家公司值多少钱。|股价 × 总股本|股价 20 元、总股本 10 亿股，市值是 200 亿元。|company
free-float|自由流通股|Free float|浮動株|ふどうかぶ||真正会在市场上买卖的股份，不含大股东长期持有的部分。很多指数按它计算权重。||
dividend|股息|Dividend|配当金|はいとうきん||公司从利润里拿出来分给股东的钱。|||portfolio
ex-dividend|除息日|Ex-dividend date|権利落ち日|けんりおちび||从这一天起买入就拿不到本次分红，股价的参考价也会扣掉分红金额。||
record-date|股权登记日|Record date|権利確定日|けんりかくていび||这一天登记在册的股东，可以拿到本次分红或其他权利。||
dividend-yield|股息率|Dividend yield|配当利回り|はいとうりまわり||一年的分红相当于股价的多少。股价大跌也会让股息率变高，要先看分红能不能持续。|每股年分红 ÷ 股价|每股分红 1 元，股价 25 元，股息率 4%。|screener
payout-ratio|派息率|Payout ratio|配当性向|はいとうせいこう||利润中有多少拿来分红。|分红总额 ÷ 净利润||
buyback|股份回购|Share buyback|自社株買い|じしゃかぶがい||公司用现金买回自己的股票。股数减少后，每股收益会变高。||
stock-split|拆股|Stock split|株式分割|かぶしきぶんかつ||一股拆成几股，股价按比例变低，持有的总价值不变。||一股 300 元拆成 3 股，每股变成 100 元。|
rights-issue|配股|Rights issue|株主割当増資|かぶぬしわりあてぞうし||公司按持股比例让老股东优先购买新股来筹钱。不参加的股东，持股比例会下降。||
dilution|股权稀释|Dilution|希薄化|きはくか||公司发行新股后，原来每一股对应的利润和投票权变少。||
blue-chip|蓝筹股|Blue-chip stock|優良株|ゆうりょうかぶ||规模大、经营稳定、长期盈利的公司的股票。||
growth-stock|成长股|Growth stock|グロース株|グロースかぶ||收入和利润增长快的公司，市盈率通常较高。增长一旦放慢，股价跌得也快。||
value-stock|价值股|Value stock|バリュー株|バリューかぶ||股价相对利润或净资产偏低的公司。也可能便宜得有道理，要弄清原因。||
preferred-stock|优先股|Preferred stock|優先株|ゆうせんかぶ||分红和清算时排在普通股前面的股票，通常没有投票权。||
stock-index|股票指数|Stock index|株価指数|かぶかしすう||把一组股票的价格合成一个数，代表整个市场或某个行业的走势。|||compare
etf|交易所交易基金|Exchange-traded fund|上場投資信託|じょうじょうとうししんたく|ETF|像股票一样可以随时买卖的基金，多数跟踪某个指数，费用较低。||
mutual-fund|公募基金|Mutual fund|投資信託|とうししんたく||把很多人的钱集中起来，由专业人士投资。按每天收盘后的净值申购和赎回。||
nav|基金净值|Net asset value|基準価額|きじゅんかがく|NAV|基金每一份对应的资产价值。日本通常按 1 万份报价。|(总资产 − 总负债) ÷ 份额||
expense-ratio|管理费率|Expense ratio|信託報酬|しんたくほうしゅう||基金每年从资产里扣掉的费用比例，每天计入净值，不会单独收钱。||年费率相差 1 个百分点，30 年后的资产大约相差四分之一。|calculators
reit|房地产投资信托|Real estate investment trust|不動産投資信託|ふどうさんとうししんたく|REIT|投资房产、把大部分租金收入分给投资者的基金，可以在交易所买卖。||
shareholder-benefits|股东优待|Shareholder benefits|株主優待|かぶぬしゆうたい||日本公司常见的做法：持有一定数量股票的股东，可以收到商品或优惠券。||
tender-offer|要约收购|Tender offer|株式公開買付け|かぶしきこうかいかいつけ|TOB|公开宣布以固定价格、在一定期限内向全体股东收购股票，价格通常高于市价。||
m-and-a|并购|Mergers and acquisitions|合併・買収|がっぺい・ばいしゅう|M&A|两家公司合并，或一家公司买下另一家。||
sector-rotation|行业轮动|Sector rotation|セクターローテーション|||随着经济周期变化，资金从一个行业转到另一个行业。|||markets`,
  value: `
income-statement|利润表|Income statement|損益計算書|そんえきけいさんしょ|P/L|记录一段时间里赚了多少、花了多少、剩下多少。|||company
balance-sheet|资产负债表|Balance sheet|貸借対照表|たいしゃくたいしょうひょう|B/S|某一天公司有什么、欠什么、股东拥有多少。|资产 = 负债 + 所有者权益||company
cash-flow-statement|现金流量表|Cash flow statement|キャッシュ・フロー計算書|キャッシュ・フローけいさんしょ|C/F|一段时间里现金的实际进出，分经营、投资、筹资三部分。利润可以靠会计处理，现金很难。|||company
revenue|营业收入|Revenue|売上高|うりあげだか||卖出产品和服务得到的全部收入，还没有扣任何成本。||
gross-margin|毛利率|Gross margin|売上総利益率|うりあげそうりえきりつ||卖出 100 元的东西，扣掉直接成本后剩多少。日文口语也说粗利率（あらりりつ）。|(收入 − 营业成本) ÷ 收入||company
operating-income|营业利润|Operating income|営業利益|えいぎょうりえき||主营业务赚到的钱，还没有扣利息和所得税。|毛利 − 销售、管理和研发费用||
ordinary-income|经常利润|Ordinary income|経常利益|けいじょうりえき||日本会计准则里的利润口径：营业利润加上利息、股息等经常发生的营业外收支。||
net-income|净利润|Net income|当期純利益|とうきじゅんりえき||扣掉所有成本、利息和税以后，最终属于股东的利润。||
ebitda|息税折旧摊销前利润|Earnings before interest, taxes, depreciation and amortization|利払い・税引き・償却前利益|りばらい・ぜいびき・しょうきゃくまえりえき|EBITDA|营业利润加回折旧和摊销，方便比较设备投入和负债不同的公司。它没有扣掉资本开支。|营业利润 + 折旧 + 摊销||
eps|每股收益|Earnings per share|1株当たり純利益|ひとかぶあたりじゅんりえき|EPS|每一股对应的净利润。|净利润 ÷ 总股本||
bps|每股净资产|Book value per share|1株当たり純資産|ひとかぶあたりじゅんしさん|BPS|每一股对应的净资产。|净资产 ÷ 总股本||
pe|市盈率|Price-to-earnings ratio|株価収益率|かぶかしゅうえきりつ|PER|按现在的利润，多少年能赚回股价。亏损的公司没有意义。|股价 ÷ 每股收益|股价 30 元，每股收益 2 元，市盈率是 15 倍。|valuation
pb|市净率|Price-to-book ratio|株価純資産倍率|かぶかじゅんしさんばいりつ|PBR|股价是每股净资产的多少倍，常用于银行。低于 1 倍，说明市价低于账面价值。|股价 ÷ 每股净资产||valuation
ps|市销率|Price-to-sales ratio|株価売上高倍率|かぶかうりあげだかばいりつ|PSR|市值是一年收入的多少倍，适合还没有盈利的公司。|市值 ÷ 营业收入||valuation
peg|市盈增长比|Price/earnings-to-growth ratio|PEGレシオ||PEG|用增长速度衡量市盈率贵不贵。1 倍左右常被看作合理，但很依赖对增速的估计。|市盈率 ÷ (利润增速 × 100)|市盈率 30 倍，利润每年增长 20%，比值是 1.5。|screener
ev|企业价值|Enterprise value|企業価値|きぎょうかち|EV|买下整家公司的代价：股权加上要承接的债务，再减去账上的现金。|市值 + 有息负债 − 现金||valuation
ev-ebitda|企业价值倍数|EV/EBITDA multiple|EV/EBITDA倍率|EV/EBITDAばいりつ||比较负债水平不同的公司时，比市盈率更公平。|企业价值 ÷ EBITDA||valuation
roe|净资产收益率|Return on equity|自己資本利益率|じこしほんりえきりつ|ROE|股东投入的每 100 元，一年能赚多少。负债高也会推高它。|净利润 ÷ 净资产||company
roa|总资产收益率|Return on assets|総資産利益率|そうしさんりえきりつ|ROA|公司用全部资产赚钱的效率。|净利润 ÷ 总资产||company
roic|投入资本回报率|Return on invested capital|投下資本利益率|とうかしほんりえきりつ|ROIC|股东和债权人投入的钱一共赚回多少。长期高于资本成本，公司才在创造价值。|税后营业利润 ÷ (净资产 + 有息负债 − 现金)||company
dupont|杜邦分析|DuPont analysis|デュポン分析|デュポンぶんせき||把净资产收益率拆成三部分，看清是靠利润率、周转还是负债。|ROE = 净利率 × 资产周转率 × 权益乘数||company
fcf|自由现金流|Free cash flow|フリーキャッシュフロー||FCF|经营赚到的现金扣掉必要的投资后，可以自由支配的部分。|经营现金流 − 资本开支||valuation
capex|资本开支|Capital expenditure|設備投資|せつびとうし|CapEx|购买厂房、设备等长期资产的支出。先付现金，再分很多年计入成本。||
depreciation|折旧|Depreciation|減価償却|げんかしょうきゃく||把设备的成本分摊到使用的每一年。它减少利润，但当年没有付出现金。||
goodwill|商誉|Goodwill|のれん|||收购价高于对方净资产公允价值的部分。收购没有达到预期时要减值，会一次性吃掉利润。||
impairment|资产减值|Impairment|減損|げんそん||资产实际能带来的钱低于账面价值时，把差额计入亏损。||
debt-ratio|资产负债率|Debt-to-assets ratio|総資産負債比率|そうしさんふさいひりつ||总资产里有多少是借来的。日本更常看自己資本比率，两者相加等于 100%。|总负债 ÷ 总资产||company
equity-ratio|自有资本比率|Equity ratio|自己資本比率|じこしほんひりつ||总资产里股东自有的部分，越高越稳健，是日本财报里最常见的安全性指标。|净资产 ÷ 总资产||
current-ratio|流动比率|Current ratio|流動比率|りゅうどうひりつ||一年内能变成现金的资产，是一年内要还的债的多少倍。|流动资产 ÷ 流动负债||company
dcf|现金流折现|Discounted cash flow|割引キャッシュフロー法|わりびきキャッシュフローほう|DCF|把公司未来每年的自由现金流换算成今天的价值再相加。假设变一点，结果就会差很多。|Σ 自由现金流 ÷ (1 + 折现率)^年数 + 终值的现值||valuation
wacc|加权平均资本成本|Weighted average cost of capital|加重平均資本コスト|かじゅうへいきんしほんコスト|WACC|公司使用股东和债权人资金的平均代价，常用作折现率。|股权占比 × 股权成本 + 债务占比 × 债务成本 × (1 − 税率)||valuation
capm|资本资产定价模型|Capital asset pricing model|資本資産価格モデル|しほんしさんかかくモデル|CAPM|按承担的市场风险，估计股东应该要求多少回报。|无风险利率 + Beta × 市场风险溢价||valuation
terminal-value|终值|Terminal value|継続価値|けいぞくかち|TV|预测期结束之后所有现金流的价值，常占现金流折现结果的一半以上。|末年后一年的现金流 ÷ (折现率 − 永续增长率)||valuation
margin-of-safety|安全边际|Margin of safety|安全マージン|あんぜんマージン||只在价格明显低于估值时买入，给自己的判断错误留出余地。||估值 100 元，留 30% 安全边际，70 元以下才买。|valuation
guidance|业绩指引|Earnings guidance|業績予想|ぎょうせきよそう||公司自己公布的未来收入和利润预期。日本公司多数每年都会公布。||`,
  bond: `
bond|债券|Bond|債券|さいけん||借钱的凭证。发行人定期付利息，到期归还本金。|||bonds
government-bond|国债|Government bond|国債|こくさい||国家发行的债券，通常被当作这种货币里最安全的资产。|||bonds
par-value|面值|Par value|額面|がくめん||债券到期时归还的金额，利息也按它计算。||
coupon|票面利率|Coupon rate|表面利率|ひょうめんりりつ||每年付的利息占面值的比例，发行时定好，之后不变。|年利息 ÷ 面值|面值 100 元，票面利率 3%，每年付 3 元。|bonds
ytm|到期收益率|Yield to maturity|最終利回り|さいしゅうりまわり|YTM|现在买入并持有到期的年化回报，包含利息和买价与面值的差。日本国内习惯按单利计算。|让所有现金流的现值等于价格的那个利率||bonds
accrued-interest|应计利息|Accrued interest|経過利息|けいかりそく||从上次付息到买卖当天积累的利息，买方要先付给卖方。|全价 = 净价 + 应计利息||bonds
duration|久期|Duration|デュレーション|||收回本金和利息的平均时间，也表示价格对利率有多敏感。期限越长、票息越低，久期越长。|||bonds
modified-duration|修正久期|Modified duration|修正デュレーション|しゅうせいデュレーション||收益率变动 1 个百分点时，债券价格大约变动百分之几。|价格变动 ≈ −修正久期 × 收益率变动|修正久期 8，收益率上升 0.5 个百分点，价格约跌 4%。|bonds
convexity|凸性|Convexity|コンベクシティ|||久期估算的修正项。凸性大的债券，利率下降时涨得更多，上升时跌得更少。|||bonds
dv01|基点价值|Dollar value of a basis point|ベーシス・ポイント・バリュー||DV01|收益率变动 1 个基点时，持仓价值变动多少钱。|修正久期 × 市值 × 0.0001||bonds
basis-point|基点|Basis point|ベーシスポイント||bp|利率的最小说法，100 个基点等于 1 个百分点。|1 bp = 0.01%|从 4.25% 降到 4.00%，是降息 25 个基点。|
yield-curve|收益率曲线|Yield curve|利回り曲線|りまわりきょくせん||把不同期限国债的收益率连成一条线。正常情况下期限越长收益率越高。|||bonds
inverted-curve|收益率曲线倒挂|Inverted yield curve|逆イールド|ぎゃくイールド||短期利率高于长期利率，说明市场预期以后会降息，历史上常出现在衰退之前。|||bonds
credit-spread|信用利差|Credit spread|信用スプレッド|しんようスプレッド||公司债收益率比同期限国债高出的部分，是对违约风险的补偿。|公司债收益率 − 国债收益率||bonds
credit-rating|信用评级|Credit rating|信用格付け|しんようかくづけ||评级机构对还债能力的打分。BBB− 及以上叫投资级，以下叫高收益债。||
default|违约|Default|債務不履行|さいむふりこう||没有按约定支付利息或本金。日文也直接说デフォルト。||
convertible-bond|可转换债券|Convertible bond|転換社債|てんかんしゃさい|CB|可以按约定价格换成股票的债券。跌时有债券价值托底，涨时能分享股价上涨。||
callable-bond|可赎回债券|Callable bond|コーラブル債|コーラブルさい||发行人可以提前还本的债券。利率下降时容易被提前赎回，投资者只能按更低的利率再投资。||
repo|回购协议|Repurchase agreement|レポ取引|レポとりひき|Repo|卖出债券并约定日后买回，实际上是用债券作抵押的短期借款。||
zero-coupon|零息债券|Zero-coupon bond|ゼロクーポン債|ゼロクーポンさい||中途不付利息，以低于面值的价格发行，到期按面值归还。|价格 = 面值 ÷ (1 + 利率)^年数||bonds
libor-sofr|担保隔夜融资利率|Secured overnight financing rate|担保付翌日物調達金利|たんぽつきよくじつものちょうたつきんり|SOFR|美元浮动利率的主要基准，按真实的国债回购交易计算，取代了 LIBOR。||`,
  fx: `
exchange-rate|汇率|Exchange rate|為替レート|かわせレート||一种货币用另一种货币表示的价格。||美元/日元 150，就是 1 美元换 150 日元。|forex
yen-strong|日元升值|Yen appreciation|円高|えんだか||同样的日元能换到更多外币。美元/日元的数字变小，就是円高。||从 150 变成 140 是円高，海外旅行和进口更便宜。|forex
yen-weak|日元贬值|Yen depreciation|円安|えんやす||同样的日元能换到的外币变少，对出口企业有利，进口商品会变贵。||从 140 变成 150 是円安。|forex
ttm|中间价|Telegraphic transfer middle rate|仲値|なかね|TTM|日本的银行每天上午按市场汇率定的当日基准价，换汇时在它上下加减手续费。||
spot-rate|即期汇率|Spot rate|直物相場|じきものそうば||马上成交、通常两个营业日后交割的汇率。|||forex
forward-rate|远期汇率|Forward rate|先物相場|さきものそうば||现在约定、将来交割的汇率，由两种货币的利差决定。|即期 × (1 + 计价货币利率 × 年数) ÷ (1 + 基础货币利率 × 年数)||forex
ppp|购买力平价|Purchasing power parity|購買力平価|こうばいりょくへいか|PPP|同样的东西在两国卖同样的价钱时的汇率，用来判断货币长期是高估还是低估。||
carry-trade|套息交易|Carry trade|キャリートレード|||借入低利率货币，换成高利率货币赚利差。汇率一旦反向，损失可能远大于利息。|||forex
pip|点|Pip|ピップス||pips|外汇报价的最小常用单位。美元/日元的 1 点是 0.01，欧元/美元是 0.0001。|||forex
fx-margin|外汇保证金交易|FX margin trading|外国為替証拠金取引|がいこくかわせしょうこきんとりひき|FX|只存一部分保证金就能买卖更大金额的外汇。日本个人账户最高 25 倍杠杆。|||forex
swap-points|隔夜利息|Swap points|スワップポイント|||外汇持仓过夜时，按两种货币的利差收到或支付的利息。|||forex
forced-liquidation|强制平仓|Forced liquidation|ロスカット|||保证金不足时，平台自动把持仓平掉。行情跳空时，亏损可能超过保证金。|||forex
fx-intervention|外汇干预|FX intervention|為替介入|かわせかいにゅう||政府或央行在市场上直接买卖外汇来影响汇率。日本由财务省决定，日本央行执行。||
currency-hedge|汇率对冲|Currency hedge|為替ヘッジ|かわせヘッジ||用远期等工具锁定汇率。外币利率更高时，对冲要付出相当于利差的成本。||
cross-rate|交叉汇率|Cross rate|クロスレート|||不直接报价的两种货币，通过美元等第三种货币算出的汇率。|A/C = A/B × B/C||forex
safe-haven|避险货币|Safe-haven currency|安全通貨|あんぜんつうか||市场恐慌时资金流入的货币，传统上指美元、瑞士法郎和日元。||`,
  deriv: `
option|期权|Option|オプション|||在约定日期前，按约定价格买入或卖出的权利。买方可以放弃，卖方必须履约。|||options
call|看涨期权|Call option|コールオプション||C|按约定价格买入标的的权利。价格涨得越多越值钱，最多亏掉权利金。|到期价值 = max(标的价格 − 行权价, 0)||options
put|看跌期权|Put option|プットオプション||P|按约定价格卖出标的的权利，可以当作持仓的保险。|到期价值 = max(行权价 − 标的价格, 0)||options
strike|行权价|Strike price|権利行使価格|けんりこうしかかく||期权约定的买卖价格。|||options
premium|权利金|Option premium|プレミアム|||买期权要付的价格，也是买方最多会亏的钱。日文也叫オプション料。|内在价值 + 时间价值||options
intrinsic-value|内在价值|Intrinsic value|本質的価値|ほんしつてきかち||期权现在立刻行权能赚到的钱，最低为 0。|||options
time-value|时间价值|Time value|時間的価値|じかんてきかち||权利金超过内在价值的部分，离到期越近越少，到期时归零。|||options
moneyness|实值、平值、虚值|Moneyness|マネーネス||ITM / ATM / OTM|现在行权能赚钱叫实值，行权价等于现价叫平值，行权没有意义叫虚值。|||options
iv|隐含波动率|Implied volatility|インプライド・ボラティリティ||IV|由期权价格反推出的、市场预期的未来波动。它升高时，期权整体变贵。|||options
hv|历史波动率|Historical volatility|ヒストリカル・ボラティリティ||HV|用过去的价格算出的实际波动，常和隐含波动率比较，看期权贵不贵。|日收益率标准差 × √一年的交易日数||risk
delta|德尔塔|Delta|デルタ||Δ|标的涨 1 元，期权价格大约变动多少。看涨在 0 到 1 之间，看跌在 −1 到 0 之间。|||options
gamma|伽马|Gamma|ガンマ||Γ|标的涨 1 元，德尔塔变动多少。临近到期的平值期权最大。|||options
theta|西塔|Theta|セータ||Θ|每过一天，期权因时间流逝损失多少价值。|||options
vega|维加|Vega|ベガ||ν|隐含波动率上升 1 个百分点，期权价格变动多少。|||options
black-scholes|布莱克—斯科尔斯模型|Black–Scholes model|ブラック・ショールズ・モデル||BS|给欧式期权定价的经典公式，假设波动率不变、价格连续变动。现实中都不完全成立。|||options
put-call-parity|看涨看跌平价|Put–call parity|プット・コール・パリティ|||同一行权价和到期日的看涨、看跌期权之间必须满足的价格关系，否则可以套利。|看涨 − 看跌 = 标的价格 − 行权价的现值||options
covered-call|备兑看涨|Covered call|カバードコール|||持有股票的同时卖出看涨期权，收取权利金，代价是放弃大涨的部分。|||options
protective-put|保护性看跌|Protective put|プロテクティブプット|||持有股票的同时买入看跌期权，给下跌加一个底。|||options
straddle|跨式组合|Straddle|ストラドル|||同时买入同一行权价的看涨和看跌期权，赌大幅波动，不管方向。|||options
futures|期货|Futures|先物取引|さきものとりひき||约定将来某天按现在定好的价格买卖，每天按市价结算盈亏。||
contango|期货升水|Contango|コンタンゴ|||远月价格高于近月。长期持有并不断换月，会一点点亏掉差价。日文也叫順ざや。||
backwardation|期货贴水|Backwardation|バックワーデーション|||近月价格高于远月，常见于现货紧缺时。日文也叫逆ざや。||
rate-swap|利率互换|Interest rate swap|金利スワップ|きんりスワップ|IRS|双方交换利息：一方付固定利率，另一方付浮动利率，本金不交换。||`,
  risk: `
volatility|波动率|Volatility|ボラティリティ|||收益率起伏的大小，通常用年化标准差表示。|日收益率标准差 × √一年的交易日数|波动率 20% 时，大约三分之二的年份收益落在平均值上下 20 个百分点内。|risk
max-drawdown|最大回撤|Maximum drawdown|最大ドローダウン|さいだいドローダウン|MDD|从历史最高点到之后最低点的最大跌幅。|(谷底 − 峰值) ÷ 峰值|跌 50% 之后，要涨 100% 才能回本。|risk
beta|贝塔|Beta|ベータ||β|大盘涨跌 1% 时，这只股票平均涨跌百分之几。|协方差(个股, 大盘) ÷ 大盘方差||risk
alpha|阿尔法|Alpha|アルファ||α|扣掉承担市场风险应得的部分后，多赚或少赚的收益。|||risk
sharpe|夏普比率|Sharpe ratio|シャープレシオ|||每承担一份波动，得到多少超额收益。越高越好，比较时要用同一段时间。|(年化收益 − 无风险利率) ÷ 年化波动率||backtest
sortino|索提诺比率|Sortino ratio|ソルティノレシオ|||和夏普比率相似，但只把下跌的波动算作风险。|(年化收益 − 目标收益) ÷ 下行波动率||backtest
var|在险价值|Value at risk|バリュー・アット・リスク||VaR|在一定把握下，一段时间内最多可能亏多少。它不说明超出之后会亏多惨。||95% 的一日在险价值是 1 万元：平均 20 天里有 1 天会亏得更多。|risk
cvar|预期短缺|Expected shortfall|期待ショートフォール|きたいショートフォール|ES|真的亏过在险价值之后，平均会亏多少。也叫 CVaR。|||risk
correlation|相关系数|Correlation coefficient|相関係数|そうかんけいすう||两种资产同涨同跌的程度，在 −1 到 1 之间。大跌时相关性往往会升高。|||compare
diversification|分散投资|Diversification|分散投資|ぶんさんとうし||持有涨跌不同步的资产，用同样的收益换更小的波动。|||optimizer
asset-allocation|资产配置|Asset allocation|資産配分|しさんはいぶん||决定股票、债券、现金各占多少，对长期结果的影响通常大于选哪只股票。|||optimizer
rebalancing|再平衡|Rebalancing|リバランス|||定期卖出涨多的、买入跌多的，把比例调回原来的计划。|||portfolio
efficient-frontier|有效前沿|Efficient frontier|効率的フロンティア|こうりつてきフロンティア||在每一个风险水平上，预期收益最高的组合连成的曲线。|||optimizer
risk-parity|风险平价|Risk parity|リスクパリティ|||让每种资产贡献同样多的风险，而不是投入同样多的钱。|||optimizer
hedge|对冲|Hedge|ヘッジ|||建立方向相反的头寸来抵消风险，同时也会减少可能的收益。||
leverage|杠杆|Leverage|レバレッジ|||用借来的钱扩大投资，收益和亏损同时放大。|总资产 ÷ 自有资金|3 倍杠杆时，下跌约 33% 就会亏光本金。|forex
systematic-risk|系统性风险|Systematic risk|システマティックリスク|||影响整个市场、无法靠分散消除的风险，也叫市场风险。||
liquidity-risk|流动性风险|Liquidity risk|流動性リスク|りゅうどうせいリスク||想卖的时候卖不掉，或只能大幅降价才卖得掉。|||risk
tail-risk|尾部风险|Tail risk|テールリスク|||概率很小、但一旦发生损失极大的情况。真实市场里它比正态分布预测的更常见。|||risk
tracking-error|跟踪误差|Tracking error|トラッキングエラー||TE|组合收益和基准收益之差的波动，指数基金越小越好。|收益差的年化标准差||
stress-test|压力测试|Stress test|ストレステスト|||假设历史危机或极端行情重演，看组合会亏多少。|||risk
black-swan|黑天鹅|Black swan|ブラックスワン|||事前几乎没人想到、影响巨大、事后又看似有迹可循的事件。||
kelly|凯利公式|Kelly criterion|ケリー基準|ケリーきじゅん||已知胜率和赔率时，长期增长最快的下注比例。实际中常只用一半，因为胜率是估计的。|胜率 − (1 − 胜率) ÷ 赔率|胜率 55%、赔率 1 比 1，每次最多押 10%。|calculators`,
  tech: `
candlestick|K 线|Candlestick|ローソク足|ローソクあし||用一根图形表示开盘、收盘、最高、最低四个价格，起源于日本江户时代的米市。|||chart
bull-bear-candle|阳线、阴线|Bullish and bearish candles|陽線・陰線|ようせん・いんせん||收盘高于开盘是阳线，低于开盘是阴线。中国习惯阳线用红色，美国习惯用绿色。|||chart
moving-average|移动平均线|Moving average|移動平均線|いどうへいきんせん|MA|最近若干天收盘价的平均，连成一条线，用来看趋势。它总是慢半拍。|最近 n 天收盘价之和 ÷ n||chart
golden-cross|金叉|Golden cross|ゴールデンクロス|||短期均线从下往上穿过长期均线，常被当作上涨信号，震荡时容易出错。|||backtest
death-cross|死叉|Death cross|デッドクロス|||短期均线从上往下穿过长期均线，常被当作下跌信号。|||backtest
macd|指数平滑异同移动平均线|Moving average convergence divergence|移動平均収束拡散法|いどうへいきんしゅうそくかくさんほう|MACD|两条指数均线的差和它的平滑线，用来看趋势的方向和力度。|DIF = EMA12 − EMA26，DEA = DIF 的 9 日 EMA||chart
rsi|相对强弱指标|Relative strength index|相対力指数|そうたいりょくしすう|RSI|最近上涨幅度占全部涨跌幅度的比例，0 到 100。常把 70 以上叫超买，30 以下叫超卖。|||chart
bollinger|布林带|Bollinger Bands|ボリンジャーバンド||BOLL|均线上下各加两倍标准差形成的通道。通道收窄，说明波动变小。|20 日均线 ± 2 × 20 日标准差||chart
stochastic|随机指标|Stochastic oscillator|ストキャスティクス||KDJ|收盘价处在最近高低价区间的什么位置。中国常用加了 J 线的 KDJ。|||chart
support|支撑位|Support|支持線|しじせん||价格多次跌到附近就反弹的位置。日文也说サポートライン。|||chart
resistance|压力位|Resistance|抵抗線|ていこうせん||价格多次涨到附近就回落的位置。日文也说レジスタンスライン。|||chart
gap|跳空缺口|Gap|窓|まど||今天的最低价高于昨天的最高价，或相反，中间没有成交的空档。|||chart
volume|成交量|Volume|出来高|できだか||一段时间里成交的股数或合约数，用来判断价格变动有没有资金支持。|||chart
trend-line|趋势线|Trend line|トレンドライン|||把几个低点或高点连起来的直线，用来看趋势有没有被打破。|||chart
atr|平均真实波幅|Average true range|アベレージ・トゥルー・レンジ||ATR|最近一段时间每天平均波动多少，常用来决定止损放多远。|||chart
divergence|背离|Divergence|ダイバージェンス|||价格创新高而指标没有创新高，或相反，提示趋势可能减弱。|||chart
fibonacci|斐波那契回撤|Fibonacci retracement|フィボナッチ・リトレースメント|||把一段涨跌按 38.2%、50%、61.8% 等比例划线，当作可能的回调位置。并没有可靠的统计依据。|||chart`,
  trade: `
market-order|市价单|Market order|成行注文|なりゆきちゅうもん||不指定价格，按当时的市价马上成交。成交快，但价格不确定。|||paper
limit-order|限价单|Limit order|指値注文|さしねちゅうもん||指定最高买价或最低卖价，到价才成交。价格确定，但可能不成交。|||paper
stop-order|止损单|Stop order|逆指値注文|ぎゃくさしねちゅうもん||价格跌破（或涨过）设定值时自动下单，多用来控制亏损。|||paper
stop-loss|止损|Stop loss|損切り|そんぎり||亏损达到事先定好的程度就卖出，避免小亏变大亏。|||journal
take-profit|止盈|Take profit|利益確定|りえきかくてい||赚到目标后卖出。日文常简称利確（りかく）。|||journal
bid-ask-spread|买卖价差|Bid–ask spread|スプレッド|||最低卖价和最高买价的差，是每次交易都要付的隐形成本。|最低卖价 − 最高买价||paper
order-book|盘口|Order book|板|いた||正在排队等待成交的买单和卖单，按价格排列。|||paper
slippage|滑点|Slippage|スリッページ|||实际成交价和下单时看到的价格之差，行情剧烈或数量太大时更明显。|||backtest
liquidity|流动性|Liquidity|流動性|りゅうどうせい||能不能很快买卖、又不明显影响价格。||
long-position|做多|Long position|買い建て|かいだて||买入并等待上涨。日文也说ロング。|||paper
short-selling|卖空|Short selling|空売り|からうり||借来股票先卖出，跌了再买回来还。上涨没有上限，亏损也就没有上限。|||paper
margin-trading|融资融券|Margin trading|信用取引|しんようとりひき||用账户资产作担保，借钱买股票或借股票来卖。||
margin-call|追加保证金|Margin call|追加証拠金|ついかしょうこきん||亏损使担保不足时，要在期限内补钱，否则会被强制平仓。日文简称追証（おいしょう）。||
price-limit|涨跌停|Daily price limit|値幅制限|ねはばせいげん||一天内价格最多能变动的范围。日文把涨停、跌停叫ストップ高、ストップ安。||沪深主板通常是 10%，科创板和创业板是 20%。|
settlement|交割|Settlement|受渡し|うけわたし|T+1|成交后钱和股票真正换手。美股 2024 年 5 月起是成交后 1 个营业日，日本股票是 2 个。||
arbitrage|套利|Arbitrage|裁定取引|さいていとりひき||同一样东西在两处价格不同，低买高卖赚差价，几乎不承担方向风险。||
hft|高频交易|High-frequency trading|高頻度取引|こうひんどとりひき|HFT|用程序在极短时间内大量下单，每笔赚很小的差价。||
backtest|回测|Backtesting|バックテスト|||用历史行情检验交易规则如果当时执行会怎样。|||backtest
overfitting|过拟合|Overfitting|過剰適合|かじょうてきごう||规则调得太贴合过去的数据，换一段行情就失效。参数越多越容易发生。|||backtest
win-rate|胜率|Win rate|勝率|しょうりつ||赚钱的交易占全部交易的比例。要和赚亏比一起看，胜率高也可能亏钱。|盈利笔数 ÷ 总笔数||journal
payoff-ratio|赚亏比|Payoff ratio|損益レシオ|そんえきレシオ||平均每笔赚的钱是平均每笔亏的钱的多少倍。|平均盈利 ÷ 平均亏损|胜率 40%、赚亏比 2，平均每笔仍赚 0.2 份风险。|journal`,
  crypto: `
crypto-asset|加密资产|Crypto asset|暗号資産|あんごうしさん||用密码学保证安全、记录在区块链上的数字资产。日本法律 2020 年起使用这个名称，以前叫仮想通貨。|||markets
blockchain|区块链|Blockchain|ブロックチェーン|||由很多电脑共同保存的账本，记录按顺序相连，写入后很难修改。||
bitcoin|比特币|Bitcoin|ビットコイン||BTC|2009 年上线的第一种加密货币，总量上限 2,100 万枚。|||chart
stablecoin|稳定币|Stablecoin|ステーブルコイン|||价格和美元等法定货币挂钩的加密资产，能不能守住取决于背后的储备。||
perpetual|永续合约|Perpetual futures|無期限先物|むきげんさきもの||没有到期日的期货，靠资金费率让价格贴近现货。|||calculators
funding-rate|资金费率|Funding rate|資金調達率|しきんちょうたつりつ||永续合约里多空双方定期互付的费用。为正时，多头付给空头。||
halving|减半|Halving|半減期|はんげんき||比特币大约每 4 年把新币奖励减少一半。最近一次是 2024 年 4 月，减到 3.125 枚。||
wallet|钱包|Wallet|ウォレット|||保管私钥的软件或硬件。丢了私钥，就再也取不回资产。||
staking|质押|Staking|ステーキング|||锁定代币来参与网络验证，换取奖励。锁定期间可能无法卖出，也可能被罚没。||`,
  personal: `
compound-interest|复利|Compound interest|複利|ふくり||利息也计入本金继续生息。时间越长，差别越大。|终值 = 本金 × (1 + 年利率)^年数|1 万元按每年 7% 增长，30 年后约 7.6 万元。|calculators
rule-of-72|72 法则|Rule of 72|72の法則|ななじゅうにのほうそく||快速估算翻倍时间：用 72 除以年收益率的百分数。|翻倍年数 ≈ 72 ÷ 年收益率（%）|每年 6%，大约 12 年翻倍。|calculators
dca|定投|Dollar-cost averaging|ドルコスト平均法|ドルコストへいきんほう|DCA|每隔固定时间投入固定金额，价格低时自然买得多。日文也叫積立投資。|||calculators
emergency-fund|应急储备金|Emergency fund|生活防衛資金|せいかつぼうえいしきん||放在随时能取的地方、应付失业或生病的钱，通常是 3 到 6 个月的生活费。|||goals
net-worth|个人净资产|Net worth|純資産|じゅんしさん||拥有的一切减去所有欠款。|总资产 − 总负债||networth
apr|实际年利率|Annual percentage rate|実質年率|じっしつねんりつ|APR|把手续费也算进去的年化借款成本，用来比较不同贷款。||分 12 期、每期手续费 0.6%，实际年利率大约是 13%，不是 7.2%。|loans
level-payment|等额本息|Level-payment loan|元利均等返済|がんりきんとうへんさい||每月还款额相同，开始时大部分是利息。总利息比等额本金多。|||loans
equal-principal|等额本金|Equal-principal loan|元金均等返済|がんきんきんとうへんさい||每月归还同样多的本金，利息逐月减少，所以开始时还得多，后面越来越少。|||loans
mortgage|住房贷款|Mortgage|住宅ローン|じゅうたくローン||用房子作抵押的长期贷款，还不上时银行可以处置房子。|||loans
nisa|少额投资免税制度|Nippon Individual Savings Account|少額投資非課税制度|しょうがくとうしひかぜいせいど|NISA|日本的投资免税账户。2024 年起每年最多投入 360 万日元，终身 1,800 万日元，收益不用交税。|||tax
ideco|个人型定额供款养老金|Individual-type defined contribution pension|個人型確定拠出年金|こじんがたかくていきょしゅつねんきん|iDeCo|日本的自愿养老账户。缴费可以全额抵扣所得，原则上 60 岁以后才能取。||
public-pension|公共养老金|Public pension|公的年金|こうてきねんきん||日本分两层：20 岁起人人加入的国民年金，以及公司职员另外加入的厚生年金。||
income-tax|个人所得税|Individual income tax|所得税|しょとくぜい||按收入分级计算的税，收入越高，超出部分的税率越高。||中国综合所得税率从 3% 到 45%，只有超过每一级的部分才按更高税率。|tax
resident-tax|住民税|Resident tax|住民税|じゅうみんぜい||日本的地方税，按上一年所得计算，所得部分大约 10%。所以换工作或回国后，第二年仍可能要交。||
withholding|代扣代缴|Withholding tax|源泉徴収|げんせんちょうしゅう||发工资或付利息时，由支付方先把税扣下来代交。|||tax
year-end-adjustment|年末调整|Year-end tax adjustment|年末調整|ねんまつちょうせい||日本公司在年底替员工重新计算全年所得税，多退少补。中国类似的是次年的综合所得汇算清缴。|||tax
real-return|实际收益率|Real return|実質リターン|じっしつリターン||扣掉通胀之后，购买力真正增加了多少。|(1 + 名义收益率) ÷ (1 + 通胀率) − 1|收益 5%、通胀 3%，实际收益约 1.9%。|calculators
fire|财务自由|Financial independence, retire early|経済的自立と早期リタイア|けいざいてきじりつとそうきリタイア|FIRE|投资收益足够支付生活费，不再依赖工资。常见的估算是攒够 25 年的开支。|目标资产 = 年开支 ÷ 4%|每年花 12 万元，目标约 300 万元。|goals
deposit-insurance|存款保险|Deposit insurance|預金保険|よきんほけん||银行倒闭时对存款的保障。中国每人每家银行最高 50 万元，日本是本金 1,000 万日元加利息。||`,
};

export const TERMS = Object.entries(RAW).flatMap(([cat, text]) => text.trim().split('\n').map(line => {
  const [id, zh, en, ja, kana, abbr, def, formula, example, page] = line.split('|');
  return { id, zh, en, ja, kana: kana || '', abbr: abbr || '', cat, def, ...(formula ? { formula } : {}), ...(example ? { example } : {}), ...(page ? { page } : {}) };
}));
export const TERM = new Map(TERMS.map(t => [t.id, t]));

/* ---------- 查找 ---------- */
/** 统一大小写、全角半角和平假名，方便输入 */
export const fold = s => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60)).replace(/[\s・·\-–—/]/g, '');
const index = new Map(TERMS.map(t => [t.id, { head: [t.zh, t.en, t.ja, t.kana, t.abbr].map(fold), def: fold(t.def) }]));
/** 按中、英、日、假名、缩写查，排在前面的是开头相同的，最后才是解释里提到的 */
export function lookup(q, list = TERMS) {
  const s = fold(q);
  if (!s) return list;
  const rank = t => { const { head, def } = index.get(t.id); return head.some(h => h === s) ? 0 : head.some(h => h.startsWith(s)) ? 1 : head.some(h => h.includes(s)) ? 2 : def.includes(s) ? 3 : 9; };
  return list.map(t => [rank(t), t]).filter(x => x[0] < 9).sort((a, b) => a[0] - b[0]).map(x => x[1]);
}

/* ---------- 自测 ---------- */
export const MODES = [{ id: 'zh-en', label: '中文 → 英文' }, { id: 'en-zh', label: '英文 → 中文' }, { id: 'ja-zh', label: '日文 → 中文' }, { id: 'zh-ja', label: '中文 → 日文' }, { id: 'def-zh', label: '解释 → 中文' }];
const FACE = { zh: t => t.zh, en: t => t.en, ja: t => t.ja, def: t => t.def.replaceAll(t.zh, '〔　〕') };
const shuffle = (list, rnd) => { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
/** 出题：每题 4 个选项，干扰项优先取同一类。weigh(term) 越大越容易被抽到 */
export function makeQuiz({ list, mode = 'zh-en', n = 10, rnd = Math.random, weigh = () => 1 }) {
  const [from, to] = mode.split('-'), face = FACE[from], back = FACE[to];
  const picked = list.map(t => [-Math.log(1 - rnd()) / weigh(t), t]).sort((a, b) => a[0] - b[0]).slice(0, n).map(x => x[1]);
  return picked.map(t => {
    const used = new Set([back(t)]), others = [];
    for (const o of [...shuffle(TERMS.filter(x => x.cat === t.cat), rnd), ...shuffle(TERMS, rnd)]) { if (others.length === 3) break; if (o.id !== t.id && !used.has(back(o))) { used.add(back(o)); others.push(o); } }
    return { id: t.id, ask: face(t), kana: from === 'ja' ? t.kana : '', options: shuffle([t, ...others], rnd).map(o => ({ id: o.id, text: back(o), kana: to === 'ja' ? o.kana : '' })) };
  });
}
