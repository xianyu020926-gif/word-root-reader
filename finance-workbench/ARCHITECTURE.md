# 金融工作台 · 架构与接口契约

纯静态 ES Modules，无构建步骤。同一份代码跑在三种环境：claude.ai Artifact、本机 `node server.mjs`、任意静态托管。
所有模块只依赖本文件列出的接口；改接口先改这里。

## 0. 硬规则（每个文件都适用）

1. **不写构建、不引外部库**。只能 `import` 本目录内的文件。Preact 一律从 `js/vendor/preact.js` 取。
2. **数值约定**：收益率、利率、波动率、权重在代码里一律是小数（5% = `0.05`）。只在输入框和显示时转换成百分数。
3. **缺失值**：指标预热期等缺失用 `NaN`，判断用 `Number.isFinite(v)`。不要用 `null` 或 `0` 冒充。
4. **日期**：自然日用本地 `'YYYY-MM-DD'` 字符串（`today()`，绝不用 `toISOString()` 取今天）。K 线 `t` 是毫秒；日线及以上 `t = Date.UTC(y,m,d)`，显示用 `barLabel(t, interval)`。
5. **外来文本永远是文本**：CSV、用户输入、AI 输出、数据库里的字符串一律走 Preact 文本插值，不用 `innerHTML` / `dangerouslySetInnerHTML`。
6. **禁止** `alert/confirm/prompt/window.print/window.open/<a download>`（Artifact 里会被拦）。用 kit 的 `confirmBox/promptBox/toast` 和 `platform.saveFile`。
7. **不访问外网**。需要联网的只有 `platform.ai` 和 `core/live.js`。
8. **诚实标注**：模拟行情、示例数据、估算口径必须在界面上写清楚。不虚构真实公司的数据，不写"保证""推荐买入"之类的话。
9. localStorage 只经 `useLocal`（界面偏好）或 `store`（业务数据）访问，直接访问要 try/catch。
10. 界面文字简体中文，专业术语可带英文缩写。句子短，按钮写动作（"保存交易"，不写"确定"）。
11. 路由 hash 只能是 `#字母数字连字符`，不能带参数；不得用 `settings / sidebar / customize / upgrade / downloads / comment-*`。
12. 性能：单次渲染里不做超过 ~50ms 的计算；重计算放 `useMemo`，更重的（蒙特卡洛、参数寻优）分片执行并显示进度，可取消。

## 1. 目录

```
index.html            外壳
server.mjs            本机服务器（静态 + 实时行情代理 + AI 代理），零依赖
css/tokens.css        设计令牌（颜色、字号、间距、明暗）
css/app.css           外壳和通用组件
css/p-*.css           各页面组自己的样式（home desk market company chart trade portfolio risk quant derivs finance plan tools）
js/main.js            启动、外壳、导航、命令面板
js/registry.js        页面注册表
js/vendor/            Preact / hooks / htm
js/core/              platform store market sim universe fundamentals fx format router holdings live
js/demo/              示例数据（portfolio finance goals research alerts journal paper），core/demo.js 汇总
js/ui/                kit.js（组件） icons.js ai.js（AI 解读弹层）
js/charts/            basic.js（通用图表） kline.js（专业 K 线）
js/lib/               纯函数金融计算库（无 DOM、无 store，可在 Node 里测试）
js/pages/             每个页面一个文件，默认导出 Preact 组件
data/                 真实历史样本等静态数据
tests/                node --test 单元测试；tests/fixtures 是 Python 参考库算出的对照值
```

## 2. 视觉规范

气质：央行公报。白底、墨字、一种深青，细线分栏；左侧导航是整块深青色域。夜间同一思路。

