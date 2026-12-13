/**
 * 測試案例庫：AI 產生、匯入、執行、設為基準、執行紀錄（限公司人員）
 *
 * 流程：AI 產生（或匯入）→ 存為「草稿」→ 執行 → 人工檢視實際結果 →「確認並設為基準」→「啟用」
 *       之後每次改程式、改費率前後，執行全部啟用案例做回歸測試；費率草稿可先「用草稿參數執行」看影響。
 */
const db = require('./db');
const R = require('./rating');
const CP = require('../public/caseparse.js');

const { DbError } = db;
const q = async (sql, params) => (await db.getPool().query(sql, params)).rows;
const MAX_BODY = 20000;
const rocDay = (iso) => `${Number(iso.slice(0, 4)) - 1911}/${iso.slice(5, 7)}/${iso.slice(8, 10)}`;

function requireStaff(user) {
  if (user.t !== 'E') throw new DbError(403, '測試案例限公司人員使用');
}
const meta = async (paramsOverride) => {
  const products = await db.listProducts();
  const { params, vers } = await db.activeParams();
  return { products, params: { ...params, ...(paramsOverride || {}) }, vers };
};
const caseOut = (r) => ({ ...r, id: Number(r.id), last_detail: typeof r.last_detail === 'string' ? JSON.parse(r.last_detail) : r.last_detail });

async function listCases(f, user) {
  requireStaff(user);
  const args = [];
  const where = [];
  if (f.suite) { args.push(f.suite); where.push(`suite = $${args.length}`); }
  if (f.status) { args.push(f.status); where.push(`status = $${args.length}`); }
  const rows = await q(`SELECT id, suite, name, product, source, status, note, created_by, created_at, updated_at, last_run_at, last_pass, last_detail
    FROM lb_test_case ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY suite, id`, args);
  const suites = await q(`SELECT suite, count(*)::int AS n, count(*) FILTER (WHERE status = '啟用')::int AS active FROM lb_test_case GROUP BY suite ORDER BY suite`);
  return { cases: rows.map(caseOut), suites };
}
async function getCase(id, user) {
  requireStaff(user);
  const [r] = await q('SELECT * FROM lb_test_case WHERE id = $1', [id]);
  if (!r) throw new DbError(404, '找不到測試案例');
  return caseOut(r);
}

/** 匯入：一段文字可含多個案例；逐案解析，解析失敗的不存 */
async function importCases(body, user) {
  requireStaff(user);
  const suite = String(body.suite || '一般').trim().slice(0, 40) || '一般';
  const source = ['AI', '匯入', '人工'].includes(body.source) ? body.source : '匯入';
  const raws = CP.splitRaw(String(body.text || ''));
  if (!raws.length) throw new DbError(400, '沒有讀到案例');
  if (raws.length > 200) throw new DbError(400, '一次最多匯入 200 個案例');
  const m = await meta();
  const saved = [], skipped = [];
  for (const raw of raws) {
    const [c] = CP.parse(raw.text, m);
    if (!c || !c.product || c.errors.length) { skipped.push({ name: raw.name, errors: c ? c.errors : ['無法解析'] }); continue; }
    if (raw.text.length > MAX_BODY) { skipped.push({ name: raw.name, errors: ['案例內容太長'] }); continue; }
    const [n] = await q(`INSERT INTO lb_test_case (suite, name, product, body, source, status, created_by, updated_by) VALUES ($1, $2, $3, $4, $5, '草稿', $6, $6) RETURNING id`,
      [suite, raw.name.slice(0, 120), c.product, raw.text, source, user.c]);
    saved.push({ id: Number(n.id), name: raw.name });
  }
  return { suite, saved, skipped };
}

