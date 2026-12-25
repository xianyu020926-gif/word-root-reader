// 个人账本：账户余额、月度收支、净资产、预算、周期账单、分类猜测，以及微信 / 支付宝账单导入。纯函数。
//
// 口径
// · 余额带符号。信用卡和贷款是负债，欠款为负；它们的期初余额不论填正填负都按欠款处理。
// · 期初余额相当于 openingDate 当天的一笔入账，更早的流水照常累计。
// · convert(x, 币种, 日期) → 本位币金额，本文件所有函数一致；省略时视为全部同一币种。
// · 分类写成「餐饮」或「餐饮/外卖」，汇总和预算都按一级分类合并。
import { cleanCell, dateText, locateTable, parseNumber, readDates, timeText } from './csv.js';

const isNum = Number.isFinite;
const DAY = 86400000;

function toNum(v) {
  if (v === null || v === undefined || v === '') return NaN;
  const n = Number(v);
  return isNum(n) ? n : NaN;
}
const orZero = v => { const n = toNum(v); return isNum(n) ? n : 0; };
const list = x => (Array.isArray(x) ? x : []);
const same = x => x;
const cents = x => Math.round(x * 100) / 100;
const tidy = x => (Math.abs(x) < 1e-8 ? 0 : x);

const pad = n => String(n).padStart(2, '0');
const isDate = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
const dayMs = d => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
const dayStr = ms => new Date(ms).toISOString().slice(0, 10);
const monthDays = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const shiftMonth = (ym, n) => dayStr(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7) - 1 + n, 1)).slice(0, 7);
const monthEnd = ym => `${ym}-${pad(monthDays(+ym.slice(0, 4), +ym.slice(5, 7)))}`;
const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

/* ───────────── 分类 ───────────── */

export const CATEGORIES = {
  expense: [
    { name: '餐饮', icon: 'food', subs: ['三餐', '外卖', '食材', '便利店', '咖啡饮品', '零食水果', '聚餐'] },
    { name: '交通', icon: 'car', subs: ['公共交通', '打车', '加油充电', '停车过路', '火车', '车辆保养'] },
    { name: '购物', icon: 'bag', subs: ['日用百货', '网购', '数码家电', '家居', '美妆个护'] },
    { name: '服饰', icon: 'shirt', subs: ['衣服', '鞋包', '配饰', '洗衣'] },
    { name: '居住', icon: 'home', subs: ['房租', '房贷', '水电燃气', '物业', '家政'] },
    { name: '医疗', icon: 'heart', subs: ['门诊', '药品', '体检', '牙科', '保健'] },
    { name: '教育', icon: 'book', subs: ['学费', '书籍', '课程', '考试', '文具'] },
    { name: '娱乐', icon: 'game', subs: ['会员订阅', '影视音乐', '游戏', '演出展览', '运动健身'] },
    { name: '通讯', icon: 'phone', subs: ['话费', '宽带', '软件服务'] },
    { name: '人情', icon: 'gift', subs: ['红包礼金', '礼物', '转账', '孝敬长辈', '捐赠'] },
    { name: '旅行', icon: 'plane', subs: ['机票', '酒店', '门票', '签证', '当地消费'] },
    { name: '育儿', icon: 'baby', subs: ['奶粉尿布', '玩具', '托育', '童装'] },
    { name: '宠物', icon: 'pet', subs: ['粮食用品', '宠物医疗'] },
    { name: '维修', icon: 'tool', subs: ['维修', '装修建材'] },
    { name: '金融', icon: 'card', subs: ['保险', '贷款利息', '手续费', '税费', '社保公积金'] },
    { name: '其他', icon: 'coins', subs: [] },
  ],
  income: [
    { name: '工资', icon: 'briefcase', subs: ['月薪', '奖金', '补贴'] },
    { name: '兼职', icon: 'tool', subs: ['打工', '稿费', '接单'] },
    { name: '投资收益', icon: 'chart', subs: ['利息', '分红', '租金'] },
    { name: '红包礼金', icon: 'gift', subs: [] },
    { name: '退款报销', icon: 'card', subs: ['退款', '报销'] },
    { name: '生活费', icon: 'home', subs: ['家里给的', '奖学金'] },
    { name: '其他收入', icon: 'coins', subs: [] },
  ],
};

/** 分类文字 → {type, name, sub, icon}。接受「餐饮」「餐饮/外卖」，也接受只写二级的「外卖」；不认识的名称原样保留。 */
export function categoryInfo(category, type) {
  const text = String(category ?? '').trim();
  const [head, ...rest] = text.split(/\s*[/／>·]\s*/);
  const types = type === 'income' ? ['income', 'expense'] : ['expense', 'income'];
  for (const t of types) {
    const c = CATEGORIES[t].find(x => x.name === head);
    if (c) return { type: t, name: c.name, sub: rest.join('/'), icon: c.icon };
  }
  for (const t of types) {
    const c = CATEGORIES[t].find(x => x.subs.includes(text));
    if (c) return { type: t, name: c.name, sub: text, icon: c.icon };
  }
  return { type: types[0], name: head || '未分类', sub: rest.join('/'), icon: 'coins' };
}