- 标题用衬线 `--serif`，正文和数字用 `--sans`；表格和坐标轴数字加 `tabular-nums`（`.num` 类已含）。
- 面板不是带边框的卡片：`Panel` = 顶部一条墨色细线 + 标题 + 内容。不要自己加圆角阴影盒子。
- **红绿只表示涨跌**：用 `--rise` / `--fall`（随"红涨绿跌 / 绿涨红跌"设置切换），并且一定带 +/− 或 ▲▼。分类颜色用 `--c1…--c8`，按顺序取，不循环，不拿来表示好坏。
- 状态色 `--warn`，警示要带图标或文字。强调色只有 `--teal`。
- 字号不小于 13px（坐标轴刻度可 12px）。触屏下控件高 44px、输入框 16px（kit 已处理）。
- 必须在 360px、700px、1280px 宽都不出现整页横向滚动；宽表放进 `Table`（自带横滚容器）。
- 明暗两套都要能看清：只用令牌变量，不写死颜色。
- 不要：渐变、发光、emoji 当图标、全大写小标签、每个数字都贴标签、双 Y 轴、饼图比大小。

常用类：`.grid.g2/.g3/.g4`（等分，自动折行）、`.grid.g21`（2:1）、`.grid.g12`（1:2）、`.row`（横排、可换行、垂直居中、gap 10px）、`.stack`（竖排 gap 14px）、`.spread`（两端对齐）、`.num`（等宽数字右对齐）、`.muted`、`.small`（13px）、`.up/.down/.flat`（涨跌色）、`.nowrap`、`.wide`（grid 里横跨整行）。

## 3. Preact

```js
import { html, useState, useEffect, useMemo, useRef, useCallback } from '../vendor/preact.js';
export default function MyPage({ params }) { return html`<${Page} title="…">…<//>`; }
```

注意 htm 语法：组件写 `<${Comp} a=${x} />`，闭合 `<//>`；class 用 `class`；列表给 `key`。事件用 `onInput/onClick/onChange`。

## 4. core

### core/format.js
```js
fmt.num(x, dp=2)  fmt.int(x)  fmt.pct(x, dp=2)      // 0.0123 → 1.23%
fmt.spct(x, dp=2) fmt.signed(x, dp=2)               // +1.23% / −1.23%
fmt.money(x, ccy='CNY', dp)  fmt.smoney(...)        // ¥1,234.50
fmt.compact(x, dp=2) fmt.cmoney(x, ccy, dp)         // 1.23 万 / 4.56 亿
fmt.price(symbolOrInstrument, x)                    // 按标的小数位
fmt.date('2026-12-25'|ms)  fmt.time(ms) fmt.dt(ms) fmt.ago(ms) fmt.month('2026-12')
today() addDays(d,n) addMonths(d,n) daysBetween(a,b) ym(d) parseDate(d)→Date  toDateStr(Date)
dir(x) → 'up'|'down'|'flat'     uid(prefix?) → string     clamp(x,a,b)
```
非有限数统一显示 `—`。

### core/store.js（业务数据，本地优先，有云端数据库时自动同步）
```js
store.all(name) store.get(name,id)
store.put(name, item) → item                 // 没有 id 自动生成；写 createdAt/updatedAt
store.patch(name, id, partial) → item
store.putMany(name, items)
store.remove(name, idOrIds) → undo()         // 返回撤销函数，配 toast('已删除', {action:'撤销', onAction: undo})
store.getDoc(name, defaults) store.setDoc(name, partial)   // 单例文档
store.subscribe(name, fn) → unsub
useCollection(name) → item[]   useDoc(name, defaults) → [value, set(partial)]
store.hasDemo(names?) store.hasMine(names?) store.clearDemo()   // 示例数据；item.demo === true
store.exportAll() store.importAll(obj, 'merge'|'replace')
```
示例数据不落库：用户改动某条示例后它变成用户自己的数据。页面展示示例数据时放 `<${DemoNote} names=${['transactions']} />`。

