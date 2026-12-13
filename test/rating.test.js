const test = require('node:test');
const assert = require('node:assert');
const R = require('../src/rating');

const year = { period_from: '2027-01-01', period_to: '2028-01-01' };
const basic = { person: 100, accident: 400, property: 100, aggregate: 1000 };

test('公共意外：基本保額、一年期＝類別基本保費', () => {
  const r = R.calc('PL', { ...year, limits: basic, deductible: 2500,
    sites: [{ industry: 'P11', county: '臺北市', area: 80, staff: 5, turnover: 500 }] });
  assert.deepStrictEqual(r.errors, []);
  assert.strictEqual(r.premium, 11414);
  assert.strictEqual(r.status, '可投保');
  assert.strictEqual(r.legal.basis.length, 0, '未達 300㎡ 不適用臺北市自治條例');
});

test('公共意外：臺北市餐廳 350㎡（法定 600/3000/300/6600）、因子、食品中毒附加條款', () => {
  const input = { ...year, limits: { person: 600, accident: 3000, property: 300, aggregate: 6600 }, deductible: 2500,
    sites: [{ industry: 'P21', county: '臺北市', area: 350, staff: 20, turnover: 3000, sprinkler: true }], riders: [{ code: 'FOOD' }] };
  const r = R.calc('PL', input);
  assert.deepStrictEqual(r.errors, []);
  // 每人 6 倍 → 3.9；每事故 3000/(400×6)=1.25 → 1.5 級 1.32；面積 1.2、員工 1.05、營業額 1.1、灑水 −5%
  const main = Math.round(24655 * 3.9 * 1.32 * 1.2 * 1.05 * 1.1 * 0.95);
  assert.strictEqual(r.main_premium, main);
  assert.strictEqual(r.riders[0].premium, Math.round(main * 0.1));
  assert.strictEqual(r.premium, main + Math.round(main * 0.1));
  assert.deepStrictEqual(r.legal.min, { person: 600, accident: 3000, property: 300, aggregate: 6600 });

  const low = R.calc('PL', { ...input, limits: { person: 300, accident: 1500, property: 200, aggregate: 3400 } });
  assert.strictEqual(low.status, '需修正');
  assert.strictEqual(low.errors.length, 4);
  assert.match(low.errors[0], /低於法定最低 600 萬元（臺北市消費場所/);
});

test('公共意外：個案核保（觀光遊樂業、面積超過級距、保額超過費率表）', () => {
  const r = R.calc('PL', { ...year, limits: { person: 300, accident: 3000, property: 200, aggregate: 6400 }, deductible: 2500,
    sites: [{ industry: 'P42', county: '新北市', area: 200 }] });
  assert.strictEqual(r.status, '需核保');
  assert.ok(r.uw.some((x) => /個案核保行業/.test(x)));
  const big = R.calc('PL', { ...year, limits: basic, deductible: 2500, sites: [{ industry: 'P01', county: '新北市', area: 5000 }] });
  assert.strictEqual(big.premium, null);
  assert.ok(big.uw.some((x) => /面積/.test(x)));
  const hi = R.calc('PL', { ...year, limits: { person: 2000, accident: 8000, property: 2000, aggregate: 20000 }, deductible: 2500,
    sites: [{ industry: 'P01', county: '新北市', area: 50 }] });
  assert.ok(hi.uw.some((x) => /保額倍數/.test(x)));
});

test('公共意外：短期、最低保費、自負額減費、多處所', () => {
  const r = R.calc('PL', { period_from: '2027-01-01', period_to: '2027-01-21', limits: basic, deductible: 10000,
    sites: [{ industry: 'P01', county: '新北市', area: 50 }, { industry: 'P11', county: '新北市', area: 50 }] });
  const main = Math.round((Math.round(9134 * 0.9) + Math.round(11414 * 0.9)) * 0.25);
  assert.strictEqual(main, 4624);
  assert.strictEqual(r.premium, 4624);
  assert.strictEqual(r.factors.short, 0.25);
  const tiny = R.calc('EM', { period_from: '2027-01-01', period_to: '2027-01-20', limits: { person: 20, accident: 100, aggregate: 200 }, deductible: 2500,
    staff: [{ name: '甲', cls: 'A', salary: 30000 }] });
  assert.strictEqual(tiny.main_premium, 500, '最低保費（120 元 → 500 元）');
  assert.match(R.calc('PL', { ...year, limits: basic, deductible: 3000, sites: [{ industry: 'P01', county: '新北市', area: 50 }] }).errors[0], /自負額/);
});

test('電梯：逐部、樓層與載客加費、短期 7 個月', () => {
  const r = R.calc('EL', { period_from: '2027-01-01', period_to: '2027-07-01', limits: basic, deductible: 2500,
    elevators: [{ usage: 'A', floors: 8, capacity: 8 }, { usage: 'C', floors: 23, capacity: 15 }] });
  assert.deepStrictEqual(r.errors, []);
  assert.deepStrictEqual(r.units.map((u) => u.premium), [3000, 9375]);
  assert.strictEqual(r.premium, Math.round(12375 * 0.7));
});

test('僱主意外：薪資 × 費率、保額 2 倍、未保勞保加 50%、丁類核保', () => {
  const lim = { person: 40, accident: 200, aggregate: 400 };
  const r = R.calc('EM', { ...year, limits: lim, deductible: 2500, staff: [
    { name: '王小明', cls: 'A', salary: 40000 }, { name: '李大同', cls: 'B', salary: 35000, labor: false }] });
  assert.deepStrictEqual(r.errors, []);
  assert.deepStrictEqual(r.units.map((u) => u.premium), [3552, 6993]);
  assert.strictEqual(r.premium, 10545);
  const d = R.calc('EM', { ...year, limits: lim, deductible: 2500, staff: [{ name: '張三', cls: 'D', salary: 40000 }] });
  assert.strictEqual(d.status, '需核保');
  assert.strictEqual(d.premium, null);
});

test('僱主補償契約：每人保額 × 職業類別費率', () => {
  const r = R.calc('EC', { ...year, staff: [{ name: 'A', cls: '1', limit: 200 }, { name: 'B', cls: '3', limit: 300 }] });
  assert.deepStrictEqual(r.errors, []);
  assert.strictEqual(r.premium, 2400 + 6000);
});

test('共通檢查', () => {
  const r = R.calc('PL', { period_from: '2027-01-01', period_to: '2026-12-01', limits: { person: 500, accident: 400, property: 100, aggregate: 1000 }, deductible: 2500, sites: [] });
  assert.ok(r.errors.includes('保險期間迄日要晚於起日'));
  assert.ok(r.errors.includes('請至少輸入一個營業處所'));
  assert.strictEqual(R.calc('XX', {}).errors.length, 1);
  assert.strictEqual(R.shortFactor(R.DEFAULT_PARAMS, '2027-01-01', '2027-04-15').factor, 0.55);
});
