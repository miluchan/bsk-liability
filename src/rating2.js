/**
 * 商業責任保險 計價引擎（第二批：樣板 B 超額、C 營業額、D 工程合約、E 專業人員、F 行程人數、G 個案核保）
 *
 * 參數驅動：每個費率群組的參數同時定義
 *   - 畫面：form（投保資料欄位）、rows（明細表）、limit_keys（保額項目）、claims_made（索賠基礎制＋追溯日）
 *   - 計價：rater（基本保費算法）、ilf（保額係數）、period（期間計費方式）、min_premium、deductible
 *   - 檢核：legal（法定最低保額）、uw（送核保門檻）、always_uw（一律送核保）
 * 新增同型商品只要新增參數群組，不用改畫面。
 *
 * ⚠ 所有費率數字都是「測試參數」，上線前要換成精算核定的費率。
 *
 * 應收保費 = max(最低保費, 基本保費 × 保額係數 × (1 − 自負額減費) × 期間係數)
 */

const r0 = (n) => Math.round(n);
const r4 = (n) => Math.round(n * 10000) / 10000;
function stepUp(table, x) { for (const [k, f] of table) if (x <= k + 1e-9) return f; return null; }
function band(table, v) { for (const [max, f] of table) if (max === null || v <= max) return f; return null; }
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const isoOk = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && Number.isFinite(Date.parse(s));
const yes = (v) => v === true || /^(是|有|Y|YES|1|true)$/i.test(String(v ?? '').trim());

const LIMIT_LABEL = {
  person: '每一個人體傷', accident: '每一事故體傷', property: '每一事故財損', aggregate: '保險期間最高賠償',
  claim: '每一賠償請求', death: '每人意外死亡', medical: '每人醫療費用', family: '家屬善後費用',
  serious: '每人重傷', other: '每人其他傷害',
};

// ───────── 共用選項 ─────────
const YN = 'check';
const DED = [[0, 0], [10000, 0.05], [50000, 0.1], [100000, 0.15]];
const ILF_STD = [[0.5, 0.65], [1, 1], [1.5, 1.3], [2, 1.55], [3, 1.95], [5, 2.6], [10, 3.8]];
const ILF_PRO = [[0.5, 0.7], [1, 1], [2, 1.5], [3, 1.85], [5, 2.4], [10, 3.4]];