集合与字段：
```
portfolios    {id,name,currency,benchmark,method:'avg'|'fifo',note}
transactions  {id,portfolioId,date,type:'buy'|'sell'|'dividend'|'split'|'deposit'|'withdraw'|'fee'|'interest',symbol?,qty?,price?,fee?,tax?,currency,amount?,ratio?,note}
              // buy/sell 用 qty*price；dividend/deposit/withdraw/fee/interest 用 amount(正数)；split 用 ratio(1拆2 → 2)
instruments   {id:symbol,symbol,name,type,currency,sector,dp,price,priceDate,source:'manual'|'csv'|'ai'|'live'}  自定义标的
bars          {id:symbol,interval:'1d',t:[],o:[],h:[],l:[],c:[],v:[]}   导入的 K 线（列式）
watchlists    {id,name,symbols:[],order}
alerts        {id,symbol,kind:'price'|'pct'|'indicator',op:'>='|'<='|'crossUp'|'crossDown',value,indicator?,active,repeat,triggeredAt,note}
notes         {id,title,body,symbols:[],tags:[],pinned}
journal       {id,symbol,name,side:'long'|'short',openDate,closeDate,entry,exit,qty,stop,target,fee,setup,emotion,rating,tags:[],note}
events        {id,date,time,title,kind,symbol,note}
accounts      {id,name,kind:'cash'|'bank'|'wallet'|'credit'|'invest'|'asset'|'loan',currency,opening,openingDate,order,archived,portfolioId?}
entries       {id,date,type:'expense'|'income'|'transfer',amount,currency,accountId,toAccountId?,toAmount?,category,payee,note,tags:[]}
budgets       {id,category,amount,currency}      // 每月额度
recurring     {id,name,type,amount,currency,accountId,category,freq:'monthly'|'weekly'|'yearly',day,next,active}
goals         {id,name,target,saved,currency,deadline,monthly,rate,note}
loans         {id,name,principal,rate,months,method:'annuity'|'principal',startDate,currency,prepay:[{month,amount,mode}]}
strategies    {id,name,kind,params,code?}        screens {id,name,rules}      valuations {id,name,symbol,model,inputs}
trainings     {id,at,pool,symbol,t0,length,fee,short,capital,seed,actions,ret,hold,percentile,winRate,maxDD,trades,points}
optstrats     {id,name,symbol,spot,legs}         layouts {id,name,...}        drawings {id:symbol,items:[]}
chats         {id,title,messages:[{role,content,sources?}],context}              alertlog {id,alertId,symbol,text,value,t,read}
snapshots     {id:'YYYY-MM-DD',date,assets,liabilities,net,currency}            // 净资产快照
文档：prefs{theme,updown,currency,density,fx,…}  paper{…}  home{widgets}  flash{…}
```

### core/market.js（行情门面，全部同步返回）
```js
market.list({type, q, source}) → Instrument[]      // type: index stock etf fx commodity crypto rate custom history
market.get(symbol) → {symbol,name,en,type,currency,sector,dp,lot,source:'sim'|'history'|'custom'|'live',desc}
market.quote(symbol) → {symbol,name,price,prevClose,open,high,low,change,pct,volume,turnover,time,source}
market.bars(symbol, interval='1d', {count,from,to}={}) → [{t,o,h,l,c,v}]   // 1m 5m 15m 30m 60m 1d 1w 1mo；末根是进行中的
market.closes(symbol, count) → {t:[],c:[]}
market.aligned(symbols, {count, interval}) → {t:[], close:{sym:[]}, ret:{sym:[]}}  // 按日期取交集；ret 比 t 少一个
market.fundamentals(symbol) → {marketCap,shares,pe,pb,ps,peg,evEbitda,dividendYield,eps,bps,roe,roa,grossMargin,netMargin,debtRatio,currentRatio,revGrowth,profitGrowth,fcfYield,beta,…}|null
market.statements(symbol) → {annual:[…], quarterly:[…]}|null
market.depth(symbol) → {bids:[[价,量]×5], asks:[[价,量]×5]}     market.tape(symbol,n) → [{t,p,q,side}]
market.setManualPrice(symbol, price, {date, source})             market.addCustom(inst, bars?)
market.loadHistory() → Promise   useHistory() → bool             // 真实历史样本 data/history.json
useQuote(symbol) useQuotes(symbols) useTick(ms=1000)
barLabel(t, interval) → string   SECTORS → string[]
```
模拟市场：虚构公司 + 模拟价格，由种子确定，同一时刻任何设备看到的价格一致；7×24 连续交易，交易日界为北京时间 0 点。年化一律用 `barsPerYear(bars)`，不要写死 252。

