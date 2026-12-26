# 给接手的 AI：从这里继续

你接手的是「金融工作台」：一个零依赖、不用构建的浏览器应用，共 33 个页面。代码已经写完，可以直接运行。

- 这份文件讲**现状、没验证的地方、接下来做什么**。
- `README.md` 讲每个页面能做什么、数据从哪来。
- `ARCHITECTURE.md` 是模块接口和页面约定。动代码前先读它的第 0、2、10 节；要改接口，先改它。

主人说中文，不一定懂代码。回答和界面文字都用简体中文；每做完一件事，用大白话说清楚改了什么、在哪里能看到、还有什么没验证。

## 先跑起来

需要 Node.js 22 以上（只运行、不跑测试的话 20 也行）。不用 `npm install`。

```powershell
cd D:\finance-workbench
npm test          # 在 Linux 上是 507 项全部通过
node server.mjs   # 打开 http://127.0.0.1:4173/ ，按 Ctrl+C 停止
```

双击 `start.cmd` 也能启动，并自动打开浏览器。设环境变量时，PowerShell 写 `$env:PORT=4174; node server.mjs`，macOS 和 Linux 写 `PORT=4174 node server.mjs`。

## 现在到哪一步

**做完并测过（都是在 Linux 上）**

- 单元测试全部通过，覆盖 Node 20、22、24、26，以及东京、上海、纽约时区。金融计算有一部分和 Python 参考库的结果对过，对照值在 `tests/fixtures/`。
- 33 个页面的所有标签页都打开过：1280、700、360 三种宽度没有报错和整页横向滚动；示例数据和完全空白两种状态下，没有出现 NaN、undefined 之类的文字。
- 从零开始用的流程走过一遍：清除示例、入金、买卖、记账、导入微信和支付宝账单、导入券商成交、自建标的、更新价格，合计对得上。

**没有验证过，不要当成已经好了**

1. **Windows**：没有在 Windows 上运行过，`start.cmd` 也没有实际双击过。
2. **公开行情接口**：开发环境连不上腾讯、东方财富、雅虎、币安、Frankfurter 和欧洲央行。`server/providers/` 是照着公开网页的格式写的，只用编造的样本测过。
3. **DeepSeek**：没有用真实密钥问过一次。
4. **财经日历的部分日期**：见下面第 5 项。

**已知缺口**

- 从公开行情源添加的标的，只在添加那一刻取一次价格和 K 线，之后**不会自动更新**。`market.setLive()` 已经写好，但还没有任何地方调用它。
- 服务器的 `/api/live/fx` 和前端的 `live.fx()` 已经写好，但「偏好设置 → 参考汇率」还没有接上，本机版只能手动改汇率。
- 预警只在页面开着的时候检查。

## 接下来做什么

按顺序做，每项做完都跑 `npm test`，再打开浏览器看一眼。

### 1. 在这台电脑上跑通

运行 `npm test` 和 `start.cmd`。Windows 上失败的测试要找原因：是代码的问题就改代码，是系统差异就按系统区分（`tests/server.test.mjs` 里已经有两处例子）。不要删测试或放宽断言来凑通过。

**完成标准**：测试全过；双击 `start.cmd` 能打开总览页；录一笔账，关掉再打开，数据还在（存在 `.data/store.json`）。

### 2. 体检公开行情源

```powershell
node tests/tools/live-check.mjs
```

它对每个数据源各取一次报价、日线、搜索和汇率，标出「可用、可疑、失败」，还会比较同一只股票在不同数据源的价格。

- 「可疑」或「对不上」：多半是字段读错了位，改 `server/providers/` 里对应的文件。
- 「解析出错」：接口的格式变了，先把真实返回打印出来看，再改。
- 「连不上」：雅虎在中国大陆通常连不上。Node 不会自动使用系统代理，要先设 `$env:HTTPS_PROXY`，再运行 `node --use-env-proxy tests/tools/live-check.mjs`；启动服务器时也要加这个参数。