async function saveCase(body, user) {
  requireStaff(user);
  const id = Number(body.id);
  const text = String(body.body || '');
  if (!text.trim()) throw new DbError(400, '案例內容不可空白');
  if (text.length > MAX_BODY) throw new DbError(400, '案例內容太長');
  const [c] = CP.parse(text, await meta());
  if (!c || !c.product) throw new DbError(400, `案例無法解析：${(c && c.errors.join('；')) || '找不到商品'}`);
  const suite = String(body.suite || '一般').trim().slice(0, 40) || '一般';
  const name = String(body.name || c.name || '').trim().slice(0, 120) || c.name;
  if (id) {
    const r = await q(`UPDATE lb_test_case SET suite = $2, name = $3, product = $4, body = $5, note = $6, updated_by = $7, updated_at = now(),
        last_pass = NULL, last_detail = NULL, last_run_at = NULL WHERE id = $1 RETURNING id`, [id, suite, name, c.product, text, String(body.note || '').slice(0, 200), user.c]);
    if (!r.length) throw new DbError(404, '找不到測試案例');
    return { id, warnings: c.errors.concat(c.warnings) };
  }
  const [n] = await q(`INSERT INTO lb_test_case (suite, name, product, body, source, status, note, created_by, updated_by) VALUES ($1, $2, $3, $4, '人工', '草稿', $5, $6, $6) RETURNING id`,
    [suite, name, c.product, text, String(body.note || '').slice(0, 200), user.c]);
  return { id: Number(n.id), warnings: c.errors.concat(c.warnings) };
}

async function setStatus(ids, status, user) {
  requireStaff(user);
  if (!['草稿', '啟用', '停用'].includes(status)) throw new DbError(400, '狀態錯誤');
  const list = (Array.isArray(ids) ? ids : [ids]).map(Number).filter(Boolean);
  if (!list.length) throw new DbError(400, '請選擇案例');
  if (status === '啟用') {
    const nob = await q(`SELECT name FROM lb_test_case WHERE id = ANY($1::bigint[]) AND body !~ '\\[\\s*(預期|期望)結果\\s*\\]'`, [list.map(String)]);
    if (nob.length) throw new DbError(409, `沒有 [預期結果] 的案例不能啟用（請先執行並設為基準）：${nob.map((x) => x.name).join('、')}`);
  }
  await q(`UPDATE lb_test_case SET status = $2, updated_by = $3, updated_at = now() WHERE id = ANY($1::bigint[])`, [list.map(String), status, user.c]);
  return { ids: list, status };
}
async function deleteCases(ids, user) {
  requireStaff(user);
  const list = (Array.isArray(ids) ? ids : [ids]).map(Number).filter(Boolean);
  await q('DELETE FROM lb_test_case WHERE id = ANY($1::bigint[])', [list.map(String)]);
  return { ids: list };
}

/** 單一案例執行 → { pass, chk, result, parse } */
function runOne(row, m) {
  const [c] = CP.parse(row.body, m);
  if (!c || !c.product || c.errors.length) return { pass: false, chk: [{ item: '案例解析', expect: '', actual: (c && c.errors.join('；')) || '無法解析', ok: false }], result: null };
  const prod = m.products.find((p) => p.code === c.product);
  if (!prod || !prod.grp) return { pass: false, chk: [{ item: '商品', expect: c.product, actual: '未開放', ok: false }], result: null };
  let r;
  try { r = R.calc(prod.grp, c.input, m.params); } catch (e) { return { pass: false, chk: [{ item: '計價引擎', expect: '', actual: e.message, ok: false }], result: null }; }
  const chk = CP.compare(c.expect, r);
  const brief = { status: r.status, premium: r.premium, main_premium: r.main_premium, riders: r.riders, errors: r.errors, uw: r.uw, warnings: r.warnings, legal: r.legal };
  return { pass: chk.length ? chk.every((x) => x.ok) : null, chk, result: brief, warnings: c.warnings };
}

/**
 * 執行：ids（指定案例）或 suite（該組全部啟用案例；空白＝全部啟用案例）
 * draft_id：用費率參數草稿替換該群組參數（預覽改費率的影響，不更新案例的最近結果）
 */