### core/fx.js
```js
fx.rate(from,to) fx.convert(x,from,to) fx.list → [{code,name,sign,dp}] fx.info() → {source,date} fx.setRates({CNY:7.0,…},{source,date})  // 每 1 USD 折合
```

### core/router.js
```js
go(pageId, params?)   useRoute() → {id, params}   useSymbol() → [symbol, setSymbol]   // 全局当前标的
```

### core/holdings.js（组合快照，首页/风险/优化/净资产共用）
```js
useHoldings(portfolioId|'all') → {portfolio, base, positions:[{symbol,name,type,sector,currency,qty,avgCost,price,marketValue,cost,unrealized,unrealizedPct,dayChange,dayPct,weight,realized,dividends}], cash, cashByCcy, marketValue, total, dayChange, dayPct, unrealized, realized, dividends, invested}
// 金额均已折成 base 币种，avgCost/price 是标的原币
```

### core/platform.js
```js
platform.kind → 'claude'|'local'|'web'     usePlatform() → {kind, ai, search, download}     useSync()（store.js）→ {mode:'cloud'|'server'|'local', pending, error}
platform.saveFile(filename, data, mime) → Promise<bool>     platform.copy(text) → Promise<bool>
platform.ai.ask(input, {system,onText,signal,webSearch,tier}) → Promise<{text,sources:[{url,title}],truncated}>
platform.ai.json(input, opts) → Promise<any>
```

## 5. ui/kit.js（`memo` 从 vendor/preact.js 取；文字按钮用 `class="link"`；只对键盘用户有意义的块加 `class="keys-only"`）

```js
Page({title, desc, actions, children})            Panel({title, sub, actions, children, class})
Stats({items:[{label,value,delta,dir,hint}]})     KV({items:[[k,v]…], cols=2})
Tabs({items:[{id,label,count}], value, onChange}) Seg({items:[{id,label}]|string[], value, onChange})
Button({kind:'primary'|'default'|'ghost'|'danger', size:'sm', icon, onClick, disabled, type, title})  IconButton({icon,label,onClick,pressed})
Field({label,hint,error,children})                Input({value,onInput(str),placeholder,…}) Textarea(…)
NumInput({value,onChange(numOrNaN),min,max,step,prefix,suffix,pct,dp})      // pct=true 时外部传小数、框里显示百分数
Select({value,onChange,options:[{value,label}]|string[]})  DateInput({value,onChange})
Check({checked,onChange,label}) Switch({checked,onChange,label}) Slider({value,onChange,min,max,step,fmt,label})
Table({columns:[{key,label,align:'r',render(row,i),sort:true|(row)=>v,width,hideSm}], rows, rowKey, onRow, sort:{key,dir}, empty, max, foot, stack})
Change({value,pct,dp,plain})                      Sym({symbol,sub,to='chart'})           SymbolPicker({value,onChange,types,multi,placeholder})
Badge({tone:'teal'|'warn'|'up'|'down'|'mute'})    Empty({icon,title,desc,action})        Note({tone:'info'|'warn'})  Progress({value,max,tone,label})
Menu({label,icon,items:[{label,icon,onClick,danger}]})  Disclosure({title,open,children})  Loading({label,progress})  DemoNote({names})  SourceTag({source})
openModal(({close}) => vnode, {title,width})  confirmBox({title,desc,ok,danger}) → Promise<bool>  promptBox({title,label,value}) → Promise<string|null>
toast(text, {tone:'ok'|'warn', action, onAction})
useLocal(key, initial) → [v,set]   useSize(ref) → {w,h}   useInterval(fn,ms)   useDebounced(v,ms)
Icon({name,size})  // 名字见 js/ui/icons.js
```
`ui/ai.js`：`<${AskAI} title="AI 解读" prompt=${str} data=${obj} />`，没有 AI 能力时自动隐藏。

## 6. charts/basic.js（SVG，自适应宽度，自带悬停提示和"表格"视图切换）

