/**
 * 商業責任保險計價引擎（本機版）
 *
 * 設計：純函式，不碰資料庫；費率參數由呼叫端傳入（資料庫版本化的參數表）。
 * 將來改由核心系統（委外廠商 Calculate／UW 服務）計價時，只要換掉 engine，畫面與報價檔不用改。
 *
 * 應收保費 = max(最低保費, Σ 各計費單位〔基本保費 × 保額係數 × 加減費 × (1 − 自負額減費)〕 × 短期係數) + 附加條款保費
 *
 * 金額單位：保額為「萬元」，保費為「元」。
 * 預設參數：基本保費、保額倍數、自負額減費、最低保費取自早期產險公會版費率規章；
 *           面積／員工數／營業額／消防設備係數、附加條款費率為「測試參數」，待精算核定後在參數表更新。
 */

// ═════════ 預設費率參數（第一版，寫入資料庫後以資料庫為準） ═════════
const DEFAULT_PARAMS = {
  PL: {
    note: '公共意外責任保險（公會舊版基本保費＋新版因子；因子為測試參數）',
    basic: { person: 100, accident: 400, property: 100, aggregate: 1000 },
    classes: [
      { code: 'A', name: '甲類', base: 9134, desc: '辦公處所、專門職業事務所、住宅大樓管理單位' },
      { code: 'B', name: '乙類', base: 11414, desc: '行號店鋪（特種營業除外）、學校' },
      { code: 'C', name: '丙類', base: 24655, desc: '一般工廠、旅館、餐廳、百貨公司、超市、醫院、電影院' },
      { code: 'D', name: '丁類', base: 51136, desc: '育樂遊樂場所、瓦斯、電焊等' },
      { code: 'E', name: '戊類', base: 65745, desc: '較高危險行業' },
      { code: 'F', name: '己類', base: null, desc: '高危險，個案核保' },
    ],
    // 新版細分行業：對應類別＋行業係數；consumer＝屬各縣市「消費場所」（適用自治條例最低保額）；legal＝中央法規最低保額
    industries: [
      { code: 'P01', name: '辦公處所（公司行號、事務所）', cls: 'A', f: 1.0 },
      { code: 'P02', name: '金融保險業營業處所', cls: 'A', f: 1.0 },
      { code: 'P03', name: '住宅大樓管理單位（管委會）', cls: 'A', f: 1.0 },
      { code: 'P11', name: '一般零售店舖', cls: 'B', f: 1.0, consumer: true },
      { code: 'P12', name: '便利商店、小型超市', cls: 'B', f: 1.0, consumer: true },
      { code: 'P13', name: '美容美髮、美甲', cls: 'B', f: 1.0, consumer: true },
      { code: 'P14', name: '補習班', cls: 'B', f: 1.1 },
      { code: 'P15', name: '各級學校、幼兒園', cls: 'B', f: 1.2 },
      { code: 'P16', name: '診所', cls: 'B', f: 1.1 },
      { code: 'P21', name: '餐廳、飲料店', cls: 'C', f: 1.0, consumer: true, food: true },
      { code: 'P22', name: '旅館、民宿', cls: 'C', f: 1.0, consumer: true, legal: 'HOTEL' },
      { code: 'P23', name: '百貨公司、大型賣場', cls: 'C', f: 1.1, consumer: true },
      { code: 'P24', name: '醫院', cls: 'C', f: 1.1 },
      { code: 'P25', name: '電影院', cls: 'C', f: 1.1, consumer: true },
      { code: 'P26', name: '一般工廠', cls: 'C', f: 1.0 },
      { code: 'P27', name: '營業性停車場', cls: 'C', f: 1.0, consumer: true },
      { code: 'P28', name: '健身房、運動場館', cls: 'C', f: 1.1, consumer: true },
      { code: 'P31', name: '視聽歌唱、網咖等育樂場所', cls: 'D', f: 1.0, consumer: true },
      { code: 'P32', name: '電子遊戲場', cls: 'D', f: 1.0, consumer: true, legal: 'GAME' },
      { code: 'P33', name: '瓦斯行', cls: 'D', f: 1.0 },
      { code: 'P34', name: '電焊、金屬加工', cls: 'D', f: 1.0 },
      { code: 'P35', name: '加油（氣）站', cls: 'D', f: 1.2, legal: 'OIL' },
      { code: 'P41', name: '汽車修理廠', cls: 'E', f: 1.0 },
      { code: 'P42', name: '觀光遊樂業', cls: 'E', f: 1.0, consumer: true, legal: 'TOUR', uw: true },
      { code: 'P51', name: '危險物品工廠（達管制量）', cls: 'F', f: 1.0, legal: 'FACTORY_DG', uw: true },
      { code: 'P52', name: '酒店、夜店等特種營業', cls: 'F', f: 1.0, consumer: true, uw: true },
    ],
    // 基本保險金額等比例增加（以每一個人體傷保額倍數判定）→ 費率倍數
    // 公會舊版到 5 倍；6、8、10 倍為測試參數（臺北市等法定 600 萬需要）
    limit_mult: [[1, 1], [2, 1.85], [3, 2.5], [4, 3.05], [5, 3.5], [6, 3.9], [8, 4.6], [10, 5.2]],
    // 每一事故體傷、財損再提高（相對於等比例後的倍數）→ 費率倍數；4、5 倍為測試參數
    accident_mult: [[1, 1], [1.5, 1.32], [2, 1.52], [2.5, 1.65], [3, 1.8], [3.5, 1.96], [4, 2.1], [5, 2.35]],
    // 測試參數：面積（㎡）、員工數、年營業額（萬元）級距係數；null＝超過最後一級送核保
    area: [[100, 1.0], [300, 1.1], [500, 1.2], [1000, 1.35], [3000, 1.6], [null, null]],
    staff: [[10, 1.0], [50, 1.05], [200, 1.1], [null, 1.2]],
    turnover: [[1000, 1.0], [5000, 1.1], [20000, 1.2], [null, 1.3]],
    fire: { sprinkler: -0.05, alarm: -0.03, deficient: 0.1 },
    adj_min: 0.5, adj_max: 1.5, // 酌減酌加上下限（公會舊版 ±50%）
    deductible: [[2500, 0], [5000, 0.05], [10000, 0.1], [50000, 0.2], [100000, 0.25], [200000, 0.3]],
    min_premium: 2000,
    riders: [
      { code: 'FOOD', name: '食品中毒責任附加條款', calc: 'pct', rate: 0.1, eligible: { flag: 'food', text: '限餐飲業處所' } },
      { code: 'PARK', name: '停車場責任附加條款', calc: 'per', field: 'parking', unit: '車位', rate: 60, eligible: { field: 'parking', text: '處所要有停車位', what: '停車位' } },
      { code: 'POOL', name: '游泳池責任附加條款', calc: 'per', field: 'pools', unit: '座', rate: 3000, eligible: { field: 'pools', text: '處所要有游泳池', what: '游泳池' } },
      { code: 'TENANT', name: '建築物承租人火災責任附加條款', calc: 'limit', rate: 0.0003, limit_label: '保險金額（萬元）', max_limit: 20000, sanity_limit: 1000000, eligible: { field: 'tenure', equals: '承租', text: '限承租的處所', what: '承租的處所' } },
      { code: 'SIGN', name: '廣告看板及招牌責任附加條款', calc: 'per', field: 'signs', unit: '面', rate: 800, eligible: { field: 'signs', text: '處所要有廣告招牌', what: '廣告招牌' } },
      { code: 'EMPPROP', name: '受僱人財物責任附加條款', calc: 'fixed', rate: 500 },
    ],
    uw: { max_aggregate: 20000, max_premium: 300000 },
  },
  EL: {
    note: '電梯意外責任保險（公會舊版每部基本保費；類別說明待核）',
    basic: { person: 100, accident: 400, property: 100, aggregate: 1000 },
    classes: [
      { code: 'A', name: '甲類', base: 3000, desc: '住宅用' },
      { code: 'B', name: '乙類', base: 4500, desc: '辦公、商業大樓' },
      { code: 'C', name: '丙類', base: 7500, desc: '百貨、醫院、車站等公共場所；電扶梯' },
    ],
    floor_step: 5, floor_free: 10, floor_pct: 0.05, // 超過 10 層每增加 5 層（不足 5 層以 5 層計）加 5%
    cap_free: 10, cap_pct: 0.1, // 載客超過 10 人加 10%
    limit_mult: [[1, 1], [2, 1.85], [3, 2.5], [4, 3.05], [5, 3.5]],
    accident_mult: [[1, 1], [1.5, 1.32], [2, 1.52], [2.5, 1.65], [3, 1.8], [3.5, 1.96]],
    deductible: [[2500, 0], [5000, 0.05], [10000, 0.1], [50000, 0.2]],
    min_premium: 500,
    uw: { max_aggregate: 20000, max_premium: 300000, max_units: 50 },
  },
  EM: {
    note: '僱主意外責任保險（公會舊版：全年薪資 × 費率）',
    basic: { person: 20, accident: 100, aggregate: 200 },
    classes: [
      { code: 'A', name: '甲類', rate: 0.004, desc: '內勤、行政、事務人員' },
      { code: 'B', name: '乙類', rate: 0.006, desc: '外勤、門市、一般技術人員' },
      { code: 'C', name: '丙類', rate: 0.008, desc: '工廠作業、司機、維修人員' },
      { code: 'D', name: '丁類', rate: null, desc: '高危險作業，個案核保' },
    ],
    limit_mult: [[1, 1], [1.5, 1.45], [2, 1.85], [2.5, 2.2], [3, 2.5], [4, 3.05], [5, 3.5]],
    accident_mult: [[1, 1], [1.5, 1.32], [2, 1.52], [2.5, 1.65], [3, 1.8], [3.5, 1.96]],
    no_labor_pct: 0.5, // 未投保勞保加 50%
    min_wage: [['2026-01-01', 29500], ['2027-01-01', 30900]], // 每月最低工資（依起保日）；低於者提醒（部分工時可能合理）
    max_salary: 500000, // 月薪超過者提醒確認單位
    deductible: [[2500, 0], [5000, 0.05], [10000, 0.1]],
    min_premium: 500,
    uw: { max_aggregate: 20000, max_premium: 300000, max_staff: 300 },
  },
  EC: {
    note: '僱主補償契約責任保險（測試參數：每萬元保額年費率，依職業類別）',
    classes: [
      { code: '1', name: '第 1 類', per10k: 12 }, { code: '2', name: '第 2 類', per10k: 15 }, { code: '3', name: '第 3 類', per10k: 20 },
      { code: '4', name: '第 4 類', per10k: 28 }, { code: '5', name: '第 5 類', per10k: 40 }, { code: '6', name: '第 6 類', per10k: null },
    ],
    min_premium: 1000,
    uw: { max_person: 1000, max_premium: 300000, max_staff: 300 },
  },
  SHORT: {
    note: '短期費率（安達產物表 E 格式；各公司不同）',
    table: [[1, 0.25], [3, 0.4], [5, 0.55], [7, 0.7], [9, 0.8], [12, 1]],
  },
  LEGAL: {
    note: '法定最低保額（萬元）；縣市為 109 年彙整，上線前逐一核對現行自治條例',
    counties: [
      { county: '臺北市', area: 300, min: [600, 3000, 300, 6600] }, { county: '新北市', area: 300, min: [300, 1500, 200, 3400] },
      { county: '桃園市', area: 200, min: [600, 3000, 300, 6600] }, { county: '臺中市', area: 150, min: [300, 3000, 300, 4800] },
      { county: '臺南市', area: 300, min: [300, 1500, 300, 3600] }, { county: '高雄市', area: 300, min: [300, 1500, 200, 4800] },
      { county: '基隆市', area: 300, min: [300, 1500, 200, 3400] }, { county: '新竹市', area: 300, min: [600, 3000, 300, 6600] },
      { county: '新竹縣', area: 300, min: [200, 2000, 200, 3600] }, { county: '苗栗縣', area: 300, min: [200, 1000, 200, 2400] },
      { county: '彰化縣', area: 300, min: [600, 3000, 300, 6600] }, { county: '南投縣', area: 500, min: [300, 1500, 200, 3400] },
      { county: '雲林縣', area: 300, min: [200, 1000, 200, 2400] }, { county: '嘉義市', area: 300, min: [200, 1000, 200, 2400] },
      { county: '嘉義縣', area: 300, min: [200, 1000, 200, 2400] }, { county: '屏東縣', area: 500, min: [300, 1500, 200, 3400] },
      { county: '宜蘭縣', area: 300, min: [300, 3000, 300, 4800] }, { county: '花蓮縣', area: 300, min: [300, 1500, 200, 2400] },
      { county: '臺東縣', area: 300, min: [300, 2000, 300, 2400] }, { county: '澎湖縣', area: 300, min: [300, 1500, 300, 3600] },
      { county: '金門縣', area: 300, min: [200, 1000, 200, 2400] }, { county: '連江縣', area: 300, min: [200, 1000, 200, 2400] },
    ],
    industries: {
      HOTEL: { name: '旅館業管理規則', min: [300, 1500, 200, 3400] },
      GAME: { name: '電子遊戲場業投保公共意外責任保險辦法', min: [200, 1000, 200, 2400] },
      TOUR: { name: '觀光遊樂業管理規則（待核對原文）', min: [300, 3000, 200, 6400] },
      FACTORY_DG: { name: '工廠危險物品投保公共意外責任保險辦法', min: [600, 3000, 600, 7200] },
      OIL: { name: '石油業者最低保險金額表（每事故含財損）', min: [400, 1200, 0, 2400] },
    },
  },
};