async function run(body, user) {
  requireStaff(user);
  let override = null, paramsNote = '目前生效參數';
  if (body.draft_id) {
    const d = await db.getParam(Number(body.draft_id));
    override = { [d.grp]: d.params };
    paramsNote = `${d.grp} v${d.version}（${d.status}）`;
  }
  const m = await meta(override);
  let rows, scope;
  if (Array.isArray(body.ids) && body.ids.length) {
    rows = await q('SELECT id, suite, name, product, body FROM lb_test_case WHERE id = ANY($1::bigint[]) ORDER BY suite, id', [body.ids.map(String)]);
    scope = `指定 ${rows.length} 案`;
  } else {
    const args = [];
    let sql = `SELECT id, suite, name, product, body FROM lb_test_case WHERE status = '啟用'`;
    if (body.suite) { args.push(body.suite); sql += ' AND suite = $1'; }
    rows = await q(`${sql} ORDER BY suite, id`, args);
    scope = body.suite ? `案例組「${body.suite}」啟用案例` : '全部啟用案例';
  }
  if (!rows.length) throw new DbError(400, '沒有可執行的案例（只有「啟用」的案例會整組執行；草稿請勾選後執行）');
  const detail = [];
  for (const row of rows) {
    const x = runOne(row, m);
    detail.push({ id: Number(row.id), suite: row.suite, name: row.name, pass: x.pass, status: x.result && x.result.status, premium: x.result ? x.result.premium : null,
      fails: x.chk.filter((y) => !y.ok) });
    if (!override) {
      await q('UPDATE lb_test_case SET last_run_at = now(), last_pass = $2, last_detail = $3 WHERE id = $1',
        [row.id, x.pass, { chk: x.chk, result: x.result, parse_warnings: x.warnings || [] }]);
    }
  }
  const passed = detail.filter((d) => d.pass === true).length;
  const failed = detail.filter((d) => d.pass === false).length;
  const nobase = detail.filter((d) => d.pass === null).length;
  const [n] = await q(`INSERT INTO lb_test_run (scope, params_note, total, passed, failed, nobase, detail, run_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id, run_at`,
    [scope, paramsNote, detail.length, passed, failed, nobase, JSON.stringify(detail), user.c]);
  return { run_id: Number(n.id), run_at: n.run_at, scope, params_note: paramsNote, total: detail.length, passed, failed, nobase, detail };
}

async function listRuns(user) {
  requireStaff(user);
  const rows = await q('SELECT id, scope, params_note, total, passed, failed, nobase, run_by, run_at FROM lb_test_run ORDER BY id DESC LIMIT 100');
  return rows.map((r) => ({ ...r, id: Number(r.id) }));
}
async function getRun(id, user) {
  requireStaff(user);
  const [r] = await q('SELECT * FROM lb_test_run WHERE id = $1', [id]);
  if (!r) throw new DbError(404, '找不到執行紀錄');
  return { ...r, id: Number(r.id), detail: typeof r.detail === 'string' ? JSON.parse(r.detail) : r.detail };
}

/** 確認並設為基準：以目前生效參數重新計價，把結果寫成 [預期結果]，並啟用 */
async function baseline(ids, user) {
  requireStaff(user);
  const list = (Array.isArray(ids) ? ids : [ids]).map(Number).filter(Boolean);
  if (!list.length) throw new DbError(400, '請選擇案例');
  const m = await meta();
  const rows = await q('SELECT id, name, body FROM lb_test_case WHERE id = ANY($1::bigint[])', [list.map(String)]);
  const done = [], bad = [];
  for (const row of rows) {
    const [c] = CP.parse(row.body, m);
    const x = runOne(row, m);
    if (!x.result) { bad.push(`${row.name}：${x.chk[0].actual}`); continue; }
    const vers = Object.entries(m.vers).map(([k, v]) => `${k} v${v}`).join('、');
    const body = CP.replaceExpect(row.body, CP.expectFromResult(x.result, c.expect), `基準：${rocDay(db.taipeiToday())} ${user.c} 確認（參數 ${vers}）`);
    await q(`UPDATE lb_test_case SET body = $2, status = '啟用', updated_by = $3, updated_at = now(), last_run_at = now(), last_pass = true, last_detail = $4 WHERE id = $1`,
      [row.id, body, user.c, { chk: CP.compare(CP.parse(body, m)[0].expect, x.result), result: x.result }]);
    done.push(Number(row.id));
  }
  return { done, bad };
}

async function exportCases(f, user) {
  requireStaff(user);
  const args = [];
  let sql = 'SELECT suite, body FROM lb_test_case';
  if (f.suite) { args.push(f.suite); sql += ' WHERE suite = $1'; }
  const rows = await q(`${sql} ORDER BY suite, id`, args);
  return { text: rows.map((r) => r.body.trim()).join('\n\n') + '\n', count: rows.length };
}