```js
LineChart({series:[{name,values:[],color,area,dash,width}], x:[], xType:'date'|'time'|'num'|'cat', yFmt, xFmt, height=260, refs:[{y,label}|{x,label}], bands:[{from,to,label}], marks:[{x,y,label,tone}], log, zero, legend, table})
BarChart({items:[{label,value,color,hint}], horizontal, fmt, height, signed, max})   // signed=true 正负用涨跌色
GroupedBars({labels:[], series:[{name,values,color}], stacked, fmt, height})
ShareBar({items:[{label,value,color}], fmt})       // 占比：分段横条 + 图例，代替饼图
Heatmap({rows:[], cols:[], values:[[]], fmt, scale:'div'|'seq'|'updown', min, max, onCell(r,c), cellH, showValues})
Treemap({items:[{id,label,value,change,group,hint}], height, fmt, onClick(item)})
Scatter({points:[{x,y,label,size,color,hint}], line:[{x,y}], xFmt, yFmt, xLabel, yLabel, height, onPoint})
Histogram({values, bins, fmt, height, refs:[{x,label}], split})  // split 处左右不同色
Waterfall({items:[{label,value,total}], fmt, height})
Sparkline({values, width=96, height=28, dir, fill})
FanChart({x, bands:[{name,lo:[],hi:[]}], mid:[], yFmt, height})
SERIES → ['var(--c1)',…'var(--c8)']   colorAt(i)  useWidth(ref)  niceTicks
```
补充：
- 一律传 `fmt`/`yFmt`（只收一个参数），否则提示和表格也会被取成约 3 位有效数字。`height` 是含图例和坐标轴的总高；横向条形图、Heatmap、ShareBar 按内容自定高度。
- 通用 `ariaLabel`、`table:false`（不要表格切换）。LineChart 另有 `xLabel yLabel`，`bands` 可带 `axis:'y'`，`marks.tone` 取 up/down/warn/teal；FanChart 同样支持，另加 `midName series`。
- Scatter：`lineName lineColor labels`，点可带 `group`；最大 `size` 在 3–48 之间时当像素直径用。Histogram：`bins` 可传 `[{lo,hi,n}]`，另有 `splitNames colors`。Waterfall：`signed`。Treemap：`range` 固定色阶，`change` 用小数。Sparkline：`width:'100%'`、`dot color`。
- 涨跌色在自定义 `color` 里写 `var(--rise)` / `var(--fall)`。

## 7. charts/kline.js（Canvas，触屏可用）

```js
KLine({bars, interval, height=460, type:'candle'|'hollow'|'ohlc'|'line'|'area'|'ha', overlays:[{key,params}], panes:[{key,params}],
  marks:[{t,price,kind:'buy'|'sell'|'note',text}], lines:[{id,price,label,tone,onDrag(price)}], compare:[{name,color,points:[{t,v}]}],
  log, count=120, tool, drawings, onDrawings(list), onToolDone, onHover(info), apiRef, compact})
```
`overlays/panes` 的 `key` 来自 `lib/indicators.js` 的 `INDICATORS`。

## 8. lib（纯函数）

所有函数对非法输入返回 `NaN` 或空数组，不抛错（`compile` 等解析类除外，抛带中文说明的 `Error`）。

