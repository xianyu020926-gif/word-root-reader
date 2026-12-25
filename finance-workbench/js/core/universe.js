// 模拟市场的标的宇宙。公司全部虚构，如与真实公司同名纯属巧合。
// px 是锚定日（2026-12-25）的模拟价格，其余时间由种子推出。
// 股票字段：[代码, 名称, 英文名, 行业, 锚定价, 市值(亿,本币), 目标市盈率, 贝塔, 年化漂移, 一句话业务]

export const ANCHOR = Date.UTC(2026, 11, 25);

export const SECTORS = [
  '半导体', '软件与云', '互联网', '新能源', '汽车', '医药', '食品饮料', '零售消费', '银行', '非银金融',
  '高端制造', '有色矿业', '化工', '地产建材', '传媒游戏', '交通物流', '公用事业', '通信', '农业',
];

const CN = [
  ['XLBD', '星澜半导体', 'Xinglan Semiconductor', '半导体', 168.4, 2380, 52, 1.35, 0.24, '车规与工业模拟芯片设计'],
  ['GSWD', '光栅微电', 'Guangshan Micro', '半导体', 92.15, 860, 61, 1.45, 0.18, '刻蚀与薄膜沉积设备'],
  ['QCCC', '栖川存储', 'Qichuan Memory', '半导体', 47.62, 640, 38, 1.5, 0.05, '存储模组与主控芯片'],
  ['YQRJ', '云砌软件', 'Yunqi Software', '软件与云', 61.3, 720, 48, 1.2, 0.14, '中大型企业 ERP 与财务云'],
  ['HHSJ', '衡汇数据', 'Henghui Data', '软件与云', 34.88, 290, 55, 1.25, 0.06, '数据库与数据中台'],
  ['MYAQ', '默原安全', 'Moyuan Security', '软件与云', 26.45, 180, 44, 1.1, -0.04, '网络与终端安全'],
  ['TYZN', '听野智能', 'Tingye Intelligence', '软件与云', 118.9, 980, 78, 1.55, 0.3, '语音与多模态模型服务'],
  ['BHXN', '北桁新能', 'Beiheng New Energy', '新能源', 38.72, 1120, 19, 1.2, 0.03, '风电整机与海上风电运维'],
  ['RJGF', '日笺光伏', 'Rijian Solar', '新能源', 14.36, 620, 16, 1.3, -0.12, '单晶硅片与组件'],
  ['LCDC', '岚储电池', 'Lanchu Battery', '新能源', 214.5, 5200, 24, 1.25, 0.2, '动力与储能电池'],
  ['CYQC', '驰岳汽车', 'Chiyue Auto', '汽车', 72.18, 2150, 21, 1.15, 0.13, '插混与纯电乘用车'],
  ['LMZJ', '砺木智驾', 'Limu Drive', '汽车', 45.9, 330, 58, 1.4, 0.17, '智能座舱与辅助驾驶域控'],
  ['QMYY', '启木医药', 'Qimu Pharma', '医药', 52.64, 1480, 29, 0.8, 0.07, '肿瘤与自免创新药'],
  ['BZSW', '泊舟生物', 'Bozhou Biotech', '医药', 88.2, 540, 46, 0.95, 0.1, '重组蛋白与 CDMO'],
  ['AJQX', '安笺器械', 'Anjian Medical', '医药', 131.75, 1010, 33, 0.75, 0.09, '影像与体外诊断设备'],
  ['DLJY', '东篱酒业', 'Dongli Spirits', '食品饮料', 386.0, 4850, 22, 0.75, 0.06, '高端与次高端白酒'],
  ['HSRY', '禾穗乳业', 'Hesui Dairy', '食品饮料', 27.84, 1690, 17, 0.6, 0.03, '常温与低温乳制品'],
  ['WWTW', '味屋调味', 'Weiwu Seasoning', '食品饮料', 33.51, 780, 27, 0.65, 0.02, '酱油蚝油与复合调味'],
  ['JTLS', '九棠零售', 'Jiutang Retail', '零售消费', 18.27, 260, 20, 0.85, -0.03, '社区生鲜与会员店'],
  ['TLLX', '驼铃旅行', 'Tuoling Travel', '零售消费', 56.4, 410, 28, 1.05, 0.12, '在线旅行与目的地服务'],
  ['HQYH', '海峤银行', 'Haiqiao Bank', '银行', 41.26, 10400, 6.8, 0.65, 0.08, '全国性股份制银行'],
  ['JPYH', '江畔银行', 'Jiangpan Bank', '银行', 9.42, 1380, 5.6, 0.6, 0.06, '长三角城商行'],
  ['ZYBX', '仲岳保险', 'Zhongyue Insurance', '非银金融', 55.8, 5900, 9.5, 1.0, 0.07, '寿险、产险与资管'],
  ['QHZQ', '青衡证券', 'Qingheng Securities', '非银金融', 21.35, 1650, 16, 1.4, 0.05, '经纪、投行与做市'],
  ['JLJX', '钧力机械', 'Junli Machinery', '高端制造', 24.9, 1240, 15, 1.05, 0.06, '工程机械与液压件'],
  ['LYHK', '翎远航装', 'Lingyuan Aero', '高端制造', 48.3, 890, 40, 1.0, 0.08, '航空结构件与发动机零部件'],
  ['ZMJQ', '柘木机器人', 'Zhemu Robotics', '高端制造', 79.55, 460, 66, 1.5, 0.27, '协作机器人与减速器'],
  ['ZSKY', '赭山矿业', 'Zheshan Mining', '有色矿业', 19.68, 2050, 13, 1.15, 0.16, '铜金矿采选'],
  ['LCXT', '砾川稀土', 'Lichuan Rare Earth', '有色矿业', 37.1, 420, 35, 1.3, 0.11, '稀土分离与磁材'],
  ['YQHG', '沅清化工', 'Yuanqing Chemical', '化工', 74.33, 2310, 14, 1.1, 0.04, 'MDI 与新材料'],
  ['YJDC', '屿居地产', 'Yuju Property', '地产建材', 6.18, 510, 11, 1.2, -0.18, '住宅开发与物业'],
  ['YSJC', '砚石建材', 'Yanshi Materials', '地产建材', 28.05, 690, 12, 1.05, -0.05, '水泥与防水材料'],
  ['XYYX', '玄鱼游戏', 'Xuanyu Games', '传媒游戏', 31.4, 580, 18, 1.15, 0.1, '移动游戏研发与发行'],
  ['PMWH', '片幕文化', 'Pianmu Culture', '传媒游戏', 11.86, 190, 32, 1.1, -0.06, '影视与短剧内容'],
  ['YCWL', '远槎物流', 'Yuancha Logistics', '交通物流', 43.77, 2140, 20, 0.85, 0.05, '时效快递与供应链'],
  ['CLHY', '沧澜航运', 'Canglan Shipping', '交通物流', 15.2, 1870, 8.5, 1.1, 0.09, '集装箱与油轮运输'],
  ['SXDL', '山汐电力', 'Shanxi Tide Power', '公用事业', 26.92, 6200, 19, 0.45, 0.09, '水电与抽水蓄能'],
  ['QLSW', '清砾水务', 'Qingli Water', '公用事业', 7.35, 230, 12, 0.5, 0.02, '供排水与污水处理'],
  ['MLNY', '麦垄农业', 'Mailong Agri', '农业', 16.44, 340, 23, 0.7, 0.01, '种子与生猪养殖'],
];