// 自上而下取第一条命中，所以限定更窄的词写在前面（Uber Eats 先于 Uber，动物病院先于病院）。
// 拉丁字母的短词一律加 \b，免得 banana 命中 ANA。
const RULES = [
  ['income', '退款报销', '退款', /退款|退回|\brefund|返金/i],
  ['income', '退款报销', '报销', /报销|\breimburse/i],

  ['expense', '宠物', '宠物医疗', /宠物医院|动物医院|兽医|動物病院|\bvet\b|veterinary/i],
  ['expense', '宠物', '粮食用品', /宠物|猫粮|狗粮|猫砂|ペット|\bpet(co|smart|s)?\b/i],
  ['expense', '育儿', '奶粉尿布', /母婴|奶粉|尿不湿|尿布|纸尿裤|孩子王|babycare|西松屋|赤ちゃん本舗|おむつ|diaper|\bbaby\b/i],
  ['expense', '育儿', '玩具', /玩具|乐高|トイザらス|\btoys?\b|\blego\b/i],
  ['expense', '育儿', '托育', /幼儿园|托育|早教|保育園|幼稚園|kindergarten|day\s?care|babysit/i],
  ['expense', '育儿', '童装', /童装|子供服/],

  ['expense', '金融', '社保公积金', /社保|公积金|医保缴|国民健康保険|国民年金|social security/i],
  ['expense', '金融', '保险', /保险|保険|\binsurance\b|平安人寿|平安产险/i],
  ['expense', '金融', '税费', /个人所得税|税务局|缴税|住民税|所得税|自動車税|固定資産税|\btax(es)?\b/i],
  ['expense', '金融', '贷款利息', /花呗利息|借呗|贷款利息|分期手续费|逾期费|リボ払|finance charge|loan interest/i],
  ['expense', '金融', '手续费', /手续费|年费|工本费|手数料|年会費|annual fee|service charge|\bATM\b/i],

  ['expense', '餐饮', '外卖', /外卖|饿了么|美团订单|uber\s?eats|出前館|\bwolt\b|door\s?dash|grub\s?hub|menu\.inc/i],
  ['expense', '餐饮', '便利店', /便利店|便利蜂|全家|罗森|\b7-?11\b|seven.?eleven|7-?eleven|セブン.?イレブン|ファミリーマート|ファミマ|ローソン|ミニストップ|デイリーヤマザキ|\blawson\b|family\s?mart|美宜佳|见福|コンビニ/i],
  ['expense', '餐饮', '咖啡饮品', /咖啡|奶茶|茶饮|瑞幸|星巴克|喜茶|奈雪|蜜雪|古茗|茶百道|霸王茶姬|沪上阿姨|库迪|\bcosta\b|\bmanner\b|starbucks|luckin|スターバックス|スタバ|ドトール|タリーズ|コメダ|サンマルク|カフェ|喫茶|ゴンチャ|\bcaf[eé]\b|coffee|bubble tea/i],
  ['expense', '餐饮', '食材', /盒马|叮咚|朴朴|买菜|小象超市|生鲜|菜市场|菜场|农贸|钱大妈|永辉|スーパー|ライフ.*店|イオン|\baeon\b|西友|マルエツ|まいばすけっと|オーケーストア|サミットストア|ヨーカドー|grocer|supermarket|whole\s?foods|trader\s?joe|safeway|kroger|\baldi\b|\blidl\b|\btesco\b/i],
  ['expense', '餐饮', '零食水果', /零食|水果|百果园|鲜丰|良品铺子|三只松鼠|甜品|蛋糕|面包|烘焙|ベーカリー|パン屋|スイーツ|シャトレーゼ|ミスタードーナツ|bakery|ice\s?cream|donut/i],
  ['expense', '餐饮', '聚餐', /聚餐|海底捞|火锅|烧烤|烤肉|居酒屋|焼肉|鳥貴族|izakaya|\bbbq\b/i],
  ['expense', '餐饮', '三餐', /肯德基|麦当劳|必胜客|汉堡王|塔斯汀|华莱士|沙县|兰州|萨莉亚|吉野家|松屋|すき家|なか卯|マクドナルド|サイゼリヤ|ガスト|丸亀|モスバーガー|ケンタッキー|くら寿司|スシロー|大戸屋|やよい軒|ラーメン|うどん|蕎麦|定食|弁当|学食|ランチ|レストラン|食堂|餐厅|餐馆|快餐|小吃|早餐|午餐|晚餐|早点|包子|饺子|拉面|面馆|米粉|麻辣烫|黄焖鸡|寿司|料理|饭店|饭堂|美食|\bkfc\b|mcdonald|burger|pizza|chipotle|restaurant|\bdin(er|ing|ner)\b|\blunch\b|breakfast|sushi|ramen|noodle/i],

  ['expense', '通讯', '话费', /话费|中国移动|中国联通|中国电信|中国广电|手机充值|流量包|ドコモ|docomo|ソフトバンク|softbank|\bau\b|KDDI|楽天モバイル|ahamo|\bpovo\b|linemo|ワイモバイル|\bmineo\b|iijmio|携帯料金|verizon|t-?mobile|at&t|vodafone|\bsim\b/i],
  ['expense', '通讯', '宽带', /宽带|光纤|インターネット|\bnuro\b|フレッツ|\bwi-?fi\b|broadband|\binternet\b|comcast|xfinity/i],
  ['expense', '通讯', '软件服务', /icloud|apple\.com\/bill|google\s?(one|cloud|storage|workspace)|chatgpt|openai|\bclaude\b|anthropic|github|\bnotion\b|\badobe\b|microsoft|office\s?365|dropbox|阿里云|腾讯云|百度网盘|\baws\b|amazon web services|\bwps\b|\bvpn\b|cloudflare|midjourney|\bcursor\b/i],

  ['expense', '娱乐', '会员订阅', /爱奇艺|优酷|腾讯视频|哔哩哔哩|bilibili|芒果\s?tv|网易云音乐|qq音乐|netflix|spotify|disney\s?(\+|plus)|\bhulu\b|youtube|amazon\s?prime|アマゾンプライム|プライム会員|\bdazn\b|u-next|\babema|ニコニコ|apple\s?music|视频会员|subscription/i],
  ['expense', '娱乐', '游戏', /游戏|\bsteam\b|playstation|\bpsn\b|nintendo|任天堂|ニンテンドー|\bxbox\b|epic games|米哈游|mihoyo|hoyoverse|原神|王者荣耀|google\s?play|ゲーム|\bgam(e|es|ing)\b/i],

  ['expense', '旅行', '签证', /签证|护照|大使馆|領事館|领事馆|パスポート|在留|passport|visa (application|fee)/i],
  ['expense', '旅行', '酒店', /酒店|宾馆|民宿|旅馆|如家|汉庭|亚朵|全季|华住|锦江之星|希尔顿|万豪|ホテル|旅館|東横イン|じゃらん|楽天トラベル|\bhotels?\b|hostel|airbnb|booking\.com|agoda|marriott|hilton|hyatt/i],
  ['expense', '旅行', '机票', /机票|航空|航班|机场|空港|\bairlines?\b|\bairways\b|\bairport\b|\bana\b|全日空|\bjal\b|ピーチ|ジェットスター/i],
  ['expense', '旅行', '门票', /景区|门票|景点|迪士尼|环球影城|欢乐谷|ディズニー|\busj\b|theme park|disneyland/i],
  ['expense', '旅行', '', /携程|去哪儿|飞猪|同程|途牛|马蜂窝|trip\.com|expedia|旅行社|旅游|トラベル|\btravel\b/i],

  ['expense', '交通', '打车', /滴滴|打车|出租车|网约车|曹操出行|t3出行|首汽约车|享道|\buber\b|\blyft\b|\bgrab\b|\btaxi\b|タクシー|\bdidi\b/i],
  ['expense', '交通', '火车', /12306|火车票|高铁|铁路|新幹線|えきねっと|amtrak|railway/i],
  ['expense', '交通', '公共交通', /地铁|公交|轨道交通|一卡通|交通卡|羊城通|乘车码|单车|哈啰|青桔|モバイルsuica|\bsuica\b|\bpasmo\b|\bicoca\b|スイカ|パスモ|JR(東|西|九|北|四|東海|\b)|メトロ|地下鉄|都営|電車|電鉄|鉄道|バス(?!ケ|タ)|\bmetro\b|\bsubway\b|\bbus\b|transit/i],
  ['expense', '交通', '加油充电', /加油|中石化|中石油|中国石化|中国石油|壳牌|充电桩|特来电|星星充电|eneos|出光|ガソリン|gas station|petrol|\bshell\b|chevron|exxon/i],
  ['expense', '交通', '停车过路', /停车|过路费|过桥费|高速费|\betc\b|駐車|パーキング|\bparking\b|\btoll\b/i],
  ['expense', '交通', '车辆保养', /洗车|汽车保养|途虎|4s店|車検|オートバックス|car wash|auto repair/i],

  ['expense', '居住', '房租', /房租|租金|自如|家賃|賃料|賃貸|レオパレス|\brent\b/i],
  ['expense', '居住', '房贷', /房贷|按揭|住宅ローン|mortgage/i],
  ['expense', '居住', '水电燃气', /电费|水费|燃气|煤气|暖气|供暖|国家电网|南方电网|供电|自来水|水务|東京電力|関西電力|東京ガス|大阪ガス|電気|電力|ガス料金|水道|electric|water bill|utilit(y|ies)|\bpg&e\b/i],
  ['expense', '居住', '物业', /物业|管理費|共益費/],
  ['expense', '居住', '家政', /家政|保洁|钟点工|搬家|引越|house\s?keeping|moving service/i],

  ['expense', '医疗', '牙科', /口腔|牙科|牙医|洗牙|歯科|dental|dentist/i],
  ['expense', '医疗', '药品', /药店|药房|药品|大药房|买药|快药|薬局|ドラッグ|マツモトキヨシ|マツキヨ|ウエルシア|ツルハ|ココカラ|pharmacy|drug\s?store|\bcvs\b|walgreens/i],
  ['expense', '医疗', '体检', /体检|美年大健康|爱康国宾|健康診断|人間ドック|health check/i],
  ['expense', '医疗', '门诊', /医院|诊所|门诊|挂号|病院|クリニック|内科|皮膚科|眼科|耳鼻|\bclinic\b|hospital|\bmedical\b/i],
  ['expense', '医疗', '保健', /按摩|推拿|マッサージ|整体院|整骨|massage/i],

  ['expense', '教育', '考试', /考试费|报名费|雅思|托福|toefl|ielts|toeic|\bjlpt\b|受験料|検定料|\bexam\b/i],
  ['expense', '教育', '书籍', /书店|图书|新华书店|当当|书籍|教材|kindle|紀伊國屋|丸善|ジュンク堂|ブックオフ|書店|\bbook(s|store)?\b/i],
  ['expense', '教育', '课程', /网课|课程|培训|辅导|补习|coursera|udemy|多邻国|duolingo|英会話|レッスン|学習塾|\bcourse\b/i],
  ['expense', '教育', '学费', /学费|大学|学院|授業料|学費|tuition|university|college/i],
  ['expense', '教育', '文具', /文具|打印|复印|文房具|コピー代|stationery/i],

  ['expense', '娱乐', '影视音乐', /电影|影院|影城|猫眼|淘票票|映画|シネマ|\btoho\b|\bktv\b|カラオケ|cinema|\bmovies?\b|theat(er|re)|karaoke/i],
  ['expense', '娱乐', '演出展览', /演唱会|大麦网|演出|话剧|展览|博物馆|美术馆|音乐会|コンサート|チケット|美術館|博物館|concert|museum|\btickets?\b/i],
  ['expense', '娱乐', '运动健身', /健身|瑜伽|游泳|球馆|羽毛球|滑雪|乐刻|フィットネス|スポーツジム|ゴールドジム|\bgym\b|fitness|\byoga\b/i],

  ['expense', '服饰', '洗衣', /洗衣|干洗|クリーニング|コインランドリー|laundry|dry clean/i],
  ['expense', '服饰', '鞋包', /鞋|箱包|皮具|ABCマート|nike|耐克|adidas|阿迪达斯|new balance|\bshoes?\b/i],
  ['expense', '服饰', '衣服', /优衣库|uniqlo|ユニクロ|ジーユー|\bgu\b|しまむら|\bzara\b|\bh&m\b|\bzozo|服装|服饰|衣服|李宁|安踏|clothing|apparel/i],

  ['expense', '购物', '美妆个护', /丝芙兰|sephora|屈臣氏|watsons|美妆|化妆品|护肤|理发|美发|美容|美甲|コスメ|ヘアカット|\bsalon\b|barber/i],
  ['expense', '购物', '数码家电', /apple store|苹果专卖|华为|小米之家|大疆|数码|电器|家电|ヨドバシ|ビックカメラ|ヤマダ電機|ケーズデンキ|best\s?buy|electronics/i],
  ['expense', '购物', '家居', /宜家|\bikea\b|ニトリ|nitori|家具|家居|家纺|furniture/i],
  ['expense', '购物', '网购', /淘宝|天猫|京东|拼多多|唯品会|抖音|得物|闲鱼|苏宁|1688|amazon|アマゾン|楽天市場|rakuten|メルカリ|mercari|\bebay\b|aliexpress|shein|\btemu\b|shopee|\betsy\b/i],
  ['expense', '购物', '日用百货', /超市|沃尔玛|家乐福|大润发|华润万家|物美|山姆|costco|コストコ|walmart|名创优品|无印良品|無印良品|\bmuji\b|ダイソー|\bdaiso\b|セリア|ドン.?キホーテ|ハンズ|百货|商场|日用|伊勢丹|高島屋|department store|\bmall\b/i],

  ['expense', '维修', '装修建材', /装修|五金|建材|リフォーム|カインズ|コーナン|home\s?depot|hardware/i],
  ['expense', '维修', '维修', /维修|修理|\brepairs?\b/i],

  ['expense', '人情', '红包礼金', /红包|礼金|份子钱|随礼|压岁钱|ご祝儀|お年玉|香典/],
  ['expense', '人情', '礼物', /礼物|礼品|鲜花|花店|プレゼント|ギフト|花屋|\bgifts?\b|florist|flowers/i],
  ['expense', '人情', '捐赠', /捐赠|捐款|公益|慈善|寄付|donat(e|ion)|charity|unicef/i],
  ['expense', '人情', '转账', /转账|群收款|送金|venmo/i],

  // 只写了店家大类、前面都没命中时的兜底
  ['expense', '餐饮', '外卖', /美团/],
  ['expense', '餐饮', '三餐', /餐|饭|食/],

  ['income', '工资', '奖金', /奖金|年终奖|绩效|賞与|ボーナス|\bbonus\b/i],
  ['income', '工资', '月薪', /工资|薪资|薪水|月薪|代发|給与|給料|salary|payroll|\bwages?\b/i],
  ['income', '工资', '补贴', /补贴|津贴|手当/],
  ['income', '兼职', '打工', /兼职|劳务|バイト|part.?time/i],
  ['income', '兼职', '稿费', /稿费|稿酬|版税|原稿料|royalt/i],
  ['income', '兼职', '接单', /接单|外包|freelance|upwork|fiverr/i],
  ['income', '生活费', '奖学金', /奖学金|助学金|奨学金|scholarship/i],
  ['income', '生活费', '家里给的', /生活费|仕送り|allowance/i],
  ['income', '投资收益', '分红', /分红|股息|红利|配当|dividend/i],
  ['income', '投资收益', '利息', /利息|收益|结息|余额宝|零钱通|利子|\binterest\b/i],
  ['income', '投资收益', '租金', /租金|家賃収入|rental/i],
  ['income', '红包礼金', '', /红包|礼金|压岁钱|お年玉|\bgift\b/i],
];