### indicators.js
```js
sma ema wma rma dema tema hma (x,n)   stdev(x,n)总体   highest lowest change roc mom (x,n)   cross(a,b)→[1|-1|0]
boll(x,n=20,k=2)→{mid,up,low,width,pctB}   macd(x,12,26,9)→{dif,dea,hist} // hist=2×(DIF−DEA)，A 股口径
rsi(x,n=14)Wilder  kdj(bars,9,3,3)→{k,d,j}  wr cci mfi cmf atr(bars,n)  tr obv(bars)  adx(bars,14)→{pdi,mdi,adx,adxr}
vwap(bars)  sar(bars,.02,.2)  supertrend(bars,10,3)→{line,dir}  ichimoku(bars,9,26,52)→{tenkan,kijun,spanA,spanB,chikou}
donchian(bars,20)→{up,mid,low}  keltner(bars,20,2,10)  trix(x,12) dma(x,10,50,10) bias(x,n) psy(x,n) aroon(bars,25)→{up,down}
heikinAshi(bars)→bars  zigzag(bars,pct)→[{i,t,price,kind}]  volumeProfile(bars,bins)→[{lo,hi,v,up}]  patterns(bars)→[{i,t,key,name,dir}]  fib(a,b)→[{r,price}]
INDICATORS → [{key,name,pane:'main'|'sub',params:[{key,label,def,min,max,step}],calc(bars,params)→{lines:[{key,name,values,style:'line'|'hist'|'dots'|'cloud'}],levels:[],range:[]}}]
```
### stats.js
```js
mean median variance std(x,ddof=1) skew kurt(超额) quantile(x,p) cov corr covMatrix(list) corrMatrix(list) linreg(x,y)→{a,b,r2,se,t,n}
returns(closes) logReturns cumulate(rets,v0=1) drawdown(values)→{series,max,peak,trough,recovery,length} rolling(x,n,fn) rollingCorr ewmaVol(rets,λ=.94)
normCdf normPdf normInv histogram(x,bins)→[{lo,hi,n}] autocorr jarqueBera→{stat,p} adf(x)→{t,crit,stationary} halfLife hurst
rng(seed)→()=>[0,1) randn(r) cholesky matMul matInv solve transpose  barsPerYear(bars|times)→number
```
### perf.js
```js
perf(values, times, {rf=0, bench})→{total,cagr,vol,sharpe,sortino,calmar,maxDD,ddLength,best,worst,winRate,skew,kurt,var95,cvar95,ulcer,omega, beta,alpha,te,ir,corr,upCapture,downCapture}
monthlyReturns(values,times)→[{y,m,r}]  yearlyReturns→[{y,r}]  rollingReturn  drawdownTable(values,times,top=5)→[{peak,trough,recovery,depth,days}]
```
### risk.js
```js
varHist(rets,c=.95) varParam varCF varMC({mu,cov,w,n,seed,c}) cvarHist cvarParam        // 返回正数损失比例
portfolioReturns(retMatrix,w) portVol(w,cov) riskContribution(w,cov)→[{mc,cc,pct}] componentVar(w,cov,c)
SCENARIOS→[{id,name,desc,shocks:{type|sector:pct}}]  stress(positions,shocks)→{total,items}  kupiec(rets,vars,c)→{breaches,expected,lr,p}
```
### optimize.js
```js
minVar maxSharpe riskParity invVol maxDiv hrp equal   // (ctx)→w[]，ctx={mu,cov,rf,lo,hi}
frontier(ctx,points=40)→[{ret,vol,w}] target(ctx,ret) randomPorts(ctx,n,seed) blackLitterman({cov,wMkt,delta,tau,P,Q,conf})→{mu,cov} shrink(list)→cov
rebalance({positions,targets,cash,total,minTrade,lot,feeRate})→[{symbol,from,to,qty,amount,side}]
```
### montecarlo.js
```js
gbm({s0,mu,sigma,steps,dt,n,seed}) bootstrap({rets,s0,steps,n,block,seed})→{paths,quantiles}  fan(paths,[.05,.25,.5,.75,.95])
planSim({start,monthly,years,mu,sigma,inflation,withdrawAfter,withdraw,n,seed})→{fan,successRate,ruinAge,…}
```
### options.js
```js
bs({type:'call'|'put',S,K,T,r,q=0,v})→{price,delta,gamma,theta,vega,rho,vanna,volga,charm,itm}   // theta/天，vega/1%，rho/1%
black76 binomial({…,steps,american}) barrier({…}) asianMC({…}) digital({…}) impliedVol(price,opt)→number
STRATS→[{key,name,view,desc,build(S,v,T)→legs}]  legs:[{type:'call'|'put'|'stock',side:1|-1,qty,K,T,premium,v}]
payoff(legs,S,{t,r,q,mult}) breakevens(legs,…) extremes(legs,…)→{maxProfit,maxLoss} greeks(legs,S,{…}) smileVol(K,S,T,{atm,skew,curv}) chain({S,T,r,q,atm,skew,curv,strikes})
```
### bonds.js
```js
priceBond({face,coupon,freq,ytm,years})→{dirty,clean,accrued,flows} ytm({…,price}) duration({…})→{macaulay,modified,convexity,dv01}
schedule({settle,maturity,coupon,freq,face}) dayCount(a,b,conv) bootstrap(points) interp(curve,t) forward(curve,t1,t2) nelsonSiegel(p,t) fitNS(points) zSpread
```
### tvm.js
```js
fv pv pmt nper rate npv(rate,flows) irr(flows) xirr([{date,amount}]) mirr ear nominal cagr doubling realRate
grow({initial,monthly,annual,years,timing,inflation})→{final,contributed,interest,series} dca({prices,amount,…})
loan({principal,rate,months,method,startDate,prepay})→{rows:[{n,date,payment,principal,interest,balance}],totalInterest,totalPaid,months}
flatRateApr({principal,months,feeRate}) kelly({p,b}) positionSize({equity,riskPct,entry,stop,lot}) breakeven liquidation({side,entry,leverage,mmr}) fire({…})
```
### valuation.js
```js
capm wacc dcf({…})→{ev,equity,perShare,rows,tvShare} reverseDcf ddmGordon ddmTwoStage residualIncome sensitivity(fn,xs,ys)
ratios(statement,prev) dupont(statement) altmanZ piotroski(cur,prev)→{score,items} multiples football
```
### portfolio.js
```js
positions(transactions,{method,asOf})→{list:[{symbol,currency,qty,cost,avgCost,realized,dividends,fees,first}],cash:{ccy:amt},closed:[…]}
equityCurve(transactions,{priceAt(symbol,date),convert(x,from,to,date),base,from,to,method})→[{date,value,flow,invested}]  twr(curve)→{total,annual,series} mwr(curve)
brinson({port,bench})→[{sector,allocation,selection,interaction}]  exposures(positions,key)→[{key,value,weight}]  hhi(weights)
```
### backtest.js
```js
STRATEGIES→[{key,name,desc,params:[{key,label,def,min,max,step}],signal(bars,params)→target[]}]     // 目标仓位 -1…1，当根收盘后算出
compile(expr)→(bars)=>number[]|boolean[]    // 表达式语言：close open high low vol、ma(close,20)、cross(a,b)、and or not、> < + - * /
run({bars,target|strategy,params,capital,fee,slip,exec:'nextOpen'|'close',stop,takeProfit,trail,short,size})→{equity:[],times:[],bench:[],trades:[…],exposure,metrics}
optimize({bars,strategy,grid,metric,onProgress,signal})→Promise<[{params,metrics}]> walkForward({…})
```
### ledger.js / tax.js / csv.js
```js
balances(accounts,entries,{asOf})→{accountId:amt}  monthSummary(entries,ym,convert)→{income,expense,net,byCategory}  monthlySeries(entries,n,convert)  netWorth({accounts,entries,convert,investValue,asOf}) CATEGORIES guessCategory(text)
iit({income,social,special,other})→{taxable,tax,rate,net,…} bonusTax(x) compareBonus({…}) withholding({…12 个月}) laborTax
parse(text)→{header,rows} stringify(rows,cols) parseBars(text)→{bars,format,skipped} decode(arrayBuffer)→string  // 自动识别 GBK/UTF-8、中英文表头
```