// ═════════ 工具 ═════════
const r0 = (n) => Math.round(n);
const r4 = (n) => Math.round(n * 10000) / 10000;
/** 倍數表：取「不小於 x」的最近一級（保守往上取）；超過表格最大倍數 → null */
function stepUp(table, x) {
  for (const [k, f] of table) if (x <= k + 1e-9) return f;
  return null;
}
/** 級距表 [[上限, 係數], …, [null, 係數]]：v ≤ 上限取該級 */
function band(table, v) {
  for (const [max, f] of table) if (max === null || v <= max) return f;
  return null;
}
function days(from, to) {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
}
/** 短期係數：期間月數（30 天一個月，無條件進位）查表；一年（含）以上 1 */
function shortFactor(params, from, to) {
  const d = days(from, to);
  if (d >= 365) return { factor: 1, days: d, months: 12 };
  const m = Math.max(1, Math.ceil(d / 30));
  return { factor: stepUp(params.SHORT.table, m) ?? 1, days: d, months: m };
}

/** 共通欄位檢查（保險期間、保額） */
function checkCommon(input, needProperty) {
  const errors = [];
  const { period_from: from, period_to: to } = input;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(from || '')) || !/^\d{4}-\d{2}-\d{2}$/.test(String(to || ''))) errors.push('請輸入保險期間');
  else if (days(from, to) <= 0) errors.push('保險期間迄日要晚於起日');
  else if (days(from, to) > 366) errors.push('保險期間最長一年');
  const L = input.limits || {};
  const n = (k) => Number(L[k]);
  for (const k of ['person', 'accident', 'aggregate', ...(needProperty ? ['property'] : [])]) {
    if (!(n(k) > 0)) errors.push('請輸入各項保險金額（萬元）');
  }
  if (!errors.length) {
    if (n('person') > n('accident')) errors.push('每一個人體傷保額不可大於每一事故體傷保額');
    if (n('accident') > n('aggregate')) errors.push('每一事故體傷保額不可大於保險期間最高賠償金額');
    if (needProperty && n('property') > n('aggregate')) errors.push('財損保額不可大於保險期間最高賠償金額');
  }
  return [...new Set(errors)];
}