/** 由商户名、备注猜分类 → {type, category, sub} 或 null。type 为 'expense' / 'income' 时只在该方向里找。 */
export function classify(text, type) {
  const s = String(text ?? '').normalize('NFKC').trim();
  if (!s) return null;
  for (const [t, category, sub, re] of RULES) {
    if ((!type || t === type) && re.test(s)) return { type: t, category, sub };
  }
  return null;
}

/** 一级分类名；猜不出时返回空串。 */
export const guessCategory = (text, type) => classify(text, type)?.category ?? '';

/* ───────────── 余额 ───────────── */

export const KIND_NAME = { cash: '现金', bank: '银行卡', wallet: '电子钱包', invest: '投资', asset: '其他资产', credit: '信用卡', loan: '贷款' };
const DEBT = new Set(['credit', 'loan']);

const openingOf = a => (DEBT.has(a.kind) ? -Math.abs(orZero(a.opening)) : orZero(a.opening));

/** 两种币种之间换算，经由本位币 */
const between = (convert, x, from, to, date) => (!convert || !from || !to || from === to ? x : convert(x, from, date) / convert(1, to, date));

/** 一笔流水对各账户的影响：[账户 id, 金额（账户币种）] */
function postings(e, byId, convert) {
  const amount = orZero(e.amount), from = byId.get(e.accountId), to = byId.get(e.toAccountId);
  const ccy = e.currency || from?.currency, out = [];
  if (e.type === 'income') {
    if (from) out.push([from.id, between(convert, amount, ccy, from.currency, e.date)]);
  } else if (e.type === 'expense' || e.type === 'transfer') {
    if (from) out.push([from.id, -between(convert, amount, ccy, from.currency, e.date)]);
    if (e.type === 'transfer' && to) {
      const got = toNum(e.toAmount);
      out.push([to.id, isNum(got) ? got : between(convert, amount, ccy, to.currency, e.date)]);
    }
  }
  return out;
}