## 9. 测试与自查

- 单元测试：`node --test "finance-workbench/tests/*.test.mjs"`
- 看页面：`node finance-workbench/tests/tools/shot.mjs <pageId> [--w 1280] [--h 900] [--dark] [--touch] [--full] [--empty] [--out 路径] [--do "js 表达式"]`，会打印控制台错误和横向溢出。自带临时服务器，不用先启动什么。
- 较长的交互脚本：`import { open } from '…/tests/tools/browser.mjs'`，`const { page, sleep, errors, shot, overflow, close } = await open('ledger', { w: 390 })`。
- 不要留常驻的服务器进程。

## 10. 页面开发约定

**页面间跳转参数**（`go(id, params)`，页面用 props.params 接收；同页再次跳转时 params 会变，要用 effect 响应）
```
任意标的页  {symbol}              chart company paper backtest valuation options alerts watchlist notes
新建        {action:'new', …预填字段}   portfolio(type,symbol,qty,price) ledger(type,amount,…) notes(title,body,symbol) alerts(symbol,kind,op,value) journal(交易字段) calendar(date)
其他        glossary{term} data{tab} calculators{tool} assistant{prompt} portfolio{tab,id} markets{tab} company{tab} goals{tab} loans{tab}
```

**共享模块**（各页面共用，改之前先看有谁在用）
```js
lib/events.js     eventsBetween(from, to, {user=[], symbols=[], recurring=[], loans=[]}) → [{id,date,time?,title,kind,symbol?,note?,source:'rule'|'user'|'bill'}]  // 按日期升序
lib/glossary.js   TERMS → [{id,zh,en,ja,kana,abbr,cat,def,formula?,example?}]   CATEGORIES
core/paper.js     startPaper(notify)  usePaper() → {account, positions, orders, equity,…}  paper.place(order) paper.cancel(id)
core/alerts.js    evaluate(alert)→{value,hit}  describe(alert)→string  alertValue(alert,v)  alertGap(alert,v)→{gap,text}  INDICATOR_ALERTS
core/curve.js     priceAt(symbol,date)  portfolioCurve(id='all',base)→[{date,value,flow,invested,…}]  useCurve(id,base)      // 组合逐日净值，带缓存
core/worth.js     worth(base)→{assets,liabilities,net,byKind,accounts,invested}  worthSeries(months,base)  useWorth()  useWorthSeries(months)   // 总览与净资产必须都用它
core/fees.js      estimateFees(inst,side,qty,price)→{fee,tax}  feePreset(key)  FEE_PRESETS      // 录入交易、模拟盘、回测的默认费率
market.elapsed(symbol)  当天日线走完的比例，算量比要除以它；一年按 365 根日线（模拟市场每天交易），"52 周"一律按最近 365 天
```

