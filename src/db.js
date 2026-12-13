/**
 * 商業責任保險 B2B 報價：資料存取
 */
const { SCHEMA } = require('./schema');
const R = require('./rating');

let pool;
const dbUrl = () => process.env.DATABASE_URL || process.env.POSTGRES_URL || '';
function getPool() {
  if (!pool) {
    if (!dbUrl()) throw new DbError(503, '伺服器未設定 DATABASE_URL（請在 Vercel 把住火系統的 Neon 資料庫連到本專案）');
    const { Pool, types } = require('pg');
    types.setTypeParser(1082, (v) => v); // DATE 以 'YYYY-MM-DD' 字串回傳
    const url = dbUrl();
    pool = new Pool({ connectionString: url, ssl: /sslmode=disable|localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false }, max: 3 });
  }
  return pool;
}
class DbError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const q = async (sql, params) => (await getPool().query(sql, params)).rows;
async function tx(fn) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const r = await fn(client);
    await client.query('COMMIT');
    return r;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
const taipeiToday = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
const json = (v) => (typeof v === 'string' ? JSON.parse(v) : v);
const PARAM_GROUPS = Object.keys(R.DEFAULT_PARAMS); // PL EL EM EC SHORT LEGAL

/** 把預設參數有、目前參數沒有的欄位補上（第一層欄位；riders/classes/industries 依 code 對應逐筆補） */
function fillMissing(cur, def) {
  const merged = { ...cur };
  const added = [];
  for (const [k, v] of Object.entries(def || {})) {
    if (!(k in merged)) { merged[k] = v; added.push(k); continue; }
    if (['riders', 'classes', 'industries'].includes(k) && Array.isArray(v) && Array.isArray(merged[k])) {
      merged[k] = merged[k].map((x) => {
        const d = v.find((y) => y.code === x.code);
        if (!d) return x;
        const miss = Object.keys(d).filter((kk) => !(kk in x));
        if (!miss.length) return x;
        added.push(...miss.map((kk) => `${x.code}.${kk}`));
        return { ...Object.fromEntries(miss.map((kk) => [kk, d[kk]])), ...x };
      });
    }
  }
  return { merged, added };
}

async function init() {
  await getPool().query(SCHEMA);
  const seeded = [];
  for (const g of PARAM_GROUPS) {
    const rows = await q('SELECT 1 FROM lb_param WHERE grp = $1 LIMIT 1', [g]);
    if (!rows.length) {
      await q(`INSERT INTO lb_param (grp, version, eff_date, status, params, note, created_by) VALUES ($1, 1, '2026-01-01', '生效', $2, $3, 'init')`,
        [g, R.DEFAULT_PARAMS[g], '第一版（公會舊版費率＋測試參數）']);
      seeded.push(g);
    }
  }
  // 程式新增的參數欄位（例如附加條款適用條件、最低工資）：目前生效版本缺少時，另存新版本生效，不改原版本
  const upgraded = [];
  const { params, vers } = await activeParams();
  for (const g of PARAM_GROUPS) {
    const { merged, added } = fillMissing(params[g], R.DEFAULT_PARAMS[g]);
    if (!added.length) continue;
    const [v] = await q('SELECT COALESCE(max(version), 0) + 1 AS v FROM lb_param WHERE grp = $1', [g]);
    await q(`INSERT INTO lb_param (grp, version, eff_date, status, params, note, created_by) VALUES ($1, $2, $3, '生效', $4, $5, 'init')`,
      [g, Number(v.v), taipeiToday(), merged, `由 v${vers[g]} 補新欄位：${added.join('、')}`.slice(0, 100)]);
    upgraded.push(`${g} v${v.v}`);
  }
  return { ok: true, seeded, upgraded };
}