// ═════════ AI 產生測試案例 ═════════
const FORMAT_SPEC = `案例格式（純文字，每個案例以 [案例 名稱] 開頭；段落標題後接冒號）：
[案例 TC名稱]
商品: 商品代碼 商品名稱
要保人（被保險人）: 名稱、統一編號(8碼)、聯絡人、電話、地址、Email
保險期間與保額: 起日(民國7碼)、迄日(民國7碼)、每一個人體傷、每一事故體傷、每一事故財損、保險期間最高（萬元；電梯同此；僱主意外只有 每人、每事故、最高 三項；僱主補償契約不寫保額）
營業處所:（公共意外才有，每處所一行）
1.處所名稱、縣市、行業名稱、面積㎡、員工數、年營業額(萬元)、自有或承租、[自動灑水]、[火警自動警報]、[消防檢查缺失]、車位數、泳池數、招牌數
電梯明細:（電梯才有）
1.電梯名稱、用途類別代碼、服務樓層數、載客人數
員工名冊:（僱主意外：姓名、職稱、職業類別代碼、月薪元、勞保是/否；僱主補償契約：姓名、職稱、類別1~6、個人保額如100萬）
附加條款: 條款名稱、條款名稱(保額:5000萬)
自負額與試算: 2500
（以下用於「投保資料／明細」型商品：超額僱主、產品、污染、營繕、專業責任、醫師、會計師、律師、代理經紀公證、旅行業、活動、捷運、鐵路、個案核保）
追溯日: 1150101（索賠基礎制商品必填）
投保資料:
欄位名稱: 值（每行一個；選項寫代碼或名稱；勾選寫 是／否）
產品明細:（或 醫師名冊、行程明細、人數明細，依該商品的明細名稱）
1.欄位1、欄位2、欄位3
[預期結果]
# 說明此案例要測什麼
狀態: 可投保｜需核保｜需修正
錯誤包含: 錯誤訊息中的關鍵字（狀態為需修正時必填）
核保包含: 核保訊息中的關鍵字（狀態為需核保時必填）
提醒包含: 提醒訊息中的關鍵字（選填）`;

const MESSAGES = `系統訊息關鍵字（「錯誤包含／核保包含／提醒包含」請從這裡挑，要逐字一致）：
錯誤：請輸入保險期間、保險期間迄日要晚於起日、保險期間最長一年、請輸入各項保險金額、每一個人體傷保額不可大於每一事故體傷保額、每一事故體傷保額不可大於保險期間最高賠償金額、財損保額不可大於保險期間最高賠償金額、請至少輸入一個營業處所、請選擇行業、請輸入面積、請選擇縣市、要是 0 以上的整數、自負額請從清單選擇、低於法定最低、不適用、重複、不合理、請輸入員工名冊、請選擇職業類別、請輸入月薪、請輸入個人保額、請至少輸入一部電梯、請輸入服務樓層數、請輸入載客人數
錯誤（第二批）：必填、要勾選、要是整數、不可小於、選項錯誤、日期錯誤、索賠基礎制要輸入追溯日、追溯日不可晚於保險期間起日、請輸入產品明細、請輸入醫師名冊、請輸入行程明細、請輸入人數明細、銷售地區不可選「僅國內」、出發日不在保險期間內、不可超過法定上限、活動天數超過保險期間、基礎層每一事故保額不得低於、保險期間最長
核保：屬個案核保行業、無基本保費，個案核保、超過費率級距、保額倍數超過費率表範圍、超過費率表範圍、超過自動報價上限、個案核保、超過、一律個案核保、個案核保商品，送核保人員報價、高風險產品、含美國、加拿大、產品召回、污染事故、施放煙火、工期
提醒：可考慮加保、建議加保食品中毒、未投保勞保、低於最低工資、同名員工、請確認是否為月薪`;

