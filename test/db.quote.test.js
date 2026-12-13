/**
 * 整合測試：商業責任保險報價（建表、計價、存檔、送出、核保、參數版本）
 */
const test = require('node:test');
const assert = require('node:assert');

process.env.DATABASE_URL = 'postgres://local/test?sslmode=disable';
const { run } = require('../src/handlers');
const A = require('../src/auth');
const db = require('../src/db');

const cookie = (t, c) => ({ host: 'localhost:3000', cookie: A.sessionCookie({ t, c, n: '' }, { host: 'localhost' }).split(';')[0] });
const E = cookie('E', 'E00001');
const B = cookie('B', 'B00001');
const api = (h, method, x) => run('quote', method === 'GET' ? { method, query: x, headers: h } : { method, body: x, headers: h });
const today = db.taipeiToday();
const nextYear = `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`;
const roc = (iso) => `${Number(iso.slice(0, 4)) - 1911}${iso.slice(5, 7)}${iso.slice(8, 10)}`;
const basic = { person: 100, accident: 400, property: 100, aggregate: 1000 };
const insured = { name: '藍天測試商行', tax_id: '12345678', contact: '王小明', phone: '02-12345678' };
const plInput = (over = {}) => ({ period_from: roc(today), period_to: roc(nextYear), limits: basic, deductible: 2500,
  sites: [{ name: '本店', industry: 'P11', county: '新北市', area: 80, staff: 5, turnover: 500 }], ...over });

test.after(() => { db.getPool().end(); setTimeout(() => process.exit(process.exitCode || 0), 50); });