/** 目前生效的參數（各群組：生效日 ≤ 今天的最新生效版本） */
async function activeParams(day = taipeiToday()) {
  const rows = await q(
    `SELECT DISTINCT ON (grp) id, grp, version, params FROM lb_param
      WHERE status = '生效' AND eff_date <= $1 ORDER BY grp, eff_date DESC, version DESC`, [day]);
  const params = { ...R.DEFAULT_PARAMS };
  const vers = {};
  for (const r of rows) { params[r.grp] = json(r.params); vers[r.grp] = Number(r.version); }
  return { params, vers };
}

async function listProducts() {
  return (await q('SELECT code, name, template, grp, enabled, industries FROM lb_product ORDER BY sort')).map((r) => ({ ...r, industries: json(r.industries) }));
}
async function product(code) {
  const [p] = await q('SELECT code, name, template, grp, enabled, industries FROM lb_product WHERE code = $1', [code]);
  if (!p) throw new DbError(404, '商品不存在');
  return { ...p, industries: json(p.industries) };
}

/** 給畫面用：商品、目前參數（行業、類別、縣市、附加條款、自負額等選單） */
async function meta() {
  const [products, ap] = await Promise.all([listProducts(), activeParams()]);
  return { products, params: ap.params, versions: ap.vers, today: taipeiToday() };
}

/** 計價（不寫入）；商品限定行業會再檢查一次 */
async function calc(code, input) {
  const p = await product(code);
  if (!p.enabled) throw new DbError(409, `${p.name}尚未開放報價`);
  const { params, vers } = await activeParams();
  if (R.GENERIC.includes(p.grp)) input.product = p.code;
  const r = R.calc(p.grp, input, params);
  if (p.industries && Array.isArray(input.sites)) {
    input.sites.forEach((s, i) => { if (s.industry && !p.industries.includes(s.industry)) r.errors.push(`處所 ${i + 1}：${p.name}限 ${p.industries.join('、')} 行業`); });
    if (r.errors.length) r.status = '需修正';
  }
  const used = { SHORT: vers.SHORT, LEGAL: vers.LEGAL };
  used[p.grp] = vers[p.grp];
  return { product: p, result: r, vers: used };
}

const STATUS_OF = { 需修正: '草稿', 可投保: '可投保', 需核保: '需核保' };
const EDITABLE = ['草稿', '可投保', '需核保'];

async function nextQuoteNo(client, day) {
  const roc = `${Number(day.slice(0, 4)) - 1911}${day.slice(5, 7)}${day.slice(8, 10)}`;
  const { rows: [r] } = await client.query(
    `INSERT INTO lb_seq (day, last) VALUES ($1, 1) ON CONFLICT (day) DO UPDATE SET last = lb_seq.last + 1 RETURNING last`, [roc]);
  return `LQ${roc}${String(r.last).padStart(3, '0')}`;
}
const trim = (s, n) => String(s ?? '').trim().slice(0, n);
function cleanInsured(i = {}) {
  const x = { name: trim(i.name, 60), tax_id: trim(i.tax_id, 10), contact: trim(i.contact, 30), phone: trim(i.phone, 20),
    email: trim(i.email, 60), address: trim(i.address, 100) };
  if (!x.name) throw new DbError(400, '請輸入要保人（被保險人）名稱');
  if (x.tax_id && !/^\d{8}$/.test(x.tax_id)) throw new DbError(400, '統一編號為 8 碼數字');
  if (x.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x.email)) throw new DbError(400, 'Email 格式錯誤');
  return x;
}
async function log(client, id, action, note, user) {
  await client.query('INSERT INTO lb_quote_log (quote_id, action, note, user_code) VALUES ($1, $2, $3, $4)', [id, action, String(note || '').slice(0, 200), user.c]);
}
const canSee = (row, user) => user.t === 'E' || row.agent_code === user.c;

