// 页面注册表：导航、命令面板、路由都从这里来。keys 是额外的搜索词（拼音首字母、英文、别名）。
export const GROUPS = [
  { id: 'desk', name: '工作台' },
  { id: 'market', name: '市场' },
  { id: 'invest', name: '投资' },
  { id: 'quant', name: '研究模型' },
  { id: 'finance', name: '个人财务' },
  { id: 'tools', name: '工具' },
];

export const PAGES = [
  { id: 'home', group: 'desk', name: '总览', icon: 'home', keys: 'shouye zonglan dashboard home 首页', load: () => import('./pages/home.js') },
  { id: 'assistant', group: 'desk', name: 'AI 分析师', icon: 'spark', keys: 'ai fenxishi chat claude 问答 简报', load: () => import('./pages/assistant.js') },
  { id: 'calendar', group: 'desk', name: '财经日历', icon: 'calendar', keys: 'rili calendar 事件 财报 交割', load: () => import('./pages/calendar.js') },
  { id: 'alerts', group: 'desk', name: '预警中心', icon: 'bell', keys: 'yujing alert 提醒 价格', load: () => import('./pages/alerts.js') },
  { id: 'notes', group: 'desk', name: '研究笔记', icon: 'note', keys: 'biji notes markdown 备忘', load: () => import('./pages/notes.js') },

  { id: 'markets', group: 'market', name: '行情中心', icon: 'chart', keys: 'hangqing market 指数 板块 热力图 涨跌榜', load: () => import('./pages/markets.js') },
  { id: 'watchlist', group: 'market', name: '自选', icon: 'star', keys: 'zixuan watchlist 关注', load: () => import('./pages/watchlist.js') },
  { id: 'chart', group: 'market', name: 'K 线图表', icon: 'candles', keys: 'kxian chart 技术分析 指标 画线 macd kdj', load: () => import('./pages/chart.js') },
  { id: 'screener', group: 'market', name: '选股器', icon: 'filter', keys: 'xuangu screener 条件 筛选', load: () => import('./pages/screener.js') },
  { id: 'compare', group: 'market', name: '对比与相关性', icon: 'compare', keys: 'duibi compare correlation 配对 协整 季节性', load: () => import('./pages/compare.js') },
  { id: 'company', group: 'market', name: '公司研究', icon: 'building', keys: 'gongsi company 财报 f10 杜邦 财务', load: () => import('./pages/company.js') },

  { id: 'portfolio', group: 'invest', name: '投资组合', icon: 'briefcase', keys: 'zuhe portfolio 持仓 收益 交易记录', load: () => import('./pages/portfolio.js') },
  { id: 'paper', group: 'invest', name: '模拟交易', icon: 'swap', keys: 'moni paper trading 下单 委托', load: () => import('./pages/paper.js') },
  { id: 'training', group: 'invest', name: 'K 线训练', icon: 'target', keys: 'xunlian replay 复盘 盘感 回放', load: () => import('./pages/training.js') },
  { id: 'journal', group: 'invest', name: '交易日志', icon: 'book', keys: 'rizhi journal 复盘 r倍数', load: () => import('./pages/journal.js') },
  { id: 'risk', group: 'invest', name: '风险分析', icon: 'shield', keys: 'fengxian risk var 压力测试 回撤', load: () => import('./pages/risk.js') },
  { id: 'optimizer', group: 'invest', name: '组合优化', icon: 'scatter', keys: 'youhua optimizer 有效前沿 夏普 再平衡 风险平价', load: () => import('./pages/optimizer.js') },

  { id: 'backtest', group: 'quant', name: '策略回测', icon: 'flask', keys: 'huice backtest 策略 量化 参数', load: () => import('./pages/backtest.js') },
  { id: 'montecarlo', group: 'quant', name: '蒙特卡洛', icon: 'dice', keys: 'mengtekaluo monte carlo 模拟 概率', load: () => import('./pages/montecarlo.js') },
  { id: 'valuation', group: 'quant', name: '估值模型', icon: 'scale', keys: 'guzhi dcf wacc ddm 现金流 折现', load: () => import('./pages/valuation.js') },
  { id: 'options', group: 'quant', name: '期权实验室', icon: 'payoff', keys: 'qiquan option greeks 希腊 bs 波动率', load: () => import('./pages/options.js') },
  { id: 'bonds', group: 'quant', name: '债券与利率', icon: 'bond', keys: 'zhaiquan bond ytm 久期 凸性 收益率曲线', load: () => import('./pages/bonds.js') },
  { id: 'forex', group: 'quant', name: '外汇与保证金', icon: 'globe', keys: 'waihui fx 汇率 换算 杠杆 强平 期货', load: () => import('./pages/forex.js') },

  { id: 'ledger', group: 'finance', name: '记账', icon: 'wallet', keys: 'jizhang ledger 收支 流水 账单', load: () => import('./pages/ledger.js') },
  { id: 'budget', group: 'finance', name: '预算', icon: 'meter', keys: 'yusuan budget 超支', load: () => import('./pages/budget.js') },
  { id: 'networth', group: 'finance', name: '净资产', icon: 'layers', keys: 'jingzichan net worth 资产 负债', load: () => import('./pages/networth.js') },
  { id: 'goals', group: 'finance', name: '目标与退休', icon: 'flag', keys: 'mubiao goal fire 退休 储蓄', load: () => import('./pages/goals.js') },
  { id: 'loans', group: 'finance', name: '贷款', icon: 'house', keys: 'daikuan loan 房贷 等额本息 提前还款 分期', load: () => import('./pages/loans.js') },
  { id: 'tax', group: 'finance', name: '个税', icon: 'receipt', keys: 'geshui tax 年终奖 工资 专项扣除', load: () => import('./pages/tax.js') },

  { id: 'calculators', group: 'tools', name: '计算器', icon: 'calculator', keys: 'jisuanqi calculator 复利 定投 irr npv 凯利 通胀', load: () => import('./pages/calculators.js') },
  { id: 'glossary', group: 'tools', name: '金融词典', icon: 'dictionary', keys: 'cidian glossary 术语 英语 日语 词汇', load: () => import('./pages/glossary.js') },
  { id: 'data', group: 'tools', name: '数据中心', icon: 'database', keys: 'shuju data csv 导入 导出 备份', load: () => import('./pages/data.js') },
  { id: 'prefs', group: 'tools', name: '偏好设置', icon: 'sliders', keys: 'shezhi settings 设置 主题 红涨绿跌 汇率', load: () => import('./pages/prefs.js') },
];