**新增文件**：页面专属的纯逻辑放 `js/lib/<页面id>*.js`，测试放 `tests/<页面id>*.test.mjs`；页面太长时把子组件放 `js/pages/<页面id>/*.js`。单个文件控制在 600 行左右以内。样式写在所属页面组的 `css/p-*.css`，类名带页面前缀（如 `.ch-…`）。

**每个页面都要做到**
1. 首屏就有内容：默认值算得出结果，不要让人先填一堆表单。首次使用、清空示例后（`--empty`）有明确的空状态和下一步按钮。
2. 展示示例数据时放 `DemoNote`；模拟行情相关的结论写清"模拟"。
3. 删除类操作立即执行并给"撤销"（`toast` 的 action），不可恢复的才用 `confirmBox`。
4. 参数、筛选、标签页用 `useLocal` 记住；用户明确保存的内容进 `store`。
5. 每秒刷新的只有必须刷新的小组件：在小组件里调 `useQuote`，不要让整页每秒重算；重计算用 `useMemo`，依赖里不放 tick。
6. 公式口径用 `Disclosure` 或字段 `hint` 简短写明；不写长篇说明，不写"使用方法"段落。
7. 数字右对齐、有单位、小数位合理；正负有符号；金额带币种。
8. 键盘可用，图标按钮有 label；360 / 700 / 1280 宽、明暗两套都自己截图看过。
9. AI 相关按钮只在 `usePlatform().ai` 为真时出现，页面没有 AI 也完整可用。
10. 导出用 `platform.saveFile`（CSV 用 `lib/csv.js` 的 `stringify`）。

**示例数据**：各自的 `js/demo/*.js` 导出 `xxxDemo() → {集合名:[…], $docs:{…}}`，id 一律以 `demo-` 开头，日期相对今天生成，数量适中且真实可信（不要"测试1"）。账户、标的 id 跨文件引用时用约定值：账户 `demo-acc-bank`（工资卡）、`demo-acc-wallet`（电子钱包）、`demo-acc-credit`（信用卡）、`demo-acc-cash`（现金）、`demo-acc-invest`（券商账户，portfolioId 指向 `demo-core`）；组合 `demo-core`、`demo-global`。