/** 保額係數：等比例倍數 × 每一事故再提高倍數 */
function limitFactor(p, limits, withProperty) {
  const mp = Number(limits.person) / p.basic.person;
  const fb = stepUp(p.limit_mult, Math.max(1, mp));
  const base = Math.max(1, mp);
  const ma = Math.max(1, Number(limits.accident) / (p.basic.accident * base),
    withProperty && p.basic.property ? Number(limits.property) / (p.basic.property * base) : 1);
  const fa = stepUp(p.accident_mult, ma);
  return { mp: r4(mp), ma: r4(ma), fb, fa, factor: fb === null || fa === null ? null : r4(fb * fa) };
}
function deductibleDiscount(p, ded) {
  const row = p.deductible.find(([amt]) => amt === Number(ded));
  return row ? row[1] : null;
}

/** 法定最低保額：各處所適用的縣市自治條例（面積達門檻、屬消費場所）與行業中央法規，逐項取高者 */
function legalMinimum(params, sites, industryOf) {
  const L = params.LEGAL;
  const req = [0, 0, 0, 0];
  const basis = [];
  for (const s of sites) {
    const ind = industryOf(s.industry);
    const c = L.counties.find((x) => x.county === s.county);
    if (c && ind && ind.consumer && Number(s.area) >= c.area) {
      c.min.forEach((v, i) => { req[i] = Math.max(req[i], v); });
      basis.push(`${s.county}消費場所（${c.area}㎡以上）`);
    }
    if (ind && ind.legal && L.industries[ind.legal]) {
      L.industries[ind.legal].min.forEach((v, i) => { req[i] = Math.max(req[i], v); });
      basis.push(L.industries[ind.legal].name);
    }
  }
  return { min: { person: req[0], accident: req[1], property: req[2], aggregate: req[3] }, basis: [...new Set(basis)] };
}