const index = accounts => new Map(list(accounts).map(a => [a.id, a]));

/**
 * 各账户余额（账户自己的币种，负债为负）。
 * 转账的转入额取 toAmount；没填时按 convert 折算，再没有就用原金额。
 */
export function balances(accounts, entries, { asOf, convert } = {}) {
  const byId = index(accounts), out = {};
  for (const a of byId.values()) out[a.id] = !asOf || !a.openingDate || a.openingDate <= asOf ? openingOf(a) : 0;
  for (const e of list(entries)) {
    if (asOf && !(e.date <= asOf)) continue;
    for (const [id, x] of postings(e, byId, convert)) out[id] += x;
  }
  for (const id of Object.keys(out)) out[id] = tidy(out[id]);
  return out;
}

/* ───────────── 收支汇总 ───────────── */

function groupByCategory(rows, type, total) {
  const groups = new Map();
  for (const { e, x } of rows) {
    const { name, sub, icon } = categoryInfo(e.category, type);
    const g = groups.get(name) ?? { category: name, icon, amount: 0, count: 0, ratio: 0, subs: new Map() };
    groups.set(name, g);
    g.amount += x;
    g.count++;
    const s = g.subs.get(sub || '未细分') ?? { name: sub || '未细分', amount: 0, count: 0 };
    s.amount += x;
    s.count++;
    g.subs.set(s.name, s);
  }
  const desc = (a, b) => b.amount - a.amount;
  return [...groups.values()].map(g => ({ ...g, ratio: total > 0 ? g.amount / total : 0, subs: [...g.subs.values()].sort(desc) })).sort(desc);
}

