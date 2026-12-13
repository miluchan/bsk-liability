/**
 * 整合測試：測試案例庫（匯入、執行、設為基準、啟用、草稿參數預覽、AI 產生）
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

process.env.DATABASE_URL = 'postgres://local/test?sslmode=disable';
const { run } = require('../src/handlers');
const A = require('../src/auth');
const db = require('../src/db');

const cookie = (t, c) => ({ host: 'localhost:3000', cookie: A.sessionCookie({ t, c, n: '' }, { host: 'localhost' }).split(';')[0] });
const E = cookie('E', 'E00001');
const B = cookie('B', 'B00001');
const api = (h, method, x) => run('test', method === 'GET' ? { method, query: x, headers: h } : { method, body: x, headers: h });
const BATCH = fs.readFileSync(path.join(__dirname, 'cases', 'liability-batch1.txt'), 'utf8');

test.after(() => { db.getPool().end(); setTimeout(() => process.exit(process.exitCode || 0), 50); });

test('測試案例庫', async () => {
  await db.getPool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
  await run('init', { method: 'GET' });
  assert.strictEqual((await api(B, 'GET', { op: 'cases' })).status, 403, '保經業代不能用');

  // 匯入 16 案（含預期結果）→ 草稿；整組執行沒有啟用案例會擋
  let r = await api(E, 'POST', { op: 'import', text: BATCH, suite: '第一批', source: '匯入' });
  assert.strictEqual(r.status, 200, JSON.stringify(r.data));
  assert.strictEqual(r.data.saved.length, 16);
  assert.match((await api(E, 'POST', { op: 'run', suite: '第一批' })).data.error, /沒有可執行/);
  const ids = r.data.saved.map((x) => x.id);
  assert.strictEqual((await api(E, 'POST', { op: 'status', ids, status: '啟用' })).status, 200);
  r = await api(E, 'POST', { op: 'run', suite: '第一批' });
  assert.deepStrictEqual([r.data.total, r.data.passed, r.data.failed, r.data.nobase], [16, 16, 0, 0], JSON.stringify(r.data.detail.filter((d) => !d.pass)));

  // 匯入時解析失敗的不存
  r = await api(E, 'POST', { op: 'import', text: '[案例 壞]\n商品: XX99\n', suite: '第一批' });
  assert.deepStrictEqual([r.data.saved.length, r.data.skipped.length], [0, 1]);

  // 沒有預期結果的案例（模擬 AI 產生）：執行 → 未設基準；不能啟用；設為基準 → 寫入預期並啟用
  const noExp = `[案例 AI-01 零售店基本]\n商品: PL01\n要保人（被保險人）: 測試商行\n保險期間與保額: 1160101、1170101、100、400、100、1000\n營業處所:\n1.本店、新北市、一般零售店舖、80、承租\n自負額與試算: 2500`;
  r = await api(E, 'POST', { op: 'import', text: noExp, suite: 'AI', source: 'AI' });
  const aid = r.data.saved[0].id;
  r = await api(E, 'POST', { op: 'run', ids: [aid] });
  assert.strictEqual(r.data.nobase, 1);
  assert.match((await api(E, 'POST', { op: 'status', ids: [aid], status: '啟用' })).data.error, /沒有 \[預期結果\]/);
  r = await api(E, 'POST', { op: 'baseline', ids: [aid] });
  assert.deepStrictEqual(r.data.done, [aid]);
  const c = (await api(E, 'GET', { op: 'case', id: aid })).data;
  assert.strictEqual(c.status, '啟用');
  assert.match(c.body, /\[預期結果\]\n# 基準：.*E00001 確認（參數 .*PL v1/);
  assert.match(c.body, /狀態: 可投保\n保費: 11414\n主保費: 11414/);
  assert.match(c.body, /提醒包含|保費: 11414/);

  // 修改案例 → 最近結果清空；改壞（商品不存在）會擋
  assert.match((await api(E, 'POST', { op: 'save', id: aid, body: '商品: ZZ', suite: 'AI' })).data.error, /無法解析/);

  // 費率草稿預覽：乙類基本保費調高 → 零售店案例不符，但不更新案例最近結果
  const ps = (await run('quote', { method: 'GET', query: { op: 'params' }, headers: E })).data;
  const pl = ps.find((p) => p.grp === 'PL');
  const params = (await run('quote', { method: 'GET', query: { op: 'param', id: pl.id }, headers: E })).data.params;
  params.classes[1].base = 12000;
  const d = (await run('quote', { method: 'POST', body: { op: 'paramsave', grp: 'PL', params, note: '試調' }, headers: E })).data;
  r = await api(E, 'POST', { op: 'run', draft_id: d.id });
  assert.strictEqual(r.data.params_note, 'PL v2（草稿）');
  assert.ok(r.data.failed >= 3, `應有案例受影響：${r.data.failed}`);
  const f2 = r.data.detail.find((x) => x.name === 'TC02 一般零售店（基本保額）');
  assert.deepStrictEqual(f2.fails.map((x) => [x.item, x.expect, x.actual]), [['應收保費', 11414, 12000]]);
  const list = (await api(E, 'GET', { op: 'cases', suite: '第一批' })).data;
  assert.ok(list.cases.every((x) => x.last_pass === true), '草稿預覽不改案例最近結果');
  assert.deepStrictEqual(list.suites.map((s) => [s.suite, s.n]), [['AI', 1], ['第一批', 16]]);

  // 紀錄、匯出、停用、刪除
  r = await api(E, 'GET', { op: 'runs' });
  assert.strictEqual(r.data.length, 3);
  assert.strictEqual((await api(E, 'GET', { op: 'run', id: r.data[0].id })).data.detail.length, 17);
  r = await api(E, 'GET', { op: 'export', suite: 'AI' });
  assert.match(r.data.text, /^\[案例 AI-01 零售店基本\]/);
  await api(E, 'POST', { op: 'status', ids: [aid], status: '停用' });
  assert.strictEqual((await api(E, 'POST', { op: 'run' })).data.total, 16, '停用的不執行');
  await api(E, 'POST', { op: 'delete', ids: [aid] });
  assert.strictEqual((await api(E, 'GET', { op: 'cases' })).data.cases.length, 16);

  // AI 產生：沒有金鑰 → 提示；有金鑰（模擬 API 回應）→ 回傳案例文字並解析
  delete process.env.ANTHROPIC_API_KEY;
  assert.match((await api(E, 'POST', { op: 'ai', product: 'PL01', count: 2, focus: '泳池' })).data.error, /ANTHROPIC_API_KEY/);
  process.env.ANTHROPIC_API_KEY = 'test-key';
  let sent;
  global.fetch = async (url, opt) => {
    sent = JSON.parse(opt.body);
    return { ok: true, json: async () => ({ content: [{ type: 'text', text: '```\n[案例 AI-泳池-01 民宿有泳池]\n商品: PL04\n要保人（被保險人）: 測試民宿\n保險期間與保額: 1160101、1170101、300、1500、200、3400\n營業處所:\n1.本館、宜蘭縣、旅館、民宿、200、6、800、自有、0、1、0\n附加條款: 游泳池責任附加條款\n自負額與試算: 2500\n[預期結果]\n狀態: 可投保\n```' }] }) };
  };
  r = await api(E, 'POST', { op: 'ai', product: 'PL04', count: 1, focus: '泳池附加條款' });
  assert.strictEqual(r.status, 200, JSON.stringify(r.data));
  assert.deepStrictEqual(r.data.cases.map((x) => [x.name, x.product, x.status, x.errors.length]), [['AI-泳池-01 民宿有泳池', 'PL04', '可投保', 0]]);
  assert.ok(!/```/.test(r.data.text));
  assert.match(sent.system, /游泳池責任附加條款（處所要有游泳池）/);
  assert.match(sent.system, /臺北市 \d+㎡/);
  assert.match(sent.messages[0].content, /泳池附加條款/);
  global.fetch = async () => ({ ok: false, status: 401, json: async () => ({ error: { message: 'invalid x-api-key' } }) });
  assert.match((await api(E, 'POST', { op: 'ai', count: 1 })).data.error, /invalid x-api-key/);
});