function legalCheck(limits, legal) {
  const label = { person: '每一個人體傷', accident: '每一事故體傷', property: '每一事故財損', aggregate: '保險期間最高賠償' };
  return Object.keys(label).filter((k) => legal.min[k] && Number(limits[k] || 0) < legal.min[k])
    .map((k) => `${label[k]}保額 ${Number(limits[k] || 0)} 萬元低於法定最低 ${legal.min[k]} 萬元（${legal.basis.join('、')}）`);
}

function result(base) {
  return { premium: null, lines: [], units: [], riders: [], errors: [], warnings: [], uw: [], legal: null, ...base };
}

function dupNames(staff, out) {
  const cnt = {};
  staff.forEach((s) => { const k = String(s.name || '').trim(); if (k) cnt[k] = (cnt[k] || 0) + 1; });
  const d = Object.keys(cnt).filter((k) => cnt[k] > 1);
  if (d.length) out.warnings.push(`名冊有同名員工：${d.slice(0, 5).join('、')}，請確認是否重複`);
}
/** 附加條款適用條件；回傳不適用原因或 null（畫面也用同一規則） */
function riderIneligible(def, sites, industryOf) {
  const e = def.eligible;
  if (!e) return null;
  if (e.flag) return sites.some((s) => (industryOf(s.industry) || {})[e.flag]) ? null : e.text;
  if (e.field && e.equals) return sites.some((s) => s[e.field] === e.equals) ? null : e.text;
  if (e.field) return sites.some((s) => Number(s[e.field]) > 0) ? null : e.text;
  return null;
}