/**
 * 某月收支（本位币，不含转账）。负数支出视为退款，冲减当月支出。
 * @returns {{ym, income, expense, net, saveRate, count, byCategory, incomeByCategory}}
 *   byCategory（支出）与 incomeByCategory 都是从大到小的 [{category, icon, amount, count, ratio, subs:[{name, amount, count}]}]
 */
export function monthSummary(entries, ym, convert = same) {
  const pick = type => list(entries).filter(e => e.type === type && String(e.date).slice(0, 7) === ym)
    .map(e => ({ e, x: convert(orZero(e.amount), e.currency, e.date) }));
  const sum = rows => tidy(rows.reduce((a, r) => a + r.x, 0));
  const out = pick('expense'), inc = pick('income'), expense = sum(out), income = sum(inc);
  return {
    ym, income, expense, net: income - expense, saveRate: income > 0 ? (income - expense) / income : NaN, count: out.length + inc.length,
    byCategory: groupByCategory(out, 'expense', expense), incomeByCategory: groupByCategory(inc, 'income', income),
  };
}

/** 截至 end（'YYYY-MM'，默认本月）的最近 n 个月 → [{ym, income, expense, net}]，没有流水的月份为 0。 */
export function monthlySeries(entries, n = 12, convert = same, end = localToday().slice(0, 7)) {
  const out = Array.from({ length: Math.max(0, Math.min(1200, Math.floor(n) || 0)) }, (_, i, a) => ({ ym: shiftMonth(end, i - (Math.floor(n) - 1)), income: 0, expense: 0, net: 0 }));
  const at = new Map(out.map(o => [o.ym, o]));
  for (const e of list(entries)) {
    const o = at.get(String(e.date).slice(0, 7));
    if (o && (e.type === 'income' || e.type === 'expense')) o[e.type] += convert(orZero(e.amount), e.currency, e.date);
  }
  for (const o of out) o.net = o.income - o.expense;
  return out;
}

/* ───────────── 净资产 ───────────── */

function snapshot(accounts, bal, convert, investValue, date) {
  const invest = typeof investValue === 'function' ? investValue(date) : investValue;
  const totalOnly = typeof invest === 'number';
  const rows = [];
  for (const a of list(accounts)) {
    const linked = a.kind === 'invest' && a.portfolioId;
    const known = invest && typeof invest === 'object' ? invest[a.id] ?? invest[a.portfolioId] : undefined;
    // 关联了组合的投资账户以组合市值为准，不再叠加账面余额
    if (linked && totalOnly) continue;
    const balance = bal[a.id] ?? 0;
    rows.push({ id: a.id, name: a.name, kind: a.kind, currency: a.currency, balance, value: isNum(known) ? known : balance ? convert(balance, a.currency, date) : 0 });
  }
  if (totalOnly && isNum(invest) && invest) rows.push({ id: '', name: '投资组合', kind: 'invest', currency: '', balance: invest, value: invest });

  let assets = 0, liabilities = 0;
  const kinds = new Map();
  for (const r of rows) {
    if (r.value < 0) liabilities -= r.value; else assets += r.value;
    const k = kinds.get(r.kind) ?? { kind: r.kind, name: KIND_NAME[r.kind] ?? r.kind, value: 0, count: 0 };
    k.value += r.value;
    k.count++;
    kinds.set(r.kind, k);
  }
  const order = Object.keys(KIND_NAME);
  return {
    assets, liabilities, net: assets - liabilities,
    byKind: [...kinds.values()].sort((a, b) => (order.indexOf(a.kind) + 99) % 99 - (order.indexOf(b.kind) + 99) % 99), accounts: rows,
  };
}

/**
 * 净资产（本位币）。liabilities 是正数的欠款额，net = assets − liabilities；按每个账户余额的正负归入资产或负债。
 * investValue：投资组合总市值（数字），或 {账户 id 或组合 id: 市值}，或返回这两种之一的 (date) => …。
 *   给数字时，所有关联了 portfolioId 的投资账户由它统一代替；没有关联账户也会计入资产。
 * 归档账户照算（归档不等于资产消失）；传 months 会附带 series（见 netWorthSeries）。
 * @returns {{assets, liabilities, net, byKind: {kind, name, value, count}[], accounts: {id, name, kind, currency, balance, value}[], series?}}
 */
export function netWorth({ accounts, entries, convert = same, investValue, asOf = localToday(), months } = {}) {
  const out = snapshot(accounts, balances(accounts, entries, { asOf, convert }), convert, investValue, asOf);
  return months > 0 ? { ...out, series: netWorthSeries({ accounts, entries, convert, investValue, asOf, months }) } : out;
}

/**
 * 每月末的净资产，最后一个月取 asOf 当天。
 * investValue 是固定数字时只能用同一个市值回填历史，这些点带 approx:true；想要真实曲线请传 (date) => 当日市值。
 * @returns {{ym, date, assets, liabilities, net, approx?}[]}
 */