改完后，把真实返回的样子更新到 `tests/fixtures/live-samples.mjs`，让测试跟着真实格式走。

**完成标准**：A 股、港股、美股、外汇、加密资产每一类至少有一个数据源可用，而且价格和交易软件里看到的一致。

### 3. 让公开行情自动更新

第 2 项通过后再做。

- 页面可见时，每 15 到 30 秒用 `live.quote()` 批量取一次价，交给 `market.setLive(symbol, q)`。服务器自己有 10 秒缓存，一次最多查 50 个代码。页面隐藏时停下来。
- 收盘后把价格写回标的的 `price` 和 `priceDate`，这样服务器没开时也能看到最后的价格。不要每次刷新都写，否则会不停触发保存。
- 每天第一次打开时更新日线。**注意**：数据源给的是复权价，一分红或拆股，过去的价格会整段改变，不能只把新的几根接在后面，要整段重新取。
- 主人从券商 CSV 导入的代码是 `600519`，公开行情的写法是 `600519.SS`。`server/symbols.mjs` 的 `parseSymbol()` 能认出两种写法。更新时要保留主人原来的代码，不要变成两个标的。
- 取不到时保留旧价格并显示日期，不要连续弹提示。
- 界面上写清价格来源和时间。做好以后，把「数据中心」里“价格不会自动更新”那句话和 README 里的说明一起改掉。
- 顺手把「偏好设置 → 参考汇率」接上 `live.fx('USD')`，再用 `fx.setRates(rates, {source, date})` 保存。

**完成标准**：加一只真实股票，盘中价格会动；关掉再打开还在；断网时显示旧价格和日期；为新逻辑补上测试（用假的 fetch，写法参考 `tests/server.test.mjs`）。

### 4. 用真实密钥测 DeepSeek

在「偏好设置 → AI 服务」填密钥，或者启动前设 `$env:DEEPSEEK_API_KEY`。要看：回答是不是逐字出现，停止按钮有没有用，密钥填错时提示是否清楚，默认模型名 `deepseek-v4-flash` 还能不能用（用 `DEEPSEEK_MODEL` 改）。代码在 `server/ai.mjs`、`js/core/live.js` 和 `js/core/platform.js`。

密钥让主人自己填，不要写进任何文件，也不要让主人发在聊天里。

### 5. 核对财经日历

日期写在 `js/lib/events.js` 的 `OFFICIAL` 里。开发时打不开官网，请逐条对照，对完后更新 `CHECKED`：

| 内容 | 官方页面 | 说明 |
|---|---|---|
| 美联储会议 | <https://www.federalreserve.gov/newsevents/pressreleases/monetary20261112a.htm> | 2026 年 11 月修订过 2027 年的日程 |
| 欧洲央行会议 | <https://www.ecb.europa.eu/press/calendars/mgcgc/html/index.en.html> | |
| 日本央行会议 | <https://www.boj.or.jp/mopo/mpmsche_minu/m_ref/mref260731a.pdf> | |
| 美国 CPI、非农 | <https://www.bls.gov/schedule/2027/home.htm> | **最需要核对**：CPI 和部分非农日期来自转引网站 |
| 中国节假日 | <https://www.gov.cn/zhengce/content/202611/content_7085101.htm> | 国办发明电〔2026〕10 号 |

中国的统计数据日期是按惯例推算的，界面上标着「预计」。2028 年以后没有官方日程，全部是推算。

### 6. 之后可以做的

这些没有答应过主人，先问再做：本机版在后台检查预警并弹出 Windows 通知；开机自动启动；更多券商和银行的导入格式；自动备份 `.data/`。

每年要更新一次的内容：`js/lib/events.js` 的央行日程和节假日，`js/lib/tax.js` 的个税规则，`js/core/currencies.js` 的内置汇率。

## 改代码的规矩