// ═════════ 公共意外責任保險（處所型 A） ═════════
function calcPL(input, params) {
  const p = params.PL;
  const out = result({ group: 'PL' });
  out.errors.push(...checkCommon(input, true));
  const sites = Array.isArray(input.sites) ? input.sites : [];
  if (!sites.length) out.errors.push('請至少輸入一個營業處所');
  const industryOf = (code) => p.industries.find((x) => x.code === code);
  sites.forEach((s, i) => {
    const n = i + 1;
    if (!industryOf(s.industry)) out.errors.push(`處所 ${n}：請選擇行業`);
    if (!(Number(s.area) > 0)) out.errors.push(`處所 ${n}：請輸入面積（㎡）`);
    if (!s.county) out.errors.push(`處所 ${n}：請選擇縣市`);
    for (const [k, t] of [['staff', '員工數'], ['turnover', '年營業額'], ['parking', '車位數'], ['pools', '泳池數'], ['signs', '招牌數']]) {
      const v = s[k];
      if (v !== undefined && v !== null && v !== '' && !(Number.isInteger(Number(v)) && Number(v) >= 0)) out.errors.push(`處所 ${n}：${t}要是 0 以上的整數`);
    }
    if (s.tenure && !['自有', '承租'].includes(s.tenure)) out.errors.push(`處所 ${n}：使用情形為自有或承租`);
  });
  // 附加條款：不適用、重複
  const chosen0 = Array.isArray(input.riders) ? input.riders : [];
  const seen = new Set();
  for (const c of chosen0) {
    const def = p.riders.find((x) => x.code === c.code);
    if (!def) continue;
    if (seen.has(c.code)) out.errors.push(`${def.name}重複`);
    seen.add(c.code);
    const why = riderIneligible(def, sites, industryOf);
    if (why) out.errors.push(`${def.name}：不適用（${why}）`);
  }
  const dd = deductibleDiscount(p, input.deductible);
  if (dd === null) out.errors.push('自負額請從清單選擇');
  if (out.errors.length) return out;

  const lf = limitFactor(p, input.limits, true);
  if (lf.factor === null) out.uw.push(`保額倍數超過費率表範圍（每人 ${lf.mp} 倍、每事故 ${lf.ma} 倍）`);
  const sf = shortFactor(params, input.period_from, input.period_to);
  out.legal = legalMinimum(params, sites, industryOf);
  out.errors.push(...legalCheck(input.limits, out.legal));

  let sum = 0;
  let priced = lf.factor !== null;
  for (const [i, s] of sites.entries()) {
    const ind = industryOf(s.industry);
    const cls = p.classes.find((c) => c.code === ind.cls);
    const u = { no: i + 1, name: s.name || `處所 ${i + 1}`, industry: ind.name, cls: cls.name, base: cls.base };
    if (ind.uw) out.uw.push(`處所 ${u.no}：${ind.name}屬個案核保行業`);
    if (cls.base === null) { out.uw.push(`處所 ${u.no}：${cls.name}無基本保費，個案核保`); priced = false; out.units.push(u); continue; }
    const fArea = band(p.area, Number(s.area));
    if (fArea === null) { out.uw.push(`處所 ${u.no}：面積 ${s.area}㎡ 超過費率級距`); priced = false; out.units.push(u); continue; }
    const fStaff = band(p.staff, Number(s.staff) || 0);
    const fTurn = band(p.turnover, Number(s.turnover) || 0);
    const fire = (s.sprinkler ? p.fire.sprinkler : 0) + (s.alarm ? p.fire.alarm : 0) + (s.deficient ? p.fire.deficient : 0);
    const rawAdj = ind.f * fArea * fStaff * fTurn * (1 + fire);
    const adj = Math.min(p.adj_max, Math.max(p.adj_min, rawAdj));
    Object.assign(u, { f_industry: ind.f, f_area: fArea, f_staff: fStaff, f_turnover: fTurn, f_fire: r4(1 + fire), adj: r4(adj), adj_capped: adj !== rawAdj });
    if (lf.factor !== null) {
      u.premium = r0(cls.base * lf.factor * adj * (1 - dd));
      sum += u.premium;
    }
    out.units.push(u);
  }
  const main = priced ? r0(sum * sf.factor) : null;
  // 附加條款
  const chosen = Array.isArray(input.riders) ? input.riders : [];
  let riderSum = 0;
  for (const c of chosen) {
    const def = p.riders.find((x) => x.code === c.code);
    if (!def) { out.errors.push(`附加條款 ${c.code} 不存在`); continue; }
    let amt = null;
    if (def.calc === 'pct') amt = main === null ? null : r0(main * def.rate);
    else if (def.calc === 'per') {
      const qty = sites.reduce((t, s) => t + (Number(s[def.field]) || 0), 0);
      if (!qty && !def.eligible) out.errors.push(`${def.name}：請在處所輸入${def.unit}數`);
      amt = r0(qty * def.rate * sf.factor);
    } else if (def.calc === 'limit') {
      const lim = Number(c.limit);
      if (!(lim > 0)) out.errors.push(`${def.name}：請輸入${def.limit_label}`);
      else if (lim > (def.sanity_limit || 1000000)) out.errors.push(`${def.name}：保額 ${lim} 萬元（${(lim / 10000).toLocaleString()} 億元）不合理，保額以「萬元」為單位，請確認`);
      else if (def.max_limit && lim > def.max_limit) out.uw.push(`${def.name}：保額 ${lim} 萬元超過自動報價上限 ${def.max_limit} 萬元`);
      amt = lim > 0 && lim <= (def.sanity_limit || 1000000) ? r0(lim * 10000 * def.rate * sf.factor) : null;
    } else amt = r0(def.rate * sf.factor);
    out.riders.push({ code: def.code, name: def.name, premium: amt, limit: c.limit ?? null });
    if (amt !== null) riderSum += amt;
  }
  // 有泳池、停車位、招牌、承租卻沒加保對應附加條款 → 提醒
  for (const def of p.riders) {
    if (def.code === 'FOOD' || !def.eligible || chosen.some((c) => c.code === def.code)) continue;
    if (!riderIneligible(def, sites, industryOf) && def.eligible.field) out.warnings.push(`有${def.eligible.what || def.unit}，可考慮加保${def.name}`);
  }
  if (sites.some((s) => industryOf(s.industry).food) && !chosen.some((c) => c.code === 'FOOD')) out.warnings.push('餐飲業建議加保食品中毒責任附加條款（部分縣市規定須併保）');
  finish(out, p, { main, riderSum, sf, lf, dd, limits: input.limits });
  return out;
}