function aiContext(m, product) {
  const P = m.params;
  const prods = m.products.filter((p) => p.enabled).map((p) => `${p.code} ${p.name}${p.industries ? `（限行業 ${p.industries.join('、')}）` : ''}`).join('\n');
  const lines = [`可報價商品：\n${prods}`];
  const g = (m.products.find((p) => p.code === product) || {}).grp;
  if (!product || g === 'PL') {
    lines.push(`公共意外 基本保額 ${JSON.stringify(P.PL.basic)}；自負額選項 ${P.PL.deductible.map((d) => d[0]).join('、')}`);
    lines.push(`行業（代碼 名稱 類別 [消費場所/餐飲/個案核保/法規]）：\n${P.PL.industries.map((i) => `${i.code} ${i.name} ${i.cls}${i.consumer ? ' 消費場所' : ''}${i.food ? ' 餐飲' : ''}${i.uw ? ' 個案核保' : ''}${i.legal ? ` 法規${i.legal}` : ''}`).join('\n')}`);
    lines.push(`類別基本保費：${P.PL.classes.map((c) => `${c.code}${c.name} ${c.base ?? '個案核保'}`).join('、')}`);
    lines.push(`級距：面積 ${JSON.stringify(P.PL.area)}；員工 ${JSON.stringify(P.PL.staff)}；營業額(萬) ${JSON.stringify(P.PL.turnover)}；保額倍數 ${JSON.stringify(P.PL.limit_mult)}`);
    lines.push(`附加條款：\n${P.PL.riders.map((r) => `${r.name}${r.eligible ? `（${r.eligible.text}）` : ''}${r.calc === 'limit' ? `（要填保額萬元，超過 ${r.max_limit} 萬送核保）` : ''}`).join('\n')}`);
    lines.push(`縣市消費場所法定最低保額（面積門檻㎡：每人/每事故/財損/最高 萬元）：\n${P.LEGAL.counties.map((c) => `${c.county} ${c.area}㎡：${c.min.join('/')}`).join('\n')}`);
    lines.push(`行業法規最低保額：${Object.entries(P.LEGAL.industries).map(([k, v]) => `${k} ${v.name} ${v.min.join('/')}`).join('；')}`);
    lines.push(`自動報價上限：最高賠償 ${P.PL.uw.max_aggregate} 萬、保費 ${P.PL.uw.max_premium} 元`);
  }
  if (!product || g === 'EL') lines.push(`電梯 用途類別：${P.EL.classes.map((c) => `${c.code} ${c.name} ${c.desc}`).join('；')}`);
  if (!product || g === 'EM') lines.push(`僱主意外 職業類別：${P.EM.classes.map((c) => `${c.code} ${c.name} ${c.desc}${c.rate === null ? '（個案核保）' : ''}`).join('；')}；基本保額 ${JSON.stringify(P.EM.basic)}；最低工資 ${JSON.stringify(P.EM.min_wage || [])}`);
  if (!product || g === 'EC') lines.push(`僱主補償契約 類別：${P.EC.classes.map((c) => `${c.code} ${c.name}${c.per10k === null ? '（個案核保）' : ''}`).join('；')}`);
  // 第二批（參數驅動）：列出欄位、明細、保額項目、法定最低與規則
  const fdesc = (d) => `${d.label}${d.req ? '（必填）' : ''}${d.req_if ? '（依投保方式必填）' : ''}：${d.type === 'select' ? `選項 ${d.options.map(([k, l]) => `${k}=${l}`).join('／')}` : d.type === 'check' ? '是／否' : d.type === 'date' ? '民國7碼' : d.type === 'text' ? '文字' : '數字'}`;
  const gens = m.products.filter((p) => p.enabled && R.GENERIC.includes(p.grp) && (!product || p.code === product));
  for (const pr of gens) {
    const gp = R.paramsFor(P, pr.grp, pr.code);
    if (!gp) continue;
    const lab = (k) => (gp.limit_labels && gp.limit_labels[k]) || R.LIMIT_LABEL[k];
    lines.push([`【${pr.code} ${pr.name}】${gp.note}`,
      `保額項目（依序，萬元）：${(gp.limit_keys || []).map((k) => `${lab(k)}（基本 ${gp.basic[k]}）`).join('、') || '無'}`,
      gp.deductible ? `自負額選項：${gp.deductible.map((d) => d[0]).join('、')}` : '無自負額',
      gp.claims_made ? '索賠基礎制：要寫「追溯日: 民國7碼」，不可晚於起日' : '',
      `投保資料欄位：\n${(gp.form || []).map(fdesc).join('\n')}`,
      gp.rows ? `${gp.rows.label}（每筆一行，欄位依序）：${gp.rows.cols.map(fdesc).join('、')}` : '',
      gp.legal ? `法定最低保額：${gp.legal.map((l) => `${l.when ? `${JSON.stringify(l.when)} 時 ` : ''}${Object.entries(l.min).map(([k, v]) => `${lab(k)} ${v}`).join('、')}${l.double ? `（${l.double.join('、')} 勾選時加倍）` : ''}`).join('；')}` : '',
      gp.always_uw ? `一律送核保：${gp.always_uw}` : '',
      gp.uw ? `送核保門檻：${JSON.stringify(gp.uw)}` : '',
    ].filter(Boolean).join('\n'));
  }
  return lines.join('\n\n');
}