/** 存報價單：重新計價後存入；狀態依計價結果 */
async function saveQuote(body, user) {
  const insured = cleanInsured(body.insured);
  const input = body.input || {};
  const { product: p, result, vers } = await calc(String(body.product || ''), input);
  return tx(async (client) => {
    let id = body.id ? Number(body.id) : null;
    const status = STATUS_OF[result.status];
    if (id) {
      const { rows: [old] } = await client.query('SELECT * FROM lb_quote WHERE id = $1 FOR UPDATE', [id]);
      if (!old || !canSee(old, user)) throw new DbError(404, '找不到報價單');
      if (!EDITABLE.includes(old.status)) throw new DbError(409, `報價單${old.status}，不能修改`);
      await client.query(
        `UPDATE lb_quote SET product = $2, status = $3, insured = $4, period_from = $5, period_to = $6, input = $7, result = $8, premium = $9,
                param_vers = $10, updated_at = now() WHERE id = $1`,
        [id, p.code, status, insured, input.period_from, input.period_to, input, result, result.premium, vers]);
      await log(client, id, '修改', result.status, user);
      return { id, quote_no: old.quote_no, status, result };
    }
    const no = await nextQuoteNo(client, taipeiToday());
    const { rows: [n] } = await client.query(
      `INSERT INTO lb_quote (quote_no, product, status, agent_type, agent_code, agent_name, insured, period_from, period_to, input, result, premium, param_vers)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
      [no, p.code, status, user.t, user.c, user.n || '', insured, input.period_from, input.period_to, input, result, result.premium, vers]);
    id = Number(n.id);
    await log(client, id, '新增', result.status, user);
    return { id, quote_no: no, status, result };
  });
}

const rowOut = (r) => ({ ...r, id: Number(r.id), premium: r.premium === null ? null : Number(r.premium),
  final_premium: r.final_premium === null ? null : Number(r.final_premium), insured: json(r.insured), input: json(r.input), result: json(r.result), param_vers: json(r.param_vers) });

async function getQuote(id, user) {
  const [r] = await q(`SELECT qt.*, p.name AS product_name, p.template FROM lb_quote qt JOIN lb_product p ON p.code = qt.product WHERE qt.id = $1`, [id]);
  if (!r || !canSee(r, user)) throw new DbError(404, '找不到報價單');
  const logs = await q('SELECT action, note, user_code, at FROM lb_quote_log WHERE quote_id = $1 ORDER BY id', [id]);
  return { ...rowOut(r), logs };
}

async function listQuotes(f, user) {
  const where = [];
  const args = [];
  const add = (sql, v) => { args.push(v); where.push(sql.replace('?', `$${args.length}`)); };
  if (user.t !== 'E' || f.mine) add('qt.agent_code = ?', user.c);
  if (f.status) add('qt.status = ?', f.status);
  if (f.kw) {
    args.push(`%${f.kw}%`, f.kw);
    const a = args.length - 1, b = args.length;
    where.push(`(qt.quote_no ILIKE $${a} OR qt.insured->>'name' ILIKE $${a} OR qt.insured->>'tax_id' = $${b})`);
  }
  const rows = await q(
    `SELECT qt.id, qt.quote_no, qt.product, p.name AS product_name, qt.status, qt.agent_type, qt.agent_code, qt.agent_name,
            qt.insured->>'name' AS insured_name, qt.period_from, qt.period_to, qt.premium, qt.final_premium, qt.updated_at
       FROM lb_quote qt JOIN lb_product p ON p.code = qt.product
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY qt.id DESC LIMIT 300`, args);
  return rows.map((r) => ({ ...r, id: Number(r.id), premium: r.premium === null ? null : Number(r.premium), final_premium: r.final_premium === null ? null : Number(r.final_premium) }));
}

/** 確認報價／送核保：可投保 → 已確認；需核保 → 送核保 */
async function submitQuote(id, user, note) {
  return tx(async (client) => {
    const { rows: [r] } = await client.query('SELECT * FROM lb_quote WHERE id = $1 FOR UPDATE', [id]);
    if (!r || !canSee(r, user)) throw new DbError(404, '找不到報價單');
    if (r.status === '草稿') throw new DbError(409, '報價單還有需修正的項目，不能送出');
    if (!['可投保', '需核保'].includes(r.status)) throw new DbError(409, `報價單${r.status}，不能送出`);
    const to = r.status === '可投保' ? '已確認' : '送核保';
    await client.query(`UPDATE lb_quote SET status = $2, final_premium = $3, updated_at = now() WHERE id = $1`, [id, to, to === '已確認' ? r.premium : null]);
    await log(client, id, to, note, user);
    return { id, status: to };
  });
}

/** 核保（限公司業代）：通過（可調整保費）／拒保 */
async function underwrite(id, body, user) {
  if (user.t !== 'E') throw new DbError(403, '核保限公司人員');
  const decision = body.decision;
  if (!['approve', 'reject'].includes(decision)) throw new DbError(400, '請選擇核保結果');
  const note = String(body.note || '').trim();
  return tx(async (client) => {
    const { rows: [r] } = await client.query('SELECT * FROM lb_quote WHERE id = $1 FOR UPDATE', [id]);
    if (!r) throw new DbError(404, '找不到報價單');
    if (r.status !== '送核保') throw new DbError(409, `報價單${r.status}，不在核保中`);
    let prem = null;
    if (decision === 'approve') {
      prem = body.premium === undefined || body.premium === '' || body.premium === null ? (r.premium === null ? null : Number(r.premium)) : Number(body.premium);
      if (!Number.isInteger(prem) || prem <= 0) throw new DbError(400, '核保通過請輸入保費（正整數）');
    } else if (!note) throw new DbError(400, '拒保請輸入原因');
    const to = decision === 'approve' ? '核保通過' : '拒保';
    await client.query(`UPDATE lb_quote SET status = $2, final_premium = $3, uw_note = $4, uw_by = $5, uw_at = now(), updated_at = now() WHERE id = $1`,
      [id, to, prem, note.slice(0, 200), user.c]);
    await log(client, id, to, note || (prem !== null ? `保費 ${prem}` : ''), user);
    return { id, status: to, final_premium: prem };
  });
}

async function voidQuote(id, user, note) {
  return tx(async (client) => {
    const { rows: [r] } = await client.query('SELECT * FROM lb_quote WHERE id = $1 FOR UPDATE', [id]);
    if (!r || !canSee(r, user)) throw new DbError(404, '找不到報價單');
    if (['作廢', '已出單'].includes(r.status)) throw new DbError(409, `報價單${r.status}`);
    await client.query(`UPDATE lb_quote SET status = '作廢', updated_at = now() WHERE id = $1`, [id]);
    await log(client, id, '作廢', note, user);
    return { id, status: '作廢' };
  });
}

/** 複製報價單（另存新報價，例如核保後要改條件重報） */
async function copyQuote(id, user) {
  const r = await getQuote(id, user);
  return saveQuote({ product: r.product, insured: r.insured, input: r.input }, user);
}

// ── 費率參數（限公司業代）──
async function listParams() {
  const rows = await q('SELECT id, grp, version, eff_date, status, note, created_by, created_at FROM lb_param ORDER BY grp, version DESC');
  return rows.map((r) => ({ ...r, id: Number(r.id) }));
}
async function getParam(id) {
  const [r] = await q('SELECT * FROM lb_param WHERE id = $1', [id]);
  if (!r) throw new DbError(404, '找不到參數版本');
  return { ...r, id: Number(r.id), params: json(r.params) };
}
/** 新增草稿版本，或修改草稿 */
async function saveParam(body, user) {
  if (user.t !== 'E') throw new DbError(403, '費率參數限公司人員維護');
  const grp = String(body.grp || '');
  if (!PARAM_GROUPS.includes(grp)) throw new DbError(400, '參數群組錯誤');
  let params = body.params;
  if (typeof params === 'string') { try { params = JSON.parse(params); } catch (e) { throw new DbError(400, `參數 JSON 格式錯誤：${e.message}`); } }
  if (!params || typeof params !== 'object') throw new DbError(400, '缺少參數內容');
  // 用預設樣本試算一次，確認參數結構可用
  const probe = { PL: { sites: [{ industry: (params.industries || [{}])[0].code, county: '新北市', area: 50 }] }, EL: { elevators: [{ usage: (params.classes || [{}])[0].code, floors: 5, capacity: 6 }] },
    EM: { staff: [{ name: 't', cls: (params.classes || [{}])[0].code, salary: 30000 }] }, EC: { staff: [{ name: 't', cls: (params.classes || [{}])[0].code, limit: 100 }] } }[grp];
  if (R.GENERIC.includes(grp)) {
    const bad = R.validateGeneric(params);
    if (bad.length) throw new DbError(400, `參數結構錯誤：${bad.slice(0, 5).join('；')}`);
    const all = { ...(await activeParams()).params, [grp]: params };
    const code = params.products ? Object.keys(params.products)[0] : null;
    try {
      const gp = R.paramsFor(all, grp, code) || {};
      R.calc(grp, { product: code, period_from: '2027-01-01', period_to: '2028-01-01', limits: { ...(gp.basic || {}) }, f: {}, rows: [] }, all);
    } catch (e) { throw new DbError(400, `參數結構無法計價：${e.message}`); }
  }
  if (probe) {
    const all = { ...(await activeParams()).params, [grp]: params };
    try {
      R.calc(grp, { period_from: '2027-01-01', period_to: '2028-01-01', limits: { ...(params.basic || { person: 100, accident: 400, property: 100, aggregate: 1000 }) },
        deductible: (params.deductible || [[2500]])[0][0], ...probe }, all);
    } catch (e) { throw new DbError(400, `參數結構無法計價：${e.message}`); }
  }
  return tx(async (client) => {
    if (body.id) {
      const { rows: [r] } = await client.query('SELECT status, grp FROM lb_param WHERE id = $1 FOR UPDATE', [body.id]);
      if (!r) throw new DbError(404, '找不到參數版本');
      if (r.status !== '草稿') throw new DbError(409, '只有草稿可以修改；要改生效中的參數請另存新版本');
      await client.query('UPDATE lb_param SET params = $2, note = $3 WHERE id = $1', [body.id, params, String(body.note || '').slice(0, 100)]);
      return { id: Number(body.id) };
    }
    const { rows: [v] } = await client.query('SELECT COALESCE(max(version), 0) + 1 AS v FROM lb_param WHERE grp = $1', [grp]);
    const { rows: [n] } = await client.query(
      `INSERT INTO lb_param (grp, version, status, params, note, created_by) VALUES ($1, $2, '草稿', $3, $4, $5) RETURNING id`,
      [grp, Number(v.v), params, String(body.note || '').slice(0, 100), user.c]);
    return { id: Number(n.id), version: Number(v.v) };
  });
}
async function activateParam(id, effDate, user) {
  if (user.t !== 'E') throw new DbError(403, '費率參數限公司人員維護');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(effDate || ''))) throw new DbError(400, '請輸入生效日');
  return tx(async (client) => {
    const { rows: [r] } = await client.query('SELECT status FROM lb_param WHERE id = $1 FOR UPDATE', [id]);
    if (!r) throw new DbError(404, '找不到參數版本');
    if (r.status !== '草稿') throw new DbError(409, '只有草稿可以設為生效');
    await client.query(`UPDATE lb_param SET status = '生效', eff_date = $2 WHERE id = $1`, [id, effDate]);
    return { id, eff_date: effDate };
  });
}
async function deleteParam(id, user) {
  if (user.t !== 'E') throw new DbError(403, '費率參數限公司人員維護');
  const [r] = await q('SELECT status FROM lb_param WHERE id = $1', [id]);
  if (!r) throw new DbError(404, '找不到參數版本');
  if (r.status !== '草稿') throw new DbError(409, '只有草稿可以刪除');
  await q('DELETE FROM lb_param WHERE id = $1', [id]);
  return { id };
}

module.exports = {
  DbError, getPool, taipeiToday, init, activeParams, meta, listProducts, calc, saveQuote, getQuote, listQuotes, submitQuote, underwrite,
  voidQuote, copyQuote, listParams, getParam, saveParam, activateParam, deleteParam,
};