export function netWorthSeries({ accounts, entries, convert = same, investValue, asOf = localToday(), months = 12, from } = {}) {
  if (!isDate(asOf)) return [];
  const last = asOf.slice(0, 7), first = from ? String(from).slice(0, 7) : shiftMonth(last, 1 - Math.max(1, Math.floor(months) || 1));
  const byId = index(accounts), bal = Object.fromEntries([...byId.keys()].map(id => [id, 0]));
  const events = [
    ...[...byId.values()].map(a => ({ date: a.openingDate || '', apply: () => { bal[a.id] += openingOf(a); } })),
    ...list(entries).filter(e => isDate(e.date)).map(e => ({ date: e.date, apply: () => { for (const [id, x] of postings(e, byId, convert)) bal[id] += x; } })),
  ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const guess = investValue !== undefined && typeof investValue !== 'function';
  const out = [];
  let k = 0;
  for (let m = first; m <= last && out.length < 1200; m = shiftMonth(m, 1)) {
    const date = m === last ? asOf : monthEnd(m);
    while (k < events.length && events[k].date <= date) events[k++].apply();
    const { assets, liabilities, net } = snapshot(accounts, bal, convert, investValue, date);
    out.push({ ym: m, date, assets, liabilities, net, ...(guess && m !== last ? { approx: true } : {}) });
  }
  return out;
}

/* ───────────── 预算 ───────────── */

const WHOLE = new Set(['', '*', '全部', '总预算', '合计', '总计']);

/**
 * 预算执行情况（本位币）。category 为「总预算 / 全部 / *」时对比当月全部支出；写成「餐饮/外卖」时只算该二级分类。
 * pace = 已花比例 ÷ 当月已过比例：1 表示刚好按进度，大于 1 表示花得比时间快；还没开始的月份为 NaN。
 * @returns {{id, category, icon, budget, spent, left, ratio, pace, projected, count}[]} projected 是按当前速度推算的月末支出
 */
export function budgetStatus(budgets, entries, ym, convert = same, { asOf = localToday() } = {}) {
  const spentRows = list(entries).filter(e => e.type === 'expense' && String(e.date).slice(0, 7) === ym)
    .map(e => ({ ...categoryInfo(e.category, 'expense'), x: convert(orZero(e.amount), e.currency, e.date) }));
  const days = monthDays(+ym?.slice(0, 4), +ym?.slice(5, 7)), now = String(asOf).slice(0, 7);
  const elapsed = ym < now ? 1 : ym > now ? 0 : Math.min(1, +String(asOf).slice(8, 10) / days);
  return list(budgets).map(b => {
    const whole = WHOLE.has(String(b.category ?? '').trim()), want = categoryInfo(b.category, 'expense');
    const mine = whole ? spentRows : spentRows.filter(r => r.name === want.name && (!want.sub || r.sub === want.sub));
    const budget = convert(orZero(b.amount), b.currency, asOf), spent = tidy(mine.reduce((a, r) => a + r.x, 0));
    const ratio = budget > 0 ? spent / budget : NaN;
    return {
      id: b.id, category: whole ? '总预算' : b.category, icon: whole ? 'coins' : want.icon, budget, spent, left: budget - spent, ratio,
      pace: elapsed > 0 ? ratio / elapsed : NaN, projected: elapsed > 0 ? spent / elapsed : NaN, count: mine.length,
    };
  });
}

/* ───────────── 周期账单 ───────────── */

/**
 * 从 from 起的到期日，逐个产出。
 * monthly：day 是几号，超过当月天数取月末；weekly：day 是星期几（1–6 周一到周六，0 或 7 周日）；yearly：月日取自 next，2 月 29 日在平年落到 28 日。
 */
function* dueDates(r, from) {
  const next = isDate(r.next) ? r.next : '', start = from && from > next ? from : next || from;
  if (!isDate(start)) return;
  const anchor = next || start, day = toNum(r.day);
  if (r.freq === 'weekly') {
    const want = isNum(day) ? ((day % 7) + 7) % 7 : new Date(dayMs(anchor)).getUTCDay();
    let ms = dayMs(start);
    ms += ((want - new Date(ms).getUTCDay() + 7) % 7) * DAY;
    for (;; ms += 7 * DAY) yield dayStr(ms);
  }
  const step = r.freq === 'yearly' ? 12 : 1, dom = day >= 1 && day <= 31 ? Math.floor(day) : +anchor.slice(8, 10);
  let ym = r.freq === 'yearly' ? `${start.slice(0, 4)}-${anchor.slice(5, 7)}` : start.slice(0, 7);
  for (;; ym = shiftMonth(ym, step)) {
    const date = `${ym}-${pad(Math.min(dom, monthDays(+ym.slice(0, 4), +ym.slice(5, 7))))}`;
    if (date >= start) yield date;
  }
}

/**
 * [from, to] 内到期的周期账单，按日期升序。早于 next 的视为已处理，不再列出；停用的跳过。
 * from 省略时从各自的 next 开始，可用来找出所有逾期未记的账单。
 * @returns {object[]} 每项是原记录加上 date 和 key（`id@日期`，可用于去重）
 */
export function recurringDue(recurring, from, to) {
  if (!isDate(to)) return [];
  const out = [];
  for (const r of list(recurring)) {
    if (!r || r.active === false) continue;
    let n = 0;
    for (const date of dueDates(r, isDate(from) ? from : '')) {
      if (date > to || ++n > 5000) break;
      out.push({ ...r, date, key: `${r.id}@${date}` });
    }
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** 严格晚于 after 的下一个到期日，记账后用来更新 next；无法推算时返回空串。 */
export function nextDue(r, after) {
  if (!r || !isDate(after)) return '';
  return dueDates(r, dayStr(dayMs(after) + DAY)).next().value ?? '';
}

/* ───────────── 账单导入 ───────────── */

const WECHAT = {
  time: ['交易时间'], kind: ['交易类型'], payee: ['交易对方'], item: ['商品'], dir: ['收/支'], amount: ['金额'],
  method: ['支付方式'], status: ['当前状态'], id: ['交易单号'], merchant: ['商户单号'], note: ['备注'],
};
const ALIPAY = {
  time: ['交易时间', '交易创建时间', '付款时间'], kind: ['交易分类'], payee: ['交易对方'], item: ['商品说明', '商品名称'], dir: ['收/支'], amount: ['金额'],
  method: ['收/付款方式'], status: ['交易状态'], id: ['交易订单号', '交易号'], merchant: ['商家订单号'], note: ['备注'], refunded: ['成功退款'],
};
const GENERIC = {
  time: ['交易日期', '交易时间', '日期', '记账日期', '入账日期', '时间', 'ご利用日', '利用日', 'お取引日', '取引日', '日付', 'date', 'transaction date', 'posting date', 'posted date'],
  payee: ['对方户名', '交易对方', '对方名称', '对方', '商户名称', '商户', 'ご利用店名', '利用店名', 'ご利用先', 'ご利用店名・商品名', '利用店名・商品名', 'お取扱内容', '摘要', '取引内容', '内容', 'payee', 'merchant', 'description', 'name', '交易摘要', '备注'],
  item: ['摘要', '交易摘要', '用途', '附言', '备注', 'メモ', 'memo', 'notes'],
  dir: ['收/支', '收支', '收支类型', '借贷标志', 'type'],
  amount: ['交易金额', '金额', '发生额', 'ご利用金額', '利用金額', '取引金額', '金額', 'amount'],
  out: ['支出金额', '支出', '借方金额', '借方', '付款金额', 'お引出し', 'お引き出し', '出金額', '出金', 'お支払金額', 'debit', 'withdrawal', 'withdrawals'],
  in: ['收入金额', '收入', '存入金额', '贷方金额', '贷方', '收款金额', 'お預入れ', 'お預け入れ', '入金額', '入金', 'credit', 'deposit', 'deposits'],
  currency: ['币种', '交易币种', '通貨', 'currency'],
};

// 支付宝自带的分类 → 本应用分类；含义太宽的先按商户名猜
const ALIPAY_CLASS = {
  餐饮美食: '餐饮', 服饰装扮: '服饰', 日用百货: '购物', 家居家装: '购物', 数码电器: '购物', 美容美发: '购物', 运动户外: '娱乐', 文化休闲: '娱乐', 母婴亲子: '育儿', 宠物: '宠物',
  交通出行: '交通', 爱车养车: '交通', 住房物业: '居住', 酒店旅游: '旅行', 教育培训: '教育', 医疗健康: '医疗', 公益捐赠: '人情', 保险: '金融', 信用借还: '金融', 投资理财: '金融', 充值缴费: '通讯', 转账红包: '人情', 亲友代付: '人情', 生活服务: '居住', 公共服务: '居住',
};
const VAGUE = new Set(['日用百货', '充值缴费', '转账红包', '亲友代付', '生活服务', '公共服务', '商业服务', '投资理财', '收入', '其他', '']);

const blank = s => (s === '/' || s === '-' || s === '--' ? '' : s);
// 表格软件重存后的长单号会变成 4.2E+27，已不唯一，不能拿来去重
const usableId = s => (/^[\w*-]{8,}$/.test(s) && !/e\+/i.test(s) ? s : '');
function hash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

/** 状态文字里写明的退款额：已全额退款 → 全额；已退款(￥5.00) → 5。 */
function refundInStatus(status, amount) {
  if (/全额退款|已退还|退还/.test(status)) return amount;
  const m = /退款.*?([\d,]+\.?\d*)/.exec(status);
  return m ? Math.min(amount, parseNumber(m[1])) : 0;
}

function readBill(table, source) {
  const { cols, rows } = table;
  const at = (r, k) => (cols[k] >= 0 ? blank(cleanCell(r[cols[k]])) : '');
  const dates = readDates(rows.map(r => at(r, 'time')));
  const entries = [], skippedRows = [];
  const skip = (x, reason) => skippedRows.push({ date: x.date, payee: x.payee, amount: x.amount, reason });

  const all = [];
  rows.forEach((r, k) => {
    if (!dates[k]) return; // 表尾的合计、分隔线
    const x = {
      date: dateText(dates[k]), time: timeText(dates[k]), kind: at(r, 'kind'), payee: at(r, 'payee'), item: at(r, 'item'), dir: at(r, 'dir'),
      amount: Math.abs(parseNumber(at(r, 'amount'))), method: at(r, 'method'), status: at(r, 'status'), ref: at(r, 'id'), merchant: at(r, 'merchant'), note: at(r, 'note'), back: 0,
    };
    if (!isNum(x.amount)) return skip(x, '金额无法识别');
    x.isRefund = source === 'wechat' ? /退款/.test(x.kind) && x.dir !== '支出' : /退款成功/.test(x.status) || x.kind === '退款' || (/^退款/.test(x.item) && x.dir !== '支出');
    if (!x.isRefund) x.stated = Math.max(refundInStatus(x.status, x.amount), Math.min(x.amount, orZero(parseNumber(at(r, 'refunded')))));
    all.push(x);
  });

  // 退款行与原消费配对：先认单号，再认同一商户里金额对得上的
  const spent = all.filter(x => !x.isRefund && x.dir === '支出');
  for (const f of all.filter(x => x.isRefund)) {
    const id = usableId(f.ref), shop = usableId(f.merchant), roomFor = x => x.amount - x.back >= f.amount - 0.005;
    const origin = spent.find(x => roomFor(x) && ((id && usableId(x.ref) && id.startsWith(x.ref)) || (shop && x.merchant === shop)))
      ?? spent.find(x => roomFor(x) && x.payee === f.payee && x.stated > 0 && Math.abs(x.stated - f.amount) < 0.005)
      ?? spent.find(x => roomFor(x) && x.payee === f.payee && (x.stated > 0 || f.item === `退款-${x.item}`));
    if (origin) { origin.back += f.amount; f.matched = true; }
  }

  const seen = new Set();
  for (const x of all) {
    if (x.isRefund && x.matched) { skip(x, '退款，已从原消费中扣除'); continue; }
    if (/交易关闭|已关闭|失败|等待付款|待付款/.test(x.status)) { skip(x, '交易未完成'); continue; }
    if (!x.isRefund && x.dir !== '支出' && x.dir !== '收入') { skip(x, '不计收支（充值、提现、还款、理财等）'); continue; }
    const back = x.isRefund ? 0 : Math.max(x.stated, x.back), amount = cents(x.amount - back);
    if (!(amount > 0)) { skip(x, back > 0 ? '已全额退款' : '金额为 0'); continue; }

    const type = x.isRefund || x.dir === '收入' ? 'income' : 'expense';
    const words = [x.payee, x.item, source === 'wechat' ? x.kind : ''].filter(Boolean).join(' ');
    const hinted = type === 'expense' ? ALIPAY_CLASS[x.kind] : x.kind === '投资理财' ? '投资收益' : undefined;
    const guess = guessCategory(words, type);
    const category = x.isRefund ? '退款报销' : (VAGUE.has(x.kind) || !hinted ? guess || hinted : hinted) || (type === 'income' ? '其他收入' : '其他');
    const item = x.item.replace(/^(收款方备注|付款方留言|转账备注)[:：]/, '');
    const ref = usableId(x.ref);
    let id = `${source === 'wechat' ? 'wx' : 'ali'}-${ref || hash([x.date, x.time, x.amount, x.payee, x.item].join('|'))}`;
    while (seen.has(id)) id += '_';
    seen.add(id);
    entries.push({
      id, date: x.date, time: x.time, type, amount, currency: 'CNY', category, payee: x.payee || x.kind,
      note: [item === x.payee ? '' : item, x.note, back > 0 ? `已扣退款 ${cents(back)}` : ''].filter(Boolean).join('；'), tags: [], method: x.method, source,
    });
  }
  return { entries, skippedRows };
}

/** 银行、信用卡等普通流水：支持「金额」一列（看正负）或「支出 / 收入」两列。 */
function readGeneric(table, currency) {
  const { cols, rows, header } = table;
  const at = (r, k) => (cols[k] >= 0 ? blank(cleanCell(r[cols[k]])) : '');
  const dates = readDates(rows.map(r => at(r, 'time')));
  const japanese = /利用|お取|日付|取引|金額|引出|預/.test(header.join(''));
  const signed = rows.some(r => parseNumber(at(r, 'amount')) < 0);
  const entries = [], skippedRows = [];
  rows.forEach((r, k) => {
    if (!dates[k]) return;
    const date = dateText(dates[k]), payee = at(r, 'payee'), item = at(r, 'item'), dir = at(r, 'dir');
    const out = parseNumber(at(r, 'out')), inn = parseNumber(at(r, 'in')), x = parseNumber(at(r, 'amount'));
    let type = '', amount = NaN;
    if (out) { type = 'expense'; amount = Math.abs(out); }
    if (!(amount > 0) && inn) { type = 'income'; amount = Math.abs(inn); }
    if (!(amount > 0) && x) {
      amount = Math.abs(x);
      type = /收入|^贷$|入金|credit|deposit/i.test(dir) ? 'income' : /支出|^借$|出金|debit|withdraw/i.test(dir) ? 'expense' : signed && x > 0 ? 'income' : 'expense';
    }
    if (!(amount > 0)) return skippedRows.push({ date, payee, amount: x, reason: '没有金额' });
    entries.push({
      id: `bill-${hash([date, k, amount, payee, item].join('|'))}`, date, time: '', type, amount, currency: at(r, 'currency').toUpperCase() || currency || (japanese ? 'JPY' : 'CNY'),
      category: guessCategory(`${payee} ${item}`, type) || (type === 'income' ? '其他收入' : '其他'), payee, note: item === payee ? '' : item, tags: [], method: '', source: 'generic',
    });
  });
  return { entries, skippedRows };
}

/**
 * 读取账单 CSV：微信支付、支付宝（新旧版），以及带「日期 + 金额」表头的银行 / 信用卡流水。
 * 充值、提现、信用卡还款等不计收支的行跳过；退款从原消费里扣掉（全额退款则两行都不要），找不到原消费的退款记为收入「退款报销」。
 * @returns {{entries: object[], format: string, skipped: number, skippedRows: {date, payee, amount, reason}[]}}
 *   entries 与 entries 集合字段一致，另有 time、method（支付方式）、source；accountId 由页面补。
 *   id 由交易单号生成，重复导入同一份账单不会产生重复记录。
 */
export function parseBill(text, { currency } = {}) {
  const done = (format, r) => ({
    entries: r.entries.sort((a, b) => (a.date + a.time < b.date + b.time ? -1 : a.date + a.time > b.date + b.time ? 1 : 0)), format, skipped: r.skippedRows.length, skippedRows: r.skippedRows,
  });
  const wechat = locateTable(text, WECHAT, c => c.time >= 0 && c.kind >= 0 && c.dir >= 0 && c.amount >= 0 && c.status >= 0);
  if (wechat) return done('微信支付', readBill(wechat, 'wechat'));
  const alipay = locateTable(text, ALIPAY, c => c.time >= 0 && c.dir >= 0 && c.amount >= 0 && c.status >= 0 && c.id >= 0);
  if (alipay) return done('支付宝', readBill(alipay, 'alipay'));
  const other = locateTable(text, GENERIC, c => c.time >= 0 && c.payee >= 0 && (c.amount >= 0 || c.out >= 0 || c.in >= 0));
  if (other) return done('通用账单', readGeneric(other, currency));
  return { entries: [], format: '', skipped: 0, skippedRows: [] };
}