// ═════════ 電梯意外責任保險（處所型 A，逐部計費） ═════════
function calcEL(input, params) {
  const p = params.EL;
  const out = result({ group: 'EL' });
  out.errors.push(...checkCommon(input, true));
  const units = Array.isArray(input.elevators) ? input.elevators : [];
  if (!units.length) out.errors.push('請至少輸入一部電梯');
  units.forEach((e, i) => {
    if (!p.classes.find((c) => c.code === e.usage)) out.errors.push(`電梯 ${i + 1}：請選擇用途類別`);
    if (!(Number(e.floors) > 0)) out.errors.push(`電梯 ${i + 1}：請輸入服務樓層數`);
    if (!(Number(e.capacity) > 0)) out.errors.push(`電梯 ${i + 1}：請輸入載客人數`);
    else if (Number(e.capacity) > 100) out.errors.push(`電梯 ${i + 1}：載客人數 ${e.capacity} 不合理`);
    if (Number(e.floors) > 200) out.errors.push(`電梯 ${i + 1}：服務樓層數 ${e.floors} 不合理`);
  });
  const dd = deductibleDiscount(p, input.deductible);
  if (dd === null) out.errors.push('自負額請從清單選擇');
  if (out.errors.length) return out;
  if (units.length > p.uw.max_units) out.uw.push(`電梯 ${units.length} 部超過 ${p.uw.max_units} 部`);
  const lf = limitFactor(p, input.limits, true);
  if (lf.factor === null) out.uw.push(`保額倍數超過費率表範圍（每人 ${lf.mp} 倍、每事故 ${lf.ma} 倍）`);
  const sf = shortFactor(params, input.period_from, input.period_to);
  let sum = 0;
  for (const [i, e] of units.entries()) {
    const cls = p.classes.find((c) => c.code === e.usage);
    const floors = Number(e.floors), cap = Number(e.capacity);
    const fFloor = floors > p.floor_free ? Math.ceil((floors - p.floor_free) / p.floor_step) * p.floor_pct : 0;
    const fCap = cap > p.cap_free ? p.cap_pct : 0;
    const u = { no: i + 1, name: e.name || `電梯 ${i + 1}`, cls: `${cls.name}（${cls.desc}）`, base: cls.base, f_floor: r4(1 + fFloor), f_cap: r4(1 + fCap) };
    if (lf.factor !== null) {
      u.premium = r0(cls.base * (1 + fFloor + fCap) * lf.factor * (1 - dd));
      sum += u.premium;
    }
    out.units.push(u);
  }
  const main = lf.factor !== null ? r0(sum * sf.factor) : null;
  finish(out, p, { main, riderSum: 0, sf, lf, dd, limits: input.limits });
  return out;
}