const GEN_PARAMS = {
  // ═════════ B 人員名冊型：超額僱主 ═════════
  XE: {
    note: '超額僱主意外責任保險（測試參數）：Σ 職類人數 × 每人費率 × 超額保額係數',
    rater: 'perHead', limit_keys: ['accident', 'aggregate'], basic: { accident: 1000, aggregate: 2000 },
    limit_labels: { accident: '超額層每一事故', aggregate: '超額層保險期間最高' },
    ilf_key: 'accident', ilf: ILF_STD, period: 'short', min_premium: 3000, deductible: null,
    form: [
      { k: 'primary_insurer', label: '基礎層保險公司', type: 'text', req: true },
      { k: 'primary_policy', label: '基礎層保單號碼', type: 'text' },
      { k: 'primary_accident', label: '基礎層每一事故保額（萬）', type: 'num', req: true, min: 1 },
      { k: 'primary_ok', label: '基礎層（僱主意外）保單有效', type: YN, req: true },
    ],
    rows: { label: '人數明細', min: 1, cols: [
      { k: 'cls', label: '職業類別', type: 'select', options: [['A', 'A 內勤'], ['B', 'B 外勤、門市、技術'], ['C', 'C 工廠、司機、維修'], ['D', 'D 高危險']], req: true },
      { k: 'count', label: '人數', type: 'int', req: true, min: 1 },
    ] },
    rates: { A: 120, B: 200, C: 320, D: null },
    min_primary: 100,
    uw: { max_premium: 300000 },
  },

  // ═════════ C 營業額型 ═════════
  PR: {
    note: '產品責任保險（測試參數）：Σ 產品（國內銷售額 + 外銷 × 1.5）× 每萬元費率 × 保額係數；預估銷售額預收，期滿申報多退少補',
    rater: 'sales', limit_keys: ['person', 'accident', 'property', 'aggregate'], basic: { person: 100, accident: 400, property: 100, aggregate: 1000 },
    ilf_key: 'aggregate', ilf: ILF_STD, period: 'short', min_premium: 3000, deductible: [[0, 0], [10000, 0.05], [30000, 0.1], [50000, 0.15]],
    claims_made: true,
    form: [
      { k: 'region', label: '銷售地區', type: 'select', options: [['TW', '僅國內'], ['EX', '含外銷（不含美加）'], ['US', '含美國、加拿大']], req: true },
      { k: 'last_sales', label: '前一年實際銷售額（萬）', type: 'num', min: 0 },
      { k: 'recall', label: '近 3 年曾有產品召回', type: YN },
    ],
    rows: { label: '產品明細', min: 1, cols: [
      { k: 'name', label: '產品名稱', type: 'text', req: true },
      { k: 'cls', label: '產品類別', type: 'select', req: true, options: [['1', '1 一般消費品'], ['2', '2 食品飲料'], ['3', '3 電器、機械'], ['4', '4 化學品、醫療器材'], ['5', '5 高風險（汽機車零件、嬰幼兒、藥品）']] },
      { k: 'domestic', label: '預估國內銷售額（萬）', type: 'num', min: 0 },
      { k: 'export', label: '預估外銷銷售額（萬）', type: 'num', min: 0 },
    ] },
    rates: { 1: 6, 2: 10, 3: 12, 4: 20, 5: null }, export_mult: 1.5,
    legal: [{ when: { rows: 'cls', eq: '2' }, min: { person: 100, accident: 400, aggregate: 1000 }, name: '食品業者投保產品責任保險' }],
    deposit_note: '依預估銷售額預收，期滿 30 日內申報實際銷售額，多退少補',
    uw: { max_premium: 300000, max_sales: 500000 },
  },
  PO: {
    note: '意外污染責任保險（測試參數）：風險等級基本保費 × 面積係數 × 臨水加費 × 保額係數',
    rater: 'pollution', limit_keys: ['accident', 'aggregate'], basic: { accident: 500, aggregate: 1000 },
    limit_labels: { accident: '每一事故（體傷、財損及清除費用）' },
    ilf_key: 'accident', ilf: ILF_STD, period: 'short', min_premium: 5000, deductible: [[50000, 0], [100000, 0.05], [300000, 0.1]],
    form: [
      { k: 'risk', label: '污染風險等級', type: 'select', req: true, options: [['1', '1 低（倉儲、辦公、一般零售）'], ['2', '2 中（一般製造、食品加工）'], ['3', '3 高（化學、電鍍、印染）'], ['4', '4 極高（廢棄物處理、石化）']] },
      { k: 'area', label: '廠區面積（㎡）', type: 'num', req: true, min: 1 },
      { k: 'water', label: '鄰近河川、海岸或水源保護區', type: YN },
      { k: 'incident', label: '近 5 年曾發生污染事故', type: YN },
      { k: 'permit', label: '領有環保許可（排放、廢棄物）', type: YN },
    ],
    rates: { 1: 6000, 2: 12000, 3: 30000, 4: null },
    area: [[1000, 1], [5000, 1.3], [20000, 1.6], [null, null]], water_pct: 0.25,
    uw: { max_premium: 300000 },
  },

  // ═════════ D 工程合約型 ═════════
  CA: {
    note: '營繕承包人意外責任保險（測試參數）：工程合約金額 × 每萬元費率（依金額級距）× 加減費 × 工期係數 × 保額係數',
    rater: 'contract', limit_keys: ['person', 'accident', 'property', 'aggregate'], basic: { person: 100, accident: 400, property: 200, aggregate: 2000 },
    ilf_key: 'accident', ilf: ILF_STD, period: 'duration', max_days: 1096,
    duration: [[6, 0.8], [12, 1], [18, 1.3], [24, 1.6], [36, 2.2]], min_premium: 5000, deductible: [[10000, 0], [50000, 0.05], [100000, 0.1]],
    form: [
      { k: 'project', label: '工程名稱', type: 'text', req: true },
      { k: 'location', label: '施工地點', type: 'text', req: true },
      { k: 'owner', label: '定作人（業主）', type: 'text', req: true },
      { k: 'contract', label: '工程合約總價（萬）', type: 'num', req: true, min: 1 },
      { k: 'floors', label: '地上樓層數', type: 'int', min: 0 },
      { k: 'basement', label: '地下開挖層數', type: 'int', min: 0 },
      { k: 'explosive', label: '使用爆炸物', type: YN },
      { k: 'adjacent', label: '毗鄰既有建物（10 公尺內）', type: YN },
    ],
    contract_rate: [[5000, 12], [20000, 9], [100000, 7], [null, null]],
    surcharge: { floors: [[15, 0], [30, 0.15], [null, null]], basement: [[2, 0], [4, 0.2], [null, null]], explosive: 0.5, adjacent: 0.1 },
    uw: { max_premium: 500000 },
  },
  AE: {
    note: '建築師、技師及消防師（士）專業責任保險（測試參數）：設計監造服務費 × 服務範圍費率 × 專業別係數 × 保額係數；逐案投保',
    rater: 'fee', limit_keys: ['claim', 'aggregate'], basic: { claim: 500, aggregate: 1000 },
    ilf_key: 'claim', ilf: ILF_PRO, period: 'none', period_note: '逐案（整期）', max_days: 1826, min_premium: 3000, deductible: DED,
    claims_made: true,
    form: [
      { k: 'profession', label: '專業別', type: 'select', req: true, options: [['ARC', '建築師'], ['CIV', '土木、結構技師'], ['ELE', '電機、冷凍空調技師'], ['FIR', '消防設備師（士）'], ['OTH', '其他技師']] },
      { k: 'scope', label: '服務範圍', type: 'select', req: true, options: [['D', '設計'], ['S', '監造'], ['DS', '設計及監造']] },
      { k: 'project', label: '委託案名稱', type: 'text', req: true },
      { k: 'client', label: '委託機關（業主）', type: 'text' },
      { k: 'fee', label: '服務費（萬）', type: 'num', req: true, min: 1 },
    ],
    scope_rate: { D: 0.02, S: 0.015, DS: 0.03 }, prof_factor: { ARC: 1, CIV: 1.2, ELE: 0.9, FIR: 0.9, OTH: 1 },
    uw: { max_premium: 300000, max_fee: 50000 },
  },

  // ═════════ E 專業人員型 ═════════
  MD: {
    note: '醫師業務責任保險（測試參數）：Σ 每位醫師依科別費率 × 保額係數',
    rater: 'perRow', limit_keys: ['claim', 'aggregate'], basic: { claim: 200, aggregate: 600 },
    ilf_key: 'claim', ilf: ILF_PRO, period: 'short', min_premium: 3000, deductible: DED, claims_made: true,
    form: [
      { k: 'facility', label: '醫療機構名稱', type: 'text', req: true },
      { k: 'kind', label: '機構類別', type: 'select', req: true, options: [['C', '診所'], ['H', '醫院']] },
    ],
    rows: { label: '醫師名冊', min: 1, cols: [
      { k: 'name', label: '姓名', type: 'text', req: true },
      { k: 'license', label: '證書字號', type: 'text' },
      { k: 'dept', label: '科別', type: 'select', req: true, options: [['1', '1 家醫、內科、精神科'], ['2', '2 小兒、眼、耳鼻喉、皮膚'], ['3', '3 骨科、急診、復健'], ['4', '4 外科、麻醉、神經外科'], ['5', '5 婦產、整形外科'], ['6', '6 醫美侵入性療程']] },
    ] },
    row_key: 'dept', rates: { 1: 6000, 2: 8000, 3: 12000, 4: 18000, 5: 26000, 6: null }, kind_factor: { C: 1, H: 1.1 },
    uw: { max_premium: 300000 },
  },
  CP: {
    note: '會計師責任保險（測試參數）：基數 + 會計師人數 × 單價 + 助理 × 單價 + 其他員工 × 單價，× 保額係數',
    rater: 'firm', limit_keys: ['claim', 'aggregate'], basic: { claim: 300, aggregate: 900 },
    ilf_key: 'claim', ilf: ILF_PRO, period: 'short', min_premium: 5000, deductible: DED, claims_made: true,
    form: [
      { k: 'partners', label: '執業會計師人數', type: 'int', req: true, min: 1 },
      { k: 'assistants', label: '助理及高級職員人數', type: 'int', min: 0 },
      { k: 'staff', label: '其他員工人數', type: 'int', min: 0 },
      { k: 'revenue', label: '年營業收入（萬）', type: 'num', req: true, min: 0 },
      { k: 'listed_clients', label: '有簽證上市櫃公司', type: YN },
    ],
    firm: { base: 8000, partners: 6000, assistants: 2000, staff: 800 }, listed_pct: 0.3,
    uw: { max_premium: 300000, max_revenue: 50000 },
  },
  LW: {
    note: '律師責任保險（測試參數）：基數 + 律師人數 × 單價 + 助理 × 單價 + 其他員工 × 單價，× 保額係數',
    rater: 'firm', limit_keys: ['claim', 'aggregate'], basic: { claim: 300, aggregate: 900 },
    ilf_key: 'claim', ilf: ILF_PRO, period: 'short', min_premium: 4000, deductible: DED, claims_made: true,
    form: [
      { k: 'partners', label: '執業律師人數', type: 'int', req: true, min: 1 },
      { k: 'assistants', label: '助理及法務人員人數', type: 'int', min: 0 },
      { k: 'staff', label: '其他員工人數', type: 'int', min: 0 },
      { k: 'revenue', label: '年營業收入（萬）', type: 'num', req: true, min: 0 },
    ],
    firm: { base: 6000, partners: 5000, assistants: 2000, staff: 600 },
    uw: { max_premium: 300000, max_revenue: 30000 },
  },
  AG: {
    note: '保險代理人經紀人專業責任保險（測試參數）：年營業收入 × 費率 × 保額係數；單一總限額，法定最低依個人／公司與執照別',
    rater: 'revenue', limit_keys: ['aggregate'], basic: { aggregate: 200 }, limit_labels: { aggregate: '單一總限額' },
    ilf_key: 'aggregate', ilf: [[0.5, 0.7], [1, 1], [2, 1.6], [3, 2.1], [5, 3], [10, 4.5]], period: 'short', min_premium: 5000, deductible: DED, claims_made: true,
    form: [
      { k: 'org', label: '組織型態', type: 'select', req: true, options: [['P', '個人執業'], ['C', '公司']] },
      { k: 'revenue', label: '年營業收入（萬）', type: 'num', req: true, min: 0 },
      { k: 'dual', label: '同時領有人身及財產保險執照', type: YN },
      { k: 'reins', label: '兼營再保險經紀業務', type: YN },
    ],
    rate: 0.0002,
    legal: [{ when: { f: 'org', eq: 'P' }, min: { aggregate: 100 }, name: '繳存保證金及投保相關保險辦法（個人）', double: ['dual', 'reins'] },
      { when: { f: 'org', eq: 'C' }, min: { aggregate: 200 }, name: '繳存保證金及投保相關保險辦法（公司）', double: ['dual', 'reins'] }],
    uw: { max_premium: 300000 },
  },
  AD: {
    note: '保險公證人專業責任保險（測試參數）：年營業收入 × 費率 × 保額係數；單一總限額',
    rater: 'revenue', limit_keys: ['aggregate'], basic: { aggregate: 200 }, limit_labels: { aggregate: '單一總限額' },
    ilf_key: 'aggregate', ilf: [[0.5, 0.7], [1, 1], [2, 1.6], [3, 2.1], [5, 3], [10, 4.5]], period: 'short', min_premium: 5000, deductible: DED, claims_made: true,
    form: [
      { k: 'org', label: '組織型態', type: 'select', req: true, options: [['P', '個人執業'], ['C', '公司']] },
      { k: 'revenue', label: '年營業收入（萬）', type: 'num', req: true, min: 0 },
      { k: 'dual', label: '同時執行一般及海事公證', type: YN },
    ],
    rate: 0.0003,
    legal: [{ when: { f: 'org', eq: 'P' }, min: { aggregate: 100 }, name: '繳存保證金及投保相關保險辦法（個人）', double: ['dual'] },
      { when: { f: 'org', eq: 'C' }, min: { aggregate: 200 }, name: '繳存保證金及投保相關保險辦法（公司）', double: ['dual'] }],
    uw: { max_premium: 300000 },
  },

  // ═════════ F 行程人數型 ═════════
  TR: {
    note: '旅行業責任保險（測試參數）：人天數 × 每人每日費率 × 保額係數；年度預估者期滿依實際人天數結算',
    rater: 'trip', limit_keys: ['death', 'medical', 'family'], basic: { death: 250, medical: 10, family: 10 },
    ilf_key: 'death', ilf: [[1, 1], [1.2, 1.15], [1.6, 1.4], [2, 1.65]], period: 'none', min_premium: 1000, deductible: null,
    form: [
      { k: 'scope', label: '旅遊地區', type: 'select', req: true, options: [['D', '國內旅遊'], ['O', '國外旅遊']] },
      { k: 'mode', label: '投保方式', type: 'select', req: true, options: [['G', '單團'], ['Y', '年度預估']] },
      { k: 'person_days', label: '預估全年人天數', type: 'int', min: 1, req_if: { k: 'mode', eq: 'Y' } },
    ],
    rows: { label: '行程明細', min: 1, req_if: { k: 'mode', eq: 'G' }, cols: [
      { k: 'group', label: '團號', type: 'text', req: true },
      { k: 'depart', label: '出發日', type: 'date', req: true },
      { k: 'days', label: '天數', type: 'int', req: true, min: 1 },
      { k: 'persons', label: '人數（含隨團人員）', type: 'int', req: true, min: 1 },
    ] },
    day_rate: { D: 2, O: 4 },
    legal: [{ min: { death: 250, medical: 10 }, name: '旅行業管理規則第 53 條' },
      { when: { f: 'scope', eq: 'O' }, min: { family: 10 }, name: '旅行業管理規則第 53 條（國外）' },
      { when: { f: 'scope', eq: 'D' }, min: { family: 5 }, name: '旅行業管理規則第 53 條（國內）' }],
    max_limits: { death: 500, medical: 20 },
    uw: { max_premium: 300000 },
  },
  EV: {
    note: '活動事件公共意外責任保險（測試參數）：人數級距基本保費 × 室外、動態、易燃物加費 × 天數係數 × 保額係數',
    rater: 'event', limit_keys: ['person', 'accident', 'property', 'aggregate'], basic: { person: 300, accident: 1500, property: 200, aggregate: 3000 },
    ilf_key: 'accident', ilf: ILF_STD, period: 'none', period_note: '依活動天數', min_premium: 2000, deductible: [[2500, 0], [10000, 0.05], [50000, 0.1]],
    form: [
      { k: 'event', label: '活動名稱', type: 'text', req: true },
      { k: 'venue', label: '活動場地', type: 'text', req: true },
      { k: 'setting', label: '場地', type: 'select', req: true, options: [['IN', '室內'], ['OUT', '室外']] },
      { k: 'kind', label: '活動性質', type: 'select', req: true, options: [['S', '靜態（展覽、講座、會議）'], ['D', '動態（演唱會、運動、遊行）']] },
      { k: 'persons', label: '預估每日最高人數', type: 'int', req: true, min: 1 },
      { k: 'days', label: '活動天數', type: 'int', req: true, min: 1 },
      { k: 'flammable', label: '有易燃物（攤商用火、舞台特效）', type: YN },
      { k: 'fireworks', label: '施放煙火', type: YN },
    ],
    persons_base: [[500, 3000], [2000, 6000], [5000, 12000], [20000, 30000], [null, null]],
    factor: { OUT: 1.2, D: 1.3, flammable: 1.3 }, days_factor: [[1, 1], [2, 1.5], [3, 1.9], [5, 2.6], [10, 4], [null, null]],
    advice: [{ min_persons: 1000, min_accident: 3000, text: '金管會適足保額建議：千人以上活動每一事故體傷宜達 3,000 萬以上（建議性質）' }],
    uw: { max_premium: 300000 },
  },
  MR: {
    note: '大眾捷運系統旅客運送責任保險（測試參數）：全年旅客人次 × 每萬人次費率；預收預估全年保費 60%，期滿依實際人次多退少補；一律送核保',
    rater: 'passengers', limit_keys: ['person', 'accident', 'property', 'aggregate'], basic: { person: 250, accident: 25000, property: 200, aggregate: 50000 },
    ilf_key: 'aggregate', ilf: [[1, 1], [1.6, 1.4], [2, 1.65], [3, 2.1]], period: 'short', min_premium: 100000, deductible: null,
    form: [
      { k: 'operator', label: '捷運營運機構', type: 'text', req: true },
      { k: 'taipei', label: '臺北都會區捷運系統', type: YN },
      { k: 'passengers', label: '預估全年旅客人次（萬）', type: 'num', req: true, min: 1 },
      { k: 'lines', label: '營運路線數', type: 'int', min: 1 },
    ],
    per10k: 30, deposit_pct: 0.6, always_uw: '大眾捷運系統旅客運送責任保險一律個案核保',
    legal: [{ min: { accident: 25000, property: 200, aggregate: 50000, person: 250 }, name: '大眾捷運系統旅客運送責任保險投保金額辦法（每人金額待核對）' },
      { when: { f: 'taipei', eq: true }, min: { aggregate: 80000 }, name: '投保金額辦法（臺北都會區）' }],
  },
  RW: {
    note: '鐵路旅客運送責任保險（測試參數）：全年旅客人次 × 每萬人次費率；一律送核保',
    rater: 'passengers', limit_keys: ['death', 'serious', 'other', 'aggregate'], basic: { death: 250, serious: 140, other: 40, aggregate: 50000 },
    ilf_key: 'aggregate', ilf: [[1, 1], [2, 1.65], [3, 2.1]], period: 'short', min_premium: 100000, deductible: null,
    form: [
      { k: 'operator', label: '鐵路機構', type: 'text', req: true },
      { k: 'passengers', label: '預估全年旅客人次（萬）', type: 'num', req: true, min: 1 },
      { k: 'km', label: '營運里程（公里）', type: 'num', min: 0 },
    ],
    per10k: 25, always_uw: '鐵路旅客運送責任保險一律個案核保',
    legal: [{ min: { death: 250, serious: 140, other: 40 }, name: '鐵路機構行車與其他事故損害賠償及補助費發給辦法' }],
  },

  // ═════════ G 個案核保型：不自動出價，填問卷送核保 ═════════
  G: {
    note: '個案核保商品：填寫問卷與保額需求後送核保，由核保人員報價',
    rater: 'none', period: 'none', min_premium: 0, deductible: null, always_uw: '個案核保商品，送核保人員報價',
    common_form: [
      { k: 'loss', label: '近 5 年損失經驗（次數、金額）', type: 'text' },
      { k: 'prior', label: '前保險公司及保費', type: 'text' },
      { k: 'attach', label: '附件（財報、年報、合約）說明', type: 'text' },
    ],
    products: {
      DO01: {
        note: '董監事及重要職員責任保險（D&O）', limit_keys: ['aggregate'], basic: { aggregate: 5000 }, limit_labels: { aggregate: '保險期間累計' }, claims_made: true,
        form: [
          { k: 'listed', label: '上市櫃別', type: 'select', req: true, options: [['L', '上市'], ['O', '上櫃'], ['E', '興櫃'], ['N', '未上市櫃']] },
          { k: 'capital', label: '實收資本額（萬）', type: 'num', req: true, min: 1 },
          { k: 'revenue', label: '年營業收入（萬）', type: 'num', req: true, min: 0 },
          { k: 'assets', label: '總資產（萬）', type: 'num', min: 0 },
          { k: 'overseas', label: '有海外子公司或海外掛牌', type: YN },
          { k: 'lawsuit', label: '近 5 年有董監事被訴案件', type: YN },
          { k: 'merger', label: '一年內有併購、增資或發行公司債計畫', type: YN },
        ],
      },
      SG01: {
        note: '保全業責任保險', limit_keys: ['person', 'accident', 'property', 'aggregate'], basic: { person: 100, accident: 500, property: 200, aggregate: 1000 },
        form: [
          { k: 'guards', label: '保全人員數', type: 'int', req: true, min: 1 },
          { k: 'business', label: '主要業務', type: 'select', req: true, options: [['G', '駐衛保全'], ['S', '系統保全'], ['T', '運送保全'], ['P', '人身保全']] },
          { k: 'sites', label: '服務據點數', type: 'int', min: 0 },
          { k: 'revenue', label: '年營業收入（萬）', type: 'num', min: 0 },
        ],
        legal: [{ min: { person: 100, accident: 500, property: 200, aggregate: 1000 }, name: '保全業法（待核對原文）' }],
      },
      CG01: {
        note: '商業綜合責任保險（CGL）', limit_keys: ['person', 'accident', 'property', 'aggregate'], basic: { person: 500, accident: 1000, property: 500, aggregate: 2000 },
        form: [
          { k: 'industry', label: '行業及營業項目', type: 'text', req: true },
          { k: 'revenue', label: '年營業收入（萬）', type: 'num', req: true, min: 0 },
          { k: 'area', label: '營業處所總面積（㎡）', type: 'num', min: 0 },
          { k: 'products', label: '主要產品', type: 'text' },
          { k: 'export', label: '產品有外銷', type: YN },
        ],
      },
      UM01: {
        note: '超額責任／傘護式責任保險', limit_keys: ['aggregate'], basic: { aggregate: 5000 }, limit_labels: { aggregate: '超額層限額' },
        form: [
          { k: 'underlying', label: '基礎層保單（險種、保險公司、保單號）', type: 'text', req: true },
          { k: 'underlying_limit', label: '基礎層每一事故限額（萬）', type: 'num', req: true, min: 1 },
          { k: 'revenue', label: '年營業收入（萬）', type: 'num', min: 0 },
        ],
      },
      OI01: {
        note: '石油業責任保險', limit_keys: ['person', 'accident', 'property', 'aggregate'], basic: { person: 400, accident: 1200, property: 1200, aggregate: 2400 },
        limit_labels: { accident: '每一事故（含財損）' },
        form: [
          { k: 'business', label: '業別', type: 'select', req: true, options: [['GS', '加油站'], ['LP', '加氣站'], ['ST', '油品儲運'], ['RF', '石油煉製']] },
          { k: 'capacity', label: '儲油（氣）容量（公秉）', type: 'num', min: 0 },
          { k: 'sites', label: '場站數', type: 'int', min: 1 },
        ],
        legal: [{ when: { f: 'business', in: ['GS', 'LP'] }, min: { person: 400, accident: 1200, aggregate: 2400 }, name: '石油業者投保公共意外責任及意外污染責任險最低保險金額表' }],
      },
      PI01: {
        note: '專業責任保險（一般、資訊服務）', limit_keys: ['claim', 'aggregate'], basic: { claim: 500, aggregate: 1000 }, claims_made: true,
        form: [
          { k: 'field', label: '專業領域', type: 'select', req: true, options: [['IT', '資訊服務'], ['MC', '管理顧問'], ['DS', '設計'], ['OT', '其他專業服務']] },
          { k: 'revenue', label: '年營業收入（萬）', type: 'num', req: true, min: 0 },
          { k: 'staff', label: '專業人員數', type: 'int', min: 1 },
          { k: 'us', label: '有美國、加拿大客戶', type: YN },
          { k: 'contract', label: '主要服務合約內容', type: 'text' },
        ],
      },
    },
  },
};