test('報價流程', async () => {
  await db.getPool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
  let r = await run('init', { method: 'GET' });
  assert.strictEqual(r.status, 200, JSON.stringify(r.data));
  assert.deepStrictEqual(r.data.seeded, Object.keys(require('../src/rating').DEFAULT_PARAMS));
  assert.strictEqual(r.data.seeded.length, 21);
  r = await run('init', { method: 'GET' });
  assert.deepStrictEqual(r.data.seeded, [], '可重複執行');

  assert.strictEqual((await api({ host: 'localhost' }, 'GET', { op: 'meta' })).status, 401);
  const meta = (await api(B, 'GET', { op: 'meta' })).data;
  assert.strictEqual(meta.products.length, 31);
  assert.strictEqual(meta.products.filter((p) => p.enabled).length, 31);
  assert.strictEqual(meta.params.PL.classes[0].base, 9134);
  assert.strictEqual(meta.user.type, 'B');

  // 試算
  r = await api(B, 'POST', { op: 'calc', product: 'PL01', input: plInput() });
  assert.strictEqual(r.data.result.premium, 11414);
  assert.deepStrictEqual(r.data.vers, { PL: 1, SHORT: 1, LEGAL: 1 });
  r = await api(B, 'POST', { op: 'calc', product: 'PL04', input: plInput() });
  assert.match(r.data.result.errors.join(), /限 P22/);
  assert.strictEqual((await api(B, 'POST', { op: 'calc', product: 'ZZ01', input: {} })).status, 404, '商品不存在');
  // 第二批：個案核保商品 → 存檔需核保，送核保後核保人員輸入保費
  r = await api(B, 'POST', { op: 'save', product: 'DO01', insured: { name: '測試科技' }, input: { period_from: '1160101', period_to: '1170101', retro_date: '2027-01-01',
    limits: { aggregate: 5000 }, f: { listed: 'L', capital: 100000, revenue: 50000 }, rows: [] } });
  assert.deepStrictEqual([r.data.status, r.data.result.premium], ['需核保', null], JSON.stringify(r.data));
  const qd = r.data.id;
  assert.strictEqual((await api(B, 'POST', { op: 'submit', id: qd })).data.status, '送核保');
  assert.match((await api(E, 'POST', { op: 'uw', id: qd, decision: 'approve' })).data.error, /保費/);
  assert.strictEqual((await api(E, 'POST', { op: 'uw', id: qd, decision: 'approve', premium: 250000 })).data.final_premium, 250000);
  // 參數驗證：第二批群組結構錯誤會擋
  const ps0 = (await api(E, 'GET', { op: 'params' })).data;
  const tr = (await api(E, 'GET', { op: 'param', id: ps0.find((x) => x.grp === 'TR').id })).data.params;
  assert.strictEqual((await api(E, 'POST', { op: 'paramsave', grp: 'TR', params: { ...tr, rater: 'nope' } })).status, 400);
  assert.strictEqual((await api(E, 'POST', { op: 'paramsave', grp: 'TR', params: tr, note: '複製' })).status, 200);

  // 存檔：需修正 → 草稿，不能送出
  r = await api(B, 'POST', { op: 'save', product: 'PL01', insured, input: plInput({ deductible: 3000 }) });
  assert.strictEqual(r.status, 200, JSON.stringify(r.data));
  assert.strictEqual(r.data.status, '草稿');
  assert.match(r.data.quote_no, new RegExp(`^LQ${roc(today)}002$`));
  const q1 = r.data.id;
  assert.match((await api(B, 'POST', { op: 'submit', id: q1 })).data.error, /需修正/);
  r = await api(B, 'POST', { op: 'save', id: q1, product: 'PL01', insured, input: plInput() });
  assert.strictEqual(r.data.status, '可投保');
  r = await api(B, 'POST', { op: 'submit', id: q1 });
  assert.strictEqual(r.data.status, '已確認');
  assert.strictEqual((await api(B, 'GET', { op: 'quote', id: q1 })).data.final_premium, 11414);
  assert.strictEqual((await api(B, 'POST', { op: 'save', id: q1, product: 'PL01', insured, input: plInput() })).status, 409, '已確認不能改');
  assert.strictEqual((await api(B, 'POST', { op: 'save', product: 'PL01', insured: { name: '' }, input: plInput() })).status, 400);

  // 需核保（觀光遊樂業）→ 送核保 → 核保
  r = await api(E, 'POST', { op: 'save', product: 'PL05', insured: { name: '藍天樂園' },
    input: plInput({ limits: { person: 300, accident: 3000, property: 200, aggregate: 6400 }, sites: [{ industry: 'P42', county: '新北市', area: 2000 }] }) });
  assert.strictEqual(r.data.status, '需核保');
  const q2 = r.data.id;
  assert.strictEqual((await api(B, 'GET', { op: 'quote', id: q2 })).status, 404, '保經業代看不到別人的報價');
  assert.strictEqual((await api(E, 'POST', { op: 'submit', id: q2 })).data.status, '送核保');
  assert.strictEqual((await api(B, 'POST', { op: 'uw', id: q2, decision: 'approve', premium: 80000 })).status, 403);
  assert.match((await api(E, 'POST', { op: 'uw', id: q2, decision: 'reject' })).data.error, /原因/);
  r = await api(E, 'POST', { op: 'uw', id: q2, decision: 'approve', premium: 86000, note: '依現場勘查' });
  assert.deepStrictEqual([r.data.status, r.data.final_premium], ['核保通過', 86000]);
  const d2 = (await api(E, 'GET', { op: 'quote', id: q2 })).data;
  assert.deepStrictEqual(d2.logs.map((l) => l.action), ['新增', '送核保', '核保通過']);

  // 清單：保經只看自己的；複製、作廢
  assert.deepStrictEqual((await api(B, 'GET', { op: 'quotes' })).data.map((x) => x.id), [q1, qd]);
  assert.strictEqual((await api(E, 'GET', { op: 'quotes', kw: '樂園' })).data.length, 1);
  r = await api(E, 'POST', { op: 'copy', id: q2 });
  assert.strictEqual(r.data.status, '需核保');
  assert.strictEqual((await api(E, 'POST', { op: 'void', id: r.data.id })).data.status, '作廢');

  // 電梯、僱主
  r = await api(B, 'POST', { op: 'save', product: 'EL01', insured, input: { period_from: roc(today), period_to: roc(nextYear), limits: basic, deductible: 2500,
    elevators: [{ usage: 'B', floors: 12, capacity: 11 }] } });
  assert.deepStrictEqual([r.data.status, r.data.result.premium], ['可投保', Math.round(4500 * 1.15)]);
  r = await api(B, 'POST', { op: 'save', product: 'EM01', insured, input: { period_from: roc(today), period_to: roc(nextYear),
    limits: { person: 20, accident: 100, aggregate: 200 }, deductible: 2500, staff: [{ name: '甲', cls: 'C', salary: 30000 }] } });
  assert.deepStrictEqual([r.data.status, r.data.result.premium], ['可投保', 2880]);

  // 參數版本：新草稿 → 生效 → 計價改用新版本
  const ps = (await api(E, 'GET', { op: 'params' })).data;
  const pl1 = ps.find((p) => p.grp === 'PL');
  const cur = (await api(E, 'GET', { op: 'param', id: pl1.id })).data.params;
  assert.strictEqual((await api(B, 'POST', { op: 'paramsave', grp: 'PL', params: cur })).status, 403);
  assert.match((await api(E, 'POST', { op: 'paramsave', grp: 'PL', params: '{bad' })).data.error, /JSON/);
  cur.classes[1].base = 12000;
  r = await api(E, 'POST', { op: 'paramsave', grp: 'PL', params: cur, note: '乙類調整' });
  assert.deepStrictEqual(r.data.version, 2);
  assert.strictEqual((await api(B, 'POST', { op: 'calc', product: 'PL01', input: plInput() })).data.result.premium, 11414, '草稿不影響');
  assert.strictEqual((await api(E, 'POST', { op: 'paramon', id: r.data.id, eff_date: roc(today) })).status, 200);
  r = await api(B, 'POST', { op: 'calc', product: 'PL01', input: plInput() });
  assert.deepStrictEqual([r.data.result.premium, r.data.vers.PL], [12000, 2]);
  assert.strictEqual((await api(E, 'POST', { op: 'paramdel', id: pl1.id })).status, 409, '生效中不能刪');
  assert.strictEqual((await api(B, 'GET', { op: 'quote', id: q1 })).data.param_vers.PL, 1, '舊報價保留當時版本');

  // 舊版參數（沒有承租人火災保額上限）→ init 另存新版本生效
  await db.getPool().query(`UPDATE lb_param SET params = jsonb_set(params, '{riders}', (SELECT jsonb_agg(r - 'max_limit' - 'sanity_limit' - 'eligible') FROM jsonb_array_elements(params->'riders') r)) WHERE grp = 'PL' AND version = 2`);
  r = await run('init', { method: 'GET' });
  assert.deepStrictEqual(r.data.upgraded, ['PL v3']);
  assert.deepStrictEqual((await run('init', { method: 'GET' })).data.upgraded, [], '只升級一次');
  r = await api(B, 'POST', { op: 'calc', product: 'PL01', input: plInput({ sites: [{ industry: 'P11', county: '新北市', area: 80, tenure: '承租' }], riders: [{ code: 'TENANT', limit: 30000 }] }) });
  assert.deepStrictEqual([r.data.result.status, r.data.vers.PL], ['需核保', 3]);
  r = await api(B, 'POST', { op: 'calc', product: 'PL01', input: plInput({ sites: [{ industry: 'P11', county: '新北市', area: 80, tenure: '承租' }], riders: [{ code: 'TENANT', limit: 100000000 }] }) });
  assert.match((await api(B, 'POST', { op: 'calc', product: 'PL01', input: plInput({ riders: [{ code: 'FOOD' }] }) })).data.result.errors.join(), /食品中毒責任附加條款：不適用/);
  assert.match(r.data.result.errors.join(), /萬元」為單位/);
});