// ═════════ 僱主意外責任保險（人員名冊型 B：薪資 × 費率） ═════════
function calcEM(input, params) {
  const p = params.EM;
  const out = result({ group: 'EM' });
  out.errors.push(...checkCommon(input, false));
  const staff = Array.isArray(input.staff) ? input.staff : [];
  if (!staff.length) out.errors.push('請輸入員工名冊');
  staff.forEach((s, i) => {
    if (!String(s.name || '').trim()) out.errors.push(`第 ${i + 1} 位：請輸入姓名`);
    if (!p.classes.find((c) => c.code === s.cls)) out.errors.push(`第 ${i + 1} 位：請選擇職業類別`);
    if (!(Number(s.salary) > 0)) out.errors.push(`第 ${i + 1} 位：請輸入月薪`);
  });
  const dd = deductibleDiscount(p, input.deductible);
  if (dd === null) out.errors.push('自負額請從清單選擇');
  if (out.errors.length > 10) out.errors.splice(10, out.errors.length, `…共 ${out.errors.length} 項錯誤`);
  if (out.errors.length) return out;
  if (staff.length > p.uw.max_staff) out.uw.push(`員工 ${staff.length} 人超過 ${p.uw.max_staff} 人`);
  const lf = limitFactor(p, input.limits, false);
  if (lf.factor === null) out.uw.push(`保額倍數超過費率表範圍（每人 ${lf.mp} 倍、每事故 ${lf.ma} 倍）`);
  const sf = shortFactor(params, input.period_from, input.period_to);
  const months = sf.months; // 依保險期間月數計薪資（不再另乘短期係數）
  let sum = 0, priced = lf.factor !== null;
  for (const [i, s] of staff.entries()) {
    const cls = p.classes.find((c) => c.code === s.cls);
    const u = { no: i + 1, name: s.name, job: s.job || '', cls: cls.name, salary: Number(s.salary), months, rate: cls.rate, labor: s.labor !== false };
    if (cls.rate === null) { out.uw.push(`第 ${u.no} 位（${s.name}）：${cls.name}個案核保`); priced = false; out.units.push(u); continue; }
    if (lf.factor !== null) {
      u.premium = r0(u.salary * months * cls.rate * lf.factor * (u.labor ? 1 : 1 + p.no_labor_pct) * (1 - dd));
      sum += u.premium;
    }
    out.units.push(u);
  }
  if (staff.some((s) => s.labor === false)) out.warnings.push(`有員工未投保勞保，保費加收 ${p.no_labor_pct * 100}%`);
  const mw = (p.min_wage || []).filter(([d]) => d <= String(input.period_from)).pop();
  if (mw) {
    const low = staff.filter((s) => Number(s.salary) < mw[1]);
    if (low.length) out.warnings.push(`${low.length} 位月薪低於最低工資 ${mw[1]} 元（${low.slice(0, 3).map((s) => s.name).join('、')}${low.length > 3 ? '…' : ''}），部分工時以外請確認`);
  }
  const high = staff.filter((s) => p.max_salary && Number(s.salary) > p.max_salary);
  if (high.length) out.warnings.push(`${high.length} 位月薪超過 ${p.max_salary} 元，請確認是否為月薪、單位為元`);
  dupNames(staff, out);
  finish(out, p, { main: priced ? sum : null, riderSum: 0, sf: { ...sf, factor: 1, note: `薪資以 ${months} 個月計` }, lf, dd, limits: input.limits });
  return out;
}