/** 群組參數＋商品別參數（G 的 products）合併 */
function paramsFor(params, group, product) {
  const p = params[group];
  if (!p) return null;
  if (!p.products) return p;
  const x = p.products[product];
  if (!x) return null;
  return { ...p, ...x, form: [...(x.form || []), ...(p.common_form || [])], products: undefined };
}

// ───────── 欄位檢核 ─────────
function condOk(cond, f) { return !cond || String(f[cond.k] ?? '') === String(cond.eq); }
function checkValue(def, v, where, errors) {
  const empty = v === undefined || v === null || v === '' || (def.type === 'check' && !yes(v) && def.req);
  if (empty) { if (def.req) errors.push(`${where}${def.label.replace(/（.*?）$/, '')}${def.type === 'check' ? '要勾選' : '必填'}`); return; }
  if (def.type === 'num' || def.type === 'int') {
    const n = Number(v);
    if (!Number.isFinite(n) || (def.type === 'int' && !Number.isInteger(n))) errors.push(`${where}${def.label}要是${def.type === 'int' ? '整數' : '數字'}`);
    else if (def.min !== undefined && n < def.min) errors.push(`${where}${def.label}不可小於 ${def.min}`);
  } else if (def.type === 'select') {
    if (!def.options.some(([k]) => String(k) === String(v))) errors.push(`${where}${def.label}選項錯誤`);
  } else if (def.type === 'date') {
    if (!isoOk(v)) errors.push(`${where}${def.label}日期錯誤`);
  }
}