async function callClaude(system, prompt) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new DbError(503, '伺服器未設定 ANTHROPIC_API_KEY，無法使用 AI 產生案例（可改用匯入）');
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 55000);
  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal: ctl.signal,
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5', max_tokens: 8000, system, messages: [{ role: 'user', content: prompt }] }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new DbError(502, `AI 服務錯誤：${(d.error && d.error.message) || res.status}`);
    return (d.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
  } catch (e) {
    if (e.name === 'AbortError') throw new DbError(504, 'AI 產生逾時，請減少案例數再試');
    throw e;
  } finally { clearTimeout(timer); }
}

/** AI 產生案例文字（不存檔，回傳給畫面檢視修改後再匯入） */
async function aiGenerate(body, user) {
  requireStaff(user);
  const count = Math.min(10, Math.max(1, Number(body.count) || 5));
  const product = String(body.product || '');
  const focus = String(body.focus || '').slice(0, 1000);
  const m = await meta();
  if (product && !m.products.some((p) => p.code === product && p.enabled)) throw new DbError(400, '商品未開放');
  const existing = (await q('SELECT name FROM lb_test_case ORDER BY id DESC LIMIT 60')).map((r) => r.name);
  const system = `你是產險商業責任保險報價系統的測試工程師。依使用者指定的測試重點，產生測試案例文字，用來檢核報價系統的計價與檢核規則。
規則：
1. 只輸出案例文字，不要任何說明、前言或 Markdown 程式碼框。
2. 嚴格依照案例格式；行業、縣市、附加條款名稱、類別代碼都要使用下面清單中的名稱。
3. 案例要涵蓋：正常投保、級距邊界（剛好等於與超過門檻）、法定最低保額、附加條款適用條件、送核保條件、輸入錯誤。每個案例只測一個重點，名稱寫清楚測什麼。
4. [預期結果] 只寫「狀態」與「錯誤包含／核保包含／提醒包含」，不要寫保費金額（保費由系統計算後經人工確認再設為基準）。
5. 要保人資料用明顯虛構的名稱（例如「測試商行」），不要用真實公司或個人資料。
6. 保險期間用 1160101 至 1170101，除非案例就是在測期間。
7. 保額單位一律萬元，附加條款保額寫成「(保額:5000萬)」。

${FORMAT_SPEC}

${MESSAGES}

費率與規則：
${aiContext(m, product)}`;
  const prompt = `請產生 ${count} 個測試案例。
${product ? `商品：${product} ${(m.products.find((p) => p.code === product) || {}).name}` : '商品：不限（可混合各開放商品）'}
測試重點：${focus || '一般情境與常見錯誤'}
${existing.length ? `案例庫已有的案例名稱（避免重複）：${existing.join('、')}` : ''}`;
  const text = (await callClaude(system, prompt)).replace(/^```\w*\n?|```\s*$/gm, '').trim();
  const cases = CP.parse(text, m);
  return {
    text,
    cases: cases.map((c) => ({ name: c.name, product: c.product, status: c.expect.status || '', errors: c.errors, warnings: c.warnings })),
  };
}

module.exports = { listCases, getCase, importCases, saveCase, setStatus, deleteCases, run, listRuns, getRun, baseline, exportCases, aiGenerate, aiContext };