// ═════════ 僱主補償契約責任保險（人員名冊型 B：每人保額 × 職業類別費率） ═════════
function calcEC(input, params) {
  const p = params.EC;
  const out = result({ group: 'EC' });
  const errs = checkCommon({ ...input, limits: { person: 1, accident: 1, aggregate: 1 } }, false);
  out.errors.push(...errs);
  const staff = Array.isArray(input.staff) ? input.staff : [];
  if (!staff.length) out.errors.push('請輸入員工名冊');
  staff.forEach((s, i) => {
    if (!String(s.name || '').trim()) out.errors.push(`第 ${i + 1} 位：請輸入姓名`);
    if (!p.classes.find((c) => c.code === String(s.cls))) out.errors.push(`第 ${i + 1} 位：請選擇職業類別 1～6`);
    if (!(Number(s.limit) > 0)) out.errors.push(`第 ${i + 1} 位：請輸入個人保額（萬元）`);
    else if (Number(s.limit) > 100000) out.errors.push(`第 ${i + 1} 位：保額 ${s.limit} 萬元不合理，保額以「萬元」為單位`);
  });
  if (out.errors.length > 10) out.errors.splice(10, out.errors.length, `…共 ${out.errors.length} 項錯誤`);
  dupNames(staff, out);
  if (out.errors.length) return out;
  if (staff.length > p.uw.max_staff) out.uw.push(`員工 ${staff.length} 人超過 ${p.uw.max_staff} 人`);
  const sf = shortFactor(params, input.period_from, input.period_to);
  let sum = 0, priced = true;
  for (const [i, s] of staff.entries()) {
    const cls = p.classes.find((c) => c.code === String(s.cls));
    const u = { no: i + 1, name: s.name, job: s.job || '', cls: cls.name, limit: Number(s.limit), per10k: cls.per10k };
    if (u.limit > p.uw.max_person) out.uw.push(`第 ${u.no} 位（${s.name}）保額 ${u.limit} 萬元超過 ${p.uw.max_person} 萬元`);
    if (cls.per10k === null) { out.uw.push(`第 ${u.no} 位（${s.name}）：${cls.name}個案核保`); priced = false; out.units.push(u); continue; }
    u.premium = r0(u.limit * cls.per10k);
    sum += u.premium;
    out.units.push(u);
  }
  const main = priced ? r0(sum * sf.factor) : null;
  const total = staff.reduce((t, s) => t + Number(s.limit), 0);
  finish(out, p, { main, riderSum: 0, sf, lf: null, dd: 0, limits: { aggregate: total } });
  return out;
}

/** 最低保費、核保條件、計算說明 */
function finish(out, p, { main, riderSum, sf, lf, dd, limits }) {
  if (main === null) {
    out.uw.push('需核保人員報價');
    out.premium = null;
  } else {
    const minApplied = main < p.min_premium;
    out.main_premium = Math.max(main, p.min_premium);
    out.rider_premium = riderSum;
    out.premium = out.main_premium + riderSum;
    out.lines.push({ label: '主保險保費', value: main });
    if (minApplied) out.lines.push({ label: `最低保費 ${p.min_premium} 元`, value: out.main_premium });
    if (riderSum) out.lines.push({ label: '附加條款保費', value: riderSum });
    out.lines.push({ label: '應收保費', value: out.premium, total: true });
    if (p.uw && p.uw.max_premium && out.premium > p.uw.max_premium) out.uw.push(`保費 ${out.premium} 元超過自動報價上限 ${p.uw.max_premium} 元`);
  }
  if (p.uw && p.uw.max_aggregate && Number(limits.aggregate) > p.uw.max_aggregate) out.uw.push(`保險期間最高賠償金額 ${limits.aggregate} 萬元超過 ${p.uw.max_aggregate} 萬元`);
  out.factors = {
    short: sf.factor, short_note: sf.note || (sf.factor === 1 ? '一年期' : `短期 ${sf.months} 個月（${sf.days} 天）`),
    limit: lf ? lf.factor : null, limit_mp: lf ? lf.mp : null, limit_ma: lf ? lf.ma : null, deductible_discount: dd,
  };
  out.uw = [...new Set(out.uw)];
}

const ENGINES = { PL: calcPL, EL: calcEL, EM: calcEM, EC: calcEC };
// 第二批（樣板 B 超額、C～G）：參數驅動的通用引擎
const G2 = require('./rating2');
Object.assign(DEFAULT_PARAMS, G2.GEN_PARAMS);
for (const g of Object.keys(G2.GEN_PARAMS)) ENGINES[g] = (input, params) => G2.calcGeneric(g, input, params, result);

/** 計價入口：group＝商品的費率群組；params＝{ PL, EL, EM, EC, SHORT, LEGAL } */
function calc(group, input, params = DEFAULT_PARAMS) {
  const f = ENGINES[group];
  if (!f) return result({ group, errors: [`費率群組 ${group} 尚未提供自動計價`] });
  const out = f(input || {}, params);
  out.status = out.errors.length ? '需修正' : out.uw.length ? '需核保' : '可投保';
  return out;
}

module.exports = { DEFAULT_PARAMS, GENERIC: Object.keys(G2.GEN_PARAMS), paramsFor: G2.paramsFor, validateGeneric: G2.validateParams, LIMIT_LABEL: G2.LIMIT_LABEL, riderIneligible, calc, stepUp, band, shortFactor, legalMinimum, limitFactor };