// ───────── 基本保費算法 ─────────
const RATERS = {
  perHead(f, rows, p, out) {
    if (Number(f.primary_accident) < p.min_primary) out.errors.push(`基礎層每一事故保額不得低於 ${p.min_primary} 萬元`);
    let t = 0, uw = false;
    out.units = rows.map((r, i) => {
      const rate = p.rates[r.cls];
      if (rate === null || rate === undefined) uw = true;
      const prem = rate ? Number(r.count) * rate : null;
      if (prem) t += prem;
      return { no: i + 1, name: `${r.cls} 類`, desc: `${r.count} 人 × ${rate ?? '核保'} 元`, premium: prem };
    });
    if (uw) out.uw.push('D 類高危險人員個案核保');
    return uw ? null : t;
  },
  sales(f, rows, p, out) {
    let t = 0, uw = false;
    out.units = rows.map((r, i) => {
      const rate = p.rates[r.cls];
      const dom = Number(r.domestic) || 0, ex = Number(r.export) || 0;
      if (!dom && !ex) out.errors.push(`產品 ${i + 1}：請輸入預估銷售額`);
      if (rate === null || rate === undefined) { uw = true; out.uw.push(`產品 ${i + 1}「${r.name}」屬高風險產品，個案核保`); }
      const prem = rate ? r0(dom * rate + ex * rate * p.export_mult) : null;
      if (prem) t += prem;
      return { no: i + 1, name: r.name, desc: `國內 ${dom} 萬${ex ? ` + 外銷 ${ex} 萬 × ${p.export_mult}` : ''} × ${rate ?? '核保'} 元／萬`, premium: prem };
    });
    if (hasExport(rows) && f.region === 'TW') out.errors.push('有外銷銷售額，銷售地區不可選「僅國內」');
    if (f.region === 'US') { uw = true; out.uw.push('銷售含美國、加拿大，個案核保'); }
    if (yes(f.recall)) { uw = true; out.uw.push('近 3 年曾有產品召回，個案核保'); }
    const total = rows.reduce((s, r) => s + (Number(r.domestic) || 0) + (Number(r.export) || 0), 0);
    if (p.uw.max_sales && total > p.uw.max_sales) { uw = true; out.uw.push(`預估總銷售額 ${total} 萬元超過自動報價上限 ${p.uw.max_sales} 萬元`); }
    if (f.last_sales && total < Number(f.last_sales) * 0.5) out.warnings.push(`預估銷售額 ${total} 萬元不到前一年實際 ${f.last_sales} 萬元的一半，請確認`);
    out.warnings.push(p.deposit_note);
    return uw ? null : t;
  },
  pollution(f, rows, p, out) {
    const base = p.rates[f.risk];
    const fa = band(p.area, Number(f.area));
    let uw = false;
    if (base === null || base === undefined) { uw = true; out.uw.push('污染風險等級「極高」，個案核保'); }
    if (fa === null) { uw = true; out.uw.push(`廠區面積 ${f.area}㎡ 超過費率級距，個案核保`); }
    if (yes(f.incident)) { uw = true; out.uw.push('近 5 年曾發生污染事故，個案核保'); }
    if (!yes(f.permit) && Number(f.risk) >= 2) out.warnings.push('中高風險廠區未勾選領有環保許可，請確認');
    const w = yes(f.water) ? 1 + p.water_pct : 1;
    out.units = [{ no: 1, name: '廠區', desc: `${base ?? '核保'} × 面積 ${fa ?? '核保'}${w !== 1 ? ` × 臨水 ${w}` : ''}`, premium: uw ? null : r0(base * fa * w) }];
    return uw ? null : base * fa * w;
  },
  contract(f, rows, p, out, input) {
    const c = Number(f.contract);
    const rate = band(p.contract_rate, c);
    const sf = p.surcharge;
    const fl = band(sf.floors, Number(f.floors) || 0), bs = band(sf.basement, Number(f.basement) || 0);
    let uw = false;
    if (rate === null) { uw = true; out.uw.push(`工程合約總價 ${c} 萬元超過自動報價上限，個案核保`); }
    if (fl === null) { uw = true; out.uw.push(`地上 ${f.floors} 層超過費率級距，個案核保`); }
    if (bs === null) { uw = true; out.uw.push(`地下開挖 ${f.basement} 層超過費率級距，個案核保`); }
    const adj = 1 + (fl || 0) + (bs || 0) + (yes(f.explosive) ? sf.explosive : 0) + (yes(f.adjacent) ? sf.adjacent : 0);
    if (yes(f.explosive)) out.warnings.push('使用爆炸物，加費 50%，請附爆破計畫');
    out.units = [{ no: 1, name: f.project || '工程', desc: `${c} 萬 × ${rate ?? '核保'} 元／萬 × 加減費 ${r4(adj)}`, premium: uw ? null : r0(c * rate * adj) }];
    return uw ? null : c * rate * adj;
  },
  fee(f, rows, p, out) {
    const fee = Number(f.fee);
    const rate = p.scope_rate[f.scope], pf = p.prof_factor[f.profession];
    if (p.uw.max_fee && fee > p.uw.max_fee) { out.uw.push(`服務費 ${fee} 萬元超過自動報價上限 ${p.uw.max_fee} 萬元`); return null; }
    out.units = [{ no: 1, name: f.project, desc: `服務費 ${fee} 萬 × ${rate} × 專業別 ${pf}`, premium: r0(fee * 10000 * rate * pf) }];
    return fee * 10000 * rate * pf;
  },
  perRow(f, rows, p, out) {
    let t = 0, uw = false;
    const kf = p.kind_factor ? p.kind_factor[f.kind] || 1 : 1;
    out.units = rows.map((r, i) => {
      const rate = p.rates[r[p.row_key]];
      if (rate === null || rate === undefined) { uw = true; out.uw.push(`第 ${i + 1} 位（${r.name}）科別個案核保`); }
      const prem = rate ? r0(rate * kf) : null;
      if (prem) t += prem;
      return { no: i + 1, name: r.name, desc: `科別 ${r[p.row_key]}：${rate ?? '核保'}${kf !== 1 ? ` × ${kf}` : ''}`, premium: prem };
    });
    const names = rows.map((r) => r.name).filter(Boolean);
    if (new Set(names).size < names.length) out.warnings.push('名冊有同名人員，請確認是否重複');
    return uw ? null : t;
  },
  firm(f, rows, p, out) {
    const x = p.firm;
    const parts = [['基數', 1, x.base], ['執業人員', Number(f.partners) || 0, x.partners], ['助理', Number(f.assistants) || 0, x.assistants], ['其他員工', Number(f.staff) || 0, x.staff]];
    let t = parts.reduce((s, [, n, u]) => s + n * u, 0);
    out.units = parts.filter(([, n]) => n).map(([nm, n, u], i) => ({ no: i + 1, name: nm, desc: `${n} × ${u}`, premium: n * u }));
    if (p.listed_pct && yes(f.listed_clients)) { out.units.push({ no: out.units.length + 1, name: '上市櫃簽證加費', desc: `${p.listed_pct * 100}%`, premium: r0(t * p.listed_pct) }); t *= 1 + p.listed_pct; }
    if (p.uw.max_revenue && Number(f.revenue) > p.uw.max_revenue) { out.uw.push(`年營業收入 ${f.revenue} 萬元超過自動報價上限 ${p.uw.max_revenue} 萬元`); return null; }
    return t;
  },
  revenue(f, rows, p, out) {
    const rev = Number(f.revenue);
    out.units = [{ no: 1, name: '營業收入', desc: `${rev} 萬 × 10000 × ${p.rate}`, premium: r0(rev * 10000 * p.rate) }];
    return rev * 10000 * p.rate;
  },
  trip(f, rows, p, out, input) {
    const rate = p.day_rate[f.scope];
    let pd;
    if (f.mode === 'Y') {
      pd = Number(f.person_days);
      out.units = [{ no: 1, name: '年度預估', desc: `${pd} 人天 × ${rate} 元`, premium: pd * rate }];
      out.warnings.push('年度預估人天數投保，期滿依實際人天數結算，多退少補');
    } else {
      pd = 0;
      out.units = rows.map((r, i) => {
        const d = Number(r.days) * Number(r.persons);
        pd += d;
        if (r.depart && input.period_from && input.period_to && (r.depart < input.period_from || r.depart > input.period_to)) out.errors.push(`行程 ${i + 1}：出發日不在保險期間內`);
        return { no: i + 1, name: r.group, desc: `${r.persons} 人 × ${r.days} 天 × ${rate} 元`, premium: d * rate };
      });
    }
    for (const [k, v] of Object.entries(p.max_limits || {})) {
      if (Number((input.limits || {})[k]) > v) out.errors.push(`${LIMIT_LABEL[k]}保額不可超過法定上限 ${v} 萬元`);
    }
    return pd * rate;
  },
  event(f, rows, p, out, input) {
    const n = Number(f.persons), d = Number(f.days);
    const base = band(p.persons_base, n), df = band(p.days_factor, d);
    let uw = false;
    if (base === null) { uw = true; out.uw.push(`預估人數 ${n} 人超過費率級距，個案核保`); }
    if (df === null) { uw = true; out.uw.push(`活動 ${d} 天超過費率級距，個案核保`); }
    if (yes(f.fireworks)) { uw = true; out.uw.push('施放煙火，個案核保'); }
    const fac = (f.setting === 'OUT' ? p.factor.OUT : 1) * (f.kind === 'D' ? p.factor.D : 1) * (yes(f.flammable) ? p.factor.flammable : 1);
    if (input.period_from && input.period_to && d > days(input.period_from, input.period_to) + 1) out.errors.push('活動天數超過保險期間');
    for (const a of p.advice || []) if (n >= a.min_persons && Number((input.limits || {}).accident) < a.min_accident) out.warnings.push(a.text);
    out.units = [{ no: 1, name: f.event, desc: `${base ?? '核保'} × 加費 ${r4(fac)} × 天數 ${df ?? '核保'}`, premium: uw ? null : r0(base * fac * df) }];
    return uw ? null : base * fac * df;
  },
  passengers(f, rows, p, out) {
    const n = Number(f.passengers);
    out.units = [{ no: 1, name: '全年旅客', desc: `${n} 萬人次 × ${p.per10k} 元`, premium: r0(n * p.per10k) }];
    return n * p.per10k;
  },
  none() { return null; },
};
const hasExport = (rows) => rows.some((r) => Number(r.export) > 0);