const HK = [
  ['GYHL', '港屿互联', 'Gangyu Interactive', '互联网', 428.6, 39800, 23, 1.1, 0.13, '社交、游戏与支付'],
  ['YDPT', '云渡平台', 'Yundu Platform', '互联网', 96.35, 18200, 15, 1.2, 0.02, '电商与云计算'],
  ['NXZB', '南汐珠宝', 'Nanxi Jewellery', '零售消费', 12.48, 1240, 17, 0.95, 0.04, '黄金珠宝零售'],
  ['BGTX', '璧光通信', 'Biguang Telecom', '通信', 78.9, 16800, 11, 0.5, 0.07, '移动通信与数据中心'],
];

const US = [
  ['NPEAK', '北峰云', 'Northpeak Cloud', '软件与云', 412.2, 30600, 34, 1.1, 0.18, 'Enterprise cloud and productivity'],
  ['HELIC', '螺旋算力', 'Helic Compute', '半导体', 186.7, 41800, 46, 1.7, 0.42, 'GPU 与加速计算平台'],
  ['ORBTL', '轨道通信', 'Orbital Link', '通信', 57.45, 620, 41, 1.35, 0.15, '低轨卫星宽带'],
  ['MAPLR', '枫径零售', 'Maple Run Retail', '零售消费', 98.8, 7900, 29, 0.7, 0.11, '仓储会员超市'],
  ['ACORB', '橡屿银行', 'Acorn Bay Bank', '银行', 224.6, 6300, 12, 1.05, 0.12, '零售与投资银行'],
  ['QUILS', '羽笔软件', 'Quill Systems', '软件与云', 271.3, 2600, 39, 1.25, 0.09, '设计与文档协作软件'],
  ['COBLB', '钴蓝生物', 'Cobalt Bio', '医药', 640.5, 5800, 37, 0.6, 0.22, '代谢类创新药'],
  ['DRIFM', '漂流出行', 'Driftway Mobility', '汽车', 248.9, 7800, 72, 1.8, 0.2, '电动车与自动驾驶'],
];

