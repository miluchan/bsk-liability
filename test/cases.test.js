/**
 * 案例測試：test/cases/*.txt（依報價畫面段落撰寫的文字案例，可由 AI 產生）
 * → 解析（與畫面「匯入案例」同一支 caseparse.js）→ 計價引擎 → 比對 [預期結果]
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const CP = require('../public/caseparse.js');
const R = require('../src/rating.js');
const { PRODUCTS } = require('../src/schema.js');

const meta = { products: PRODUCTS.map(([code, name, , grp, enabled]) => ({ code, name, grp, enabled })), params: R.DEFAULT_PARAMS };
const dir = path.join(__dirname, 'cases');

for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.txt')).sort()) {
  const cases = CP.parse(fs.readFileSync(path.join(dir, f), 'utf8'), meta);
  for (const c of cases) {
    test(`${f}｜${c.name}`, () => {
      assert.deepStrictEqual(c.errors, [], `案例解析錯誤：${c.errors.join('；')}`);
      const grp = meta.products.find((p) => p.code === c.product).grp;
      const r = R.calc(grp, c.input, R.DEFAULT_PARAMS);
      const bad = CP.compare(c.expect, r).filter((x) => !x.ok);
      assert.ok(Object.keys(c.expect).length, '案例沒有 [預期結果]');
      assert.deepStrictEqual(bad, [], bad.map((x) => `${x.item}：預期 ${x.expect}，實際 ${x.actual}`).join('\n'));
    });
  }
}