// ───────── 計價主流程 ─────────
function calcGeneric(group, input, params, base) {
  const p = paramsFor(params, group, input.product);
  const out = base({ group });
  if (!p) { out.errors.push('商品參數不存在'); return out; }
  const f = input.f || {};
  const rows = Array.isArray(input.rows) ? input.rows : [];
  const L = input.limits || {};
  const { period_from: from, period_to: to } = input;
  // 期間
  if (!isoOk(from) || !isoOk(to)) out.errors.push('請輸入保險期間');
  else if (days(from, to) <= 0) out.errors.push('保險期間迄日要晚於起日');
  else if (days(from, to) > (p.max_days || 366)) out.errors.push(p.max_days ? `保險期間最長 ${Math.round(p.max_days / 365)} 年` : '保險期間最長一年');
  // 保額
  const keys = p.limit_keys || [];
  const lab = (k) => (p.limit_labels && p.limit_labels[k]) || LIMIT_LABEL[k];
  const n = (k) => Number(L[k]);
  if (keys.some((k) => !(n(k) > 0))) out.errors.push('請輸入各項保險金額（萬元）');
  else {
    const has = (k) => keys.includes(k);
    if (has('person') && has('accident') && n('person') > n('accident')) out.errors.push('每一個人體傷保額不可大於每一事故體傷保額');
    if (has('accident') && has('aggregate') && n('accident') > n('aggregate')) out.errors.push(`${lab('accident')}保額不可大於${lab('aggregate')}`);
    if (has('property') && has('aggregate') && n('property') > n('aggregate')) out.errors.push('財損保額不可大於保險期間最高賠償金額');
    if (has('claim') && has('aggregate') && n('claim') > n('aggregate')) out.errors.push('每一賠償請求保額不可大於保險期間累計');
    if (keys.some((k) => n(k) > 1000000)) out.errors.push('保額超過 100 億元不合理，保額以「萬元」為單位，請確認');
  }
  // 索賠基礎制
  if (p.claims_made) {
    if (!isoOk(input.retro_date)) out.errors.push('索賠基礎制要輸入追溯日');
    else if (isoOk(from) && input.retro_date > from) out.errors.push('追溯日不可晚於保險期間起日');
  }
  // 投保資料、明細
  for (const d of p.form || []) {
    if (d.req_if && !condOk(d.req_if, f)) continue;
    checkValue({ ...d, req: d.req || Boolean(d.req_if) }, f[d.k], '', out.errors);
  }
  if (p.rows && condOk(p.rows.req_if, f)) {
    if (rows.length < (p.rows.min || 0)) out.errors.push(`請輸入${p.rows.label}`);
    rows.forEach((r, i) => p.rows.cols.forEach((c) => checkValue(c, r[c.k], `${p.rows.label}第 ${i + 1} 筆：`, out.errors)));
  }
  // 自負額
  let dd = 0;
  if (p.deductible) {
    const row = p.deductible.find(([a]) => a === Number(input.deductible));
    if (!row) out.errors.push('自負額請從清單選擇'); else dd = row[1];
  }
  // 法定最低保額
  const req = {}; const basis = [];
  for (const lg of p.legal || []) {
    const w = lg.when;
    let ok = true;
    if (w && w.f) ok = w.in ? w.in.includes(f[w.f]) : (w.eq === true ? yes(f[w.f]) : String(f[w.f]) === String(w.eq));
    if (w && w.rows) ok = rows.some((r) => String(r[w.rows]) === String(w.eq));
    if (!ok) continue;
    const mult = (lg.double || []).reduce((m, k) => (yes(f[k]) ? m * 2 : m), 1);
    for (const [k, v] of Object.entries(lg.min)) req[k] = Math.max(req[k] || 0, v * mult);
    basis.push(mult > 1 ? `${lg.name}（加倍）` : lg.name);
  }
  out.legal = { min: req, basis, keys };
  if (!out.errors.length) {
    for (const k of keys) if (req[k] && n(k) < req[k]) out.errors.push(`${lab(k)}保額 ${n(k)} 萬元低於法定最低 ${req[k]} 萬元（${basis.join('、')}）`);
  }
  if (out.errors.length) return out;

  // 計價
  const baseP = RATERS[p.rater](f, rows, p, out, input);
  if (out.errors.length) return out;
  let lf = 1, ratio = null;
  if (p.ilf_key) {
    ratio = r4(n(p.ilf_key) / p.basic[p.ilf_key]);
    lf = stepUp(p.ilf, ratio);
    if (lf === null) out.uw.push(`${lab(p.ilf_key)}保額為基本保額 ${ratio} 倍，超過費率表範圍`);
  }
  let sf;
  if (p.period === 'short') {
    const d = days(from, to);
    if (d >= 365) sf = { factor: 1, days: d, months: 12 };
    else { const m = Math.max(1, Math.ceil(d / 30)); sf = { factor: stepUp(params.SHORT.table, m) ?? 1, days: d, months: m }; }
  } else if (p.period === 'duration') {
    const d = days(from, to); const m = Math.max(1, Math.ceil(d / (365 / 12) - 1e-6)); // 工期以日曆月計
    const fct = stepUp(p.duration, m);
    if (fct === null) out.uw.push(`工期 ${m} 個月超過費率級距`);
    sf = { factor: fct ?? 1, days: d, months: m, note: `工期 ${m} 個月（× ${fct ?? '核保'}）` };
  } else sf = { factor: 1, days: isoOk(from) && isoOk(to) ? days(from, to) : 0, months: null, note: p.period_note || '整期計費' };
  if (p.always_uw) out.uw.push(p.always_uw);
  const main = baseP === null || lf === null ? null : r0(baseP * lf * (1 - dd) * sf.factor);
  out.factors = null;
  finishGeneric(out, p, { main, sf, lf, ratio, dd });
  return out;
}