const JP = [
  ['SAKUK', '朔精机', 'Saku Precision', '高端制造', 6240, 28500, 24, 1.05, 0.1, '工业机器人与数控系统'],
  ['TSUKE', '月岛娱乐', 'Tsukishima Entertainment', '传媒游戏', 8950, 116000, 27, 0.8, 0.14, '游戏机与 IP 运营'],
  ['NAGIS', '凪商事', 'Nagi Trading', '交通物流', 3180, 74000, 10, 0.9, 0.16, '综合商社'],
  ['HOSHD', '星户电机', 'Hoshido Electric', '半导体', 21350, 98000, 33, 1.4, 0.19, '半导体测试与涂胶显影设备'],
];

const stock = (market, currency, dp, lot) => ([symbol, name, en, sector, px, cap, pe, beta, mu, desc]) => ({
  symbol, name, en, type: 'stock', market, currency, sector, dp, lot, desc, source: 'sim',
  sim: { px, cap, pe, beta, mu },
});

const plain = (type, currency, dp, extra = {}) => ([symbol, name, en, px, sim, desc]) => ({
  symbol, name, en, type, currency, dp, lot: 1, sector: '', desc, source: 'sim', ...extra, sim: { px, ...sim },
});

export const UNIVERSE = [
  ...[
    ['IDX300', '沪深 300 模拟', 'China 300 (sim)', 4680.25, { factor: 'CN', vol: 0.02 }, '模拟 A 股大盘，跟随市场因子', 'CNY'],
    ['TECH50', '科技 50 模拟', 'China Tech 50 (sim)', 1385.6, { factor: 'CN', beta: 1.35, tilt: ['半导体', '软件与云'], vol: 0.05 }, '模拟科技成长指数', 'CNY'],
    ['SMID500', '中小 500 模拟', 'China Mid-Small 500 (sim)', 7120.4, { factor: 'CN', beta: 1.12, vol: 0.05 }, '模拟中小盘指数', 'CNY'],
    ['HKIDX', '港股综指 模拟', 'Hong Kong Index (sim)', 25840.1, { factor: 'HK', vol: 0.02 }, '模拟港股大盘', 'HKD'],
    ['USX500', '美股 500 模拟', 'US 500 (sim)', 6850.7, { factor: 'US', vol: 0.02 }, '模拟美股大盘', 'USD'],
    ['JPX225', '日股 225 模拟', 'Japan 225 (sim)', 50120.8, { factor: 'JP', vol: 0.02 }, '模拟日股大盘', 'JPY'],
  ].map(row => plain('index', row[6], 2)(row)),

  ...CN.map(stock('CN', 'CNY', 2, 100)),
  ...HK.map(stock('HK', 'HKD', 2, 100)),
  ...US.map(stock('US', 'USD', 2, 1)),
  ...JP.map(stock('JP', 'JPY', 0, 100)),

  ...[
    ['ETF300', '沪深 300ETF 模拟', 'China 300 ETF (sim)', 4.685, { track: 'IDX300' }, '跟踪沪深 300 模拟', 'CNY'],
    ['ETFTEC', '科技 50ETF 模拟', 'China Tech 50 ETF (sim)', 1.387, { track: 'TECH50' }, '跟踪科技 50 模拟', 'CNY'],
    ['ETFDIV', '红利低波 ETF 模拟', 'Low-vol Dividend ETF (sim)', 1.254, { factor: 'CN', beta: 0.6, tilt: ['银行', '公用事业'], vol: 0.05, mu: 0.08 }, '高股息、低波动组合', 'CNY'],
    ['ETFUS', '美股 500ETF 模拟', 'US 500 ETF (sim)', 685.2, { track: 'USX500' }, '跟踪美股 500 模拟', 'USD'],
    ['ETFGLD', '黄金 ETF 模拟', 'Gold ETF (sim)', 9.42, { track: 'XAU' }, '跟踪黄金模拟价', 'CNY'],
    ['ETFBND', '国债 ETF 模拟', 'Treasury Bond ETF (sim)', 112.36, { vol: 0.032, mu: 0.03, rateBeta: -0.35 }, '中长期国债组合', 'CNY'],
  ].map(row => ({ ...plain('etf', row[6], 3)(row), lot: row[6] === 'CNY' ? 100 : 1 })),

  ...[
    ['USDCNY', '美元/人民币', 'USD/CNY', 7.0, { vol: 0.045, kappa: 0.004 }, '', 'CNY', 4],
    ['EURUSD', '欧元/美元', 'EUR/USD', 1.165, { vol: 0.075, kappa: 0.004 }, '', 'USD', 4],
    ['USDJPY', '美元/日元', 'USD/JPY', 155.0, { vol: 0.1, kappa: 0.003 }, '', 'JPY', 2],
    ['GBPUSD', '英镑/美元', 'GBP/USD', 1.335, { vol: 0.08, kappa: 0.004 }, '', 'USD', 4],
    ['AUDUSD', '澳元/美元', 'AUD/USD', 0.665, { vol: 0.1, kappa: 0.004 }, '', 'USD', 4],
    ['USDHKD', '美元/港元', 'USD/HKD', 7.8, { vol: 0.006, kappa: 0.03 }, '', 'HKD', 4],
    ['EURCNY', '欧元/人民币', 'EUR/CNY', 8.155, { vol: 0.075, kappa: 0.004 }, '', 'CNY', 4],
    ['CNYJPY', '人民币/日元', 'CNY/JPY', 22.14, { vol: 0.095, kappa: 0.003 }, '', 'JPY', 3],
  ].map(row => ({ ...plain('fx', row[6], row[7])(row), lot: 1000, desc: '模拟汇率，只用于行情演示；折算用「偏好设置」里的参考汇率' })),

  ...[
    ['XAU', '黄金', 'Gold', 4250.0, { vol: 0.16, kappa: 0.001, mu: 0.12 }, '美元/盎司', 'USD', 2],
    ['XAG', '白银', 'Silver', 56.4, { vol: 0.3, kappa: 0.002, mu: 0.1, follow: 'XAU' }, '美元/盎司', 'USD', 3],
    ['WTIC', '原油', 'Crude Oil', 62.35, { vol: 0.34, kappa: 0.004 }, '美元/桶', 'USD', 2],
    ['COPPR', '铜', 'Copper', 10850, { vol: 0.2, kappa: 0.003, mu: 0.04 }, '美元/吨', 'USD', 0],
    ['NATGS', '天然气', 'Natural Gas', 3.86, { vol: 0.55, kappa: 0.008 }, '美元/百万英热', 'USD', 3],
    ['SOYBN', '大豆', 'Soybean', 1085.5, { vol: 0.2, kappa: 0.004 }, '美分/蒲式耳', 'USD', 2],
  ].map(row => plain('commodity', row[6], row[7])(row)),

  ...[
    ['BTC', '比特币', 'Bitcoin', 92500, { vol: 0.52, mu: 0.28, factor: 'US', beta: 0.9 }, '模拟加密资产价格', 'USD', 0],
    ['ETH', '以太坊', 'Ethereum', 3180, { vol: 0.38, mu: 0.1, follow: 'BTC' }, '模拟加密资产价格', 'USD', 1],
    ['SOL', '索拉纳', 'Solana', 138.5, { vol: 0.6, mu: 0.1, follow: 'BTC' }, '模拟加密资产价格', 'USD', 2],
  ].map(row => ({ ...plain('crypto', row[6], row[7])(row), lot: 0.001 })),

  ...[
    ['CN2Y', '中国 2 年国债收益率', 'China 2Y', 1.42, { vol: 0.12, kappa: 0.005 }],
    ['CN10Y', '中国 10 年国债收益率', 'China 10Y', 1.84, { vol: 0.1, kappa: 0.004 }],
    ['CN30Y', '中国 30 年国债收益率', 'China 30Y', 2.22, { vol: 0.1, kappa: 0.004 }],
    ['US2Y', '美国 2 年国债收益率', 'US 2Y', 3.48, { vol: 0.2, kappa: 0.004 }],
    ['US10Y', '美国 10 年国债收益率', 'US 10Y', 4.12, { vol: 0.17, kappa: 0.004 }],
    ['JP10Y', '日本 10 年国债收益率', 'Japan 10Y', 1.98, { vol: 0.2, kappa: 0.003 }],
  ].map(([symbol, name, en, px, sim]) => ({
    symbol, name, en, type: 'rate', currency: '', dp: 3, lot: 1, sector: '', unit: '%', source: 'sim', desc: '模拟收益率，单位 %', sim: { px, ...sim },
  })),
];
