/**
 * 商業責任保險 B2B 報價 API（Vercel Functions 與本機 server.js 共用）
 * 每個 handler 收 { method, query, body, headers }，回傳 { status, data, headers? }
 */
const db = require('./db');
const A = require('./auth');

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const ok = (data) => ({ status: 200, data });
const need = (method, allowed) => { if (!allowed.includes(method)) throw new HttpError(405, `不支援 ${method}`); };
function requireUser(headers) {
  const u = A.currentUser(headers);
  if (!u) throw new HttpError(401, '請先由產險系統登入');
  return u;
}
function isoDate(v) {
  const s = String(v || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (/^\d{7}$/.test(s)) return `${Number(s.slice(0, 3)) + 1911}-${s.slice(3, 5)}-${s.slice(5, 7)}`;
  return null;
}
/** 畫面送來的保險期間可為民國 7 碼 */
function normInput(input = {}) {
  const x = { ...input };
  x.period_from = isoDate(x.period_from) || x.period_from;
  x.period_to = isoDate(x.period_to) || x.period_to;
  return x;
}

const handlers = {
  /**
   * 登入 /api/auth：POST { action:'sso', token }／GET（目前登入者）／POST { action:'logout' }
   */
  async auth({ method, body, headers }) {
    need(method, ['GET', 'POST']);
    if (method === 'GET') {
      const u = A.currentUser(headers);
      if (!u) return { status: 401, data: { error: '請先由產險系統登入', login: `${A.PORTAL_URL}/login?next=/menu` } };
      return ok({ type: u.t, code: u.c, name: u.n, menu: `${A.PORTAL_URL}/menu` });
    }
    if (body.action === 'logout') return { status: 200, data: { ok: true }, headers: { 'Set-Cookie': A.clearCookie(headers) } };
    if (body.action !== 'sso') throw new HttpError(400, '不支援的動作');
    const r = await A.verifyPortalToken(String(body.token || '').slice(0, 600));
    if (r.error) return { status: 401, data: { error: r.error, login: `${A.PORTAL_URL}/login?next=/menu` } };
    return { status: 200, data: { ok: true }, headers: { 'Set-Cookie': A.sessionCookie(r.user, headers) } };
  },

  /**
   * 報價 /api/quote?op=…
   * GET  meta                         商品、目前生效的費率參數（選單用）
   * GET  quotes[&status&kw&mine]      報價單清單（保經業代只看自己的）
   * GET  quote&id                     報價單內容＋紀錄
   * GET  params / param&id            費率參數版本
   * POST { op:'calc', product, input }                  試算（不存）
   * POST { op:'save', id?, product, insured, input }    存報價單（重新計價）
   * POST { op:'submit', id, note }    可投保 → 已確認；需核保 → 送核保
   * POST { op:'uw', id, decision:'approve'|'reject', premium, note }   核保（限公司業代）
   * POST { op:'void', id, note } / { op:'copy', id }
   * POST { op:'paramsave', id?, grp, params, note } / { op:'paramon', id, eff_date } / { op:'paramdel', id }   費率參數（限公司業代）
   */
  async quote({ method, query, body, headers }) {
    need(method, ['GET', 'POST']);
    const user = requireUser(headers);
    if (method === 'GET') {
      switch (query.op) {
        case 'meta': return ok({ ...(await db.meta()), user: { type: user.t, code: user.c, name: user.n } });
        case 'quotes': return ok(await db.listQuotes({ status: query.status || '', kw: String(query.kw || '').trim().slice(0, 40), mine: query.mine === '1' }, user));
        case 'quote': return ok(await db.getQuote(Number(query.id), user));
        case 'params': return ok(await db.listParams());
        case 'param': return ok(await db.getParam(Number(query.id)));
        default: throw new HttpError(400, '不支援的查詢');
      }
    }
    switch (body.op) {
      case 'calc': {
        const r = await db.calc(String(body.product || ''), normInput(body.input));
        return ok({ result: r.result, vers: r.vers });
      }
      case 'save': return ok(await db.saveQuote({ ...body, input: normInput(body.input) }, user));
      case 'submit': return ok(await db.submitQuote(Number(body.id), user, body.note));
      case 'uw': return ok(await db.underwrite(Number(body.id), body, user));
      case 'void': return ok(await db.voidQuote(Number(body.id), user, body.note));
      case 'copy': return ok(await db.copyQuote(Number(body.id), user));
      case 'paramsave': return ok(await db.saveParam(body, user));
      case 'paramon': {
        const d = isoDate(body.eff_date);
        if (!d) throw new HttpError(400, '生效日格式錯誤（民國 7 碼）');
        return ok(await db.activateParam(Number(body.id), d, user));
      }
      case 'paramdel': return ok(await db.deleteParam(Number(body.id), user));
      default: throw new HttpError(400, '不支援的動作');
    }
  },

  /** 建表、預設參數（可重複執行） */
  async init({ method }) {
    need(method, ['GET', 'POST']);
    return ok(await db.init());
  },
};

async function run(name, { method, query = {}, body = {}, headers = {} }) {
  try {
    const h = handlers[name];
    if (!h) throw new HttpError(404, 'API not found');
    return await h({ method, query, body: body || {}, headers: headers || {} });
  } catch (e) {
    if (e.status) return { status: e.status, data: { error: e.message } };
    console.error(e);
    return { status: 500, data: { error: e.code ? `資料庫錯誤：${e.message}` : (e.message || '系統錯誤') } };
  }
}

function vercel(name) {
  return async (req, res) => {
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch (_) { body = {}; } }
    const r = await run(name, { method: req.method, query: req.query || {}, body, headers: req.headers || {} });
    res.setHeader('Cache-Control', 'no-store');
    for (const [k, v] of Object.entries(r.headers || {})) res.setHeader(k, v);
    res.status(r.status).json(r.data);
  };
}

module.exports = { run, vercel, handlers };