function finishGeneric(out, p, { main, sf, lf, ratio, dd }) {
  if (main === null) {
    out.premium = null;
    if (p.rater !== 'none' && !out.uw.length) out.uw.push('需核保人員報價');
  } else {
    const minApplied = main < p.min_premium;
    out.main_premium = Math.max(main, p.min_premium);
    out.rider_premium = 0;
    out.premium = out.main_premium;
    out.lines.push({ label: p.deposit_pct ? '預估全年保費' : '保險費', value: main });
    if (minApplied) out.lines.push({ label: `最低保費 ${p.min_premium} 元`, value: out.main_premium });
    if (p.deposit_pct) {
      out.premium = r0(out.main_premium * p.deposit_pct);
      out.lines.push({ label: `預收 ${p.deposit_pct * 100}%（期滿依實際人次多退少補）`, value: out.premium });
    }
    out.lines.push({ label: '應收保費', value: out.premium, total: true });
    if (p.uw && p.uw.max_premium && out.premium > p.uw.max_premium) out.uw.push(`保費 ${out.premium} 元超過自動報價上限 ${p.uw.max_premium} 元`);
  }
  out.factors = {
    short: sf.factor, short_note: sf.note || (sf.factor === 1 ? '一年期' : `短期 ${sf.months} 個月（${sf.days} 天）`),
    limit: p.ilf_key ? lf : null, limit_mp: ratio, limit_ma: null, limit_key: p.ilf_key || null, deductible_discount: dd,
  };
  out.uw = [...new Set(out.uw)];
}