1. **不引入依赖，不加构建步骤。** Preact 从 `js/vendor/preact.js` 取。
2. **诚实。** 模拟行情、示例数据、推算的日期和估算口径都要在界面上写明。不编真实公司的数据，不写「保证」「推荐买入」。
3. **同一份代码还要能在 claude.ai 的 Artifact 里运行。** 所以：
   - 保存文件用 `platform.saveFile`，复制用 `platform.copy`，提问用 `platform.ai`。
   - 不用 `alert`、`confirm`、`prompt`、`window.open`、`<a download>`，也不访问外网。
   - 只有本机版才有的功能，要先判断 `usePlatform().kind === 'local'`。
4. **外来的文字永远当文字显示**，不用 `innerHTML`。
5. **不放宽本机服务器的限制**：只监听 `127.0.0.1`，检查 Host 和 Origin，不对外提供点开头的文件，只访问 `server/upstream.mjs` 白名单里的域名。
6. **界面风格保持不变**：细线分栏，不用卡片和渐变；红绿只表示涨跌；颜色只用 `css/tokens.css` 里的变量。细则在 `ARCHITECTURE.md` 第 2 节。
7. **比率一律是小数**（5% 写 `0.05`），缺失值用 `NaN`，日期用本地的 `YYYY-MM-DD`。

## 容易踩的坑

- 改了 `js/main.js` 或总览页的 `import`，要运行 `node tests/tools/preload.mjs`，否则 `preload` 测试会失败。
- 新增页面要在 `js/registry.js` 登记。
- 自己写订阅类的 hook 时，要处理「画完」到「开始监听」之间的变化，否则启动时的更新会丢。照着 `js/core/router.js` 的 `useRouter` 写。
- 示例数据不存盘，编号以 `demo-` 开头；主人改过的示例就变成主人自己的。新集合如果引用了别的集合，要加进 `js/core/store.js` 的 `PARENTS`，否则清除示例后会断开。
- 模拟市场每天都交易，一年是 365 根日线。年化一律用 `barsPerYear(bars)`，不要写死 252。
- `store` 里标的的 `source` 是价格来源（manual、csv、ai、live）；`market.get()` 返回的 `source` 是 `custom`，原来的放在 `priceSource`。

## 怎么测

```powershell
npm test                              # 全部单元测试
node --test tests/ledger.test.mjs     # 只跑一个文件
```

看页面和截图要用 Playwright。它只在开发时用，不会写进 `package.json`：

```powershell
npm install --no-save playwright
npx playwright install chromium
node tests/tools/shot.mjs ledger --w 360 --dark --empty   # 截图，并报告控制台错误和横向溢出
```

改了界面，至少看 360 和 1280 两种宽度，明暗两套，以及清除示例后的空状态（`--empty`）。`tests/tools/browser.mjs` 可以写更长的操作脚本，`tests/tools/claude-mock.mjs` 能模拟 claude.ai 的环境。

## 保存和提交

- **`.data/` 是主人的真实账本**，不要提交，不要发到任何地方，不要拿来当测试数据。改动存储格式之前先备份它。
- 压缩包里没有 Git 记录。代码在 GitHub 仓库 `word-root-reader` 的 `claude/tender-fermat-c6zww7` 分支，`finance-workbench/` 目录。要提交，先克隆再改：

  ```powershell
  git clone -b claude/tender-fermat-c6zww7 https://github.com/xianyu020926-gif/word-root-reader.git D:\word-root-reader
  cd D:\word-root-reader\finance-workbench
  ```

  如果主人已经在用压缩包那一份，把它的 `.data/` 文件夹也复制过来，否则看不到之前录的内容。

- 仓库里的其他文件属于另一个项目（单词词根阅读器），不要动。
- 提交、推送、合并之前先问主人。
- 主人在 claude.ai 上有一份内容相同的 Artifact。你改不了它：改动推送后，请主人让 Claude 去更新。