/** 參數結構檢查（費率參數存檔前） */
function validateParams(p) {
  const bad = [];
  const one = (x, where) => {
    if (!RATERS[x.rater]) bad.push(`${where}rater「${x.rater}」不存在（可用：${Object.keys(RATERS).join('、')}）`);
    for (const k of x.limit_keys || []) if (!(Number((x.basic || {})[k]) > 0)) bad.push(`${where}basic.${k} 要是正數`);
    if (x.ilf_key && !Array.isArray(x.ilf)) bad.push(`${where}ilf 要是陣列`);
    if (x.ilf_key && !(x.limit_keys || []).includes(x.ilf_key)) bad.push(`${where}ilf_key 不在 limit_keys`);
    if (!['short', 'duration', 'none'].includes(x.period)) bad.push(`${where}period 要是 short／duration／none`);
    for (const d of [...(x.form || []), ...((x.rows && x.rows.cols) || [])]) {
      if (!d.k || !d.label) bad.push(`${where}欄位缺少 k 或 label`);
      if (!['text', 'num', 'int', 'select', 'check', 'date'].includes(d.type)) bad.push(`${where}欄位 ${d.k} 型別「${d.type}」錯誤`);
      if (d.type === 'select' && !Array.isArray(d.options)) bad.push(`${where}欄位 ${d.k} 缺少 options`);
    }
  };
  if (p.products) for (const [code, x] of Object.entries(p.products)) one({ ...p, ...x, products: undefined }, `${code}：`);
  else one(p, '');
  return bad;
}

module.exports = { GEN_PARAMS, RATERS, LIMIT_LABEL, paramsFor, calcGeneric, validateParams };
