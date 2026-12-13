/**
 * 測試案例解析（瀏覽器與 Node 共用）
 *
 * 把「依畫面段落標題撰寫」的文字案例轉成報價輸入資料，供：
 *   1. 報價畫面「匯入案例」→ 自動帶入各欄位（Output Function）
 *   2. 單元測試（test/cases.test.js）→ 直接送計價引擎比對預期結果
 *
 * 案例格式（一個檔案可放多個案例，用 [案例 名稱] 分隔）：
 *   [案例 PL-01 一般零售店]
 *   商品: PL01 營業處所公共意外責任保險
 *   要保人（被保險人）: 名稱、統編、聯絡人、電話、地址、Email
 *   保險期間與保額: 起日、迄日、每人、每事故、財損、最高（萬元）
 *   營業處所:
 *   1.處所名稱、縣市、行業、面積、員工數、年營業額(萬)、[自有|承租]、[自動灑水]、[火警自動警報]、[消防檢查缺失]、車位、泳池、招牌
 *   電梯明細:
 *   1.電梯名稱、用途類別、樓層數、載客人數
 *   員工名冊:
 *   1.姓名、職稱、職業類別、月薪（僱主補償契約為個人保額萬元）、勞保是/否
 *   附加條款: 名稱、名稱(保額:5000萬)
 *   自負額與試算: 2500
 *   （樣板 B 超額、C～G 另用）
 *   追溯日: 1150101                       ← 索賠基礎制商品
 *   投保資料:                              ← 每行「欄位名稱: 值」，或一行多組用「、」分隔；勾選寫 是／否；選項寫代碼或名稱
 *   預估國內銷售額（萬）: 3000、銷售地區: 含外銷
 *   產品明細: / 醫師名冊: / 行程明細: / 人數明細:   ← 依畫面明細欄位順序，每筆一行
 *   1.餅乾、2、3000、1000
 *   [預期結果]
 *   狀態: 可投保 | 需核保 | 需修正
 *   保費: 11414
 *   主保費: 11414
 *   附加條款保費: 食品中毒責任附加條款=1141
 *   錯誤包含: 低於法定最低
 *   核保包含: 超過自動報價上限
 *   提醒包含: 食品中毒
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CaseParse = factory();
}(typeof self !== 'undefined' ? self : this, () => {
  const norm = (s) => String(s || '').replace(/台/g, '臺').replace(/[\s　]/g, '').replace(/[（(].*?[)）]/g, '');
  const toNum = (s) => {
    const t = String(s || '').replace(/[,，\s]/g, '');
    if (t === '') return null;
    const n = Number(t);
    return Number.isFinite(n) ? n : null;
  };
  const splitItems = (s) => String(s || '').split(/[、，,;；\t]/).map((x) => x.trim()).filter((x) => x !== '');
  const rocToIso = (s) => {
    const t = String(s || '').replace(/[/.\-\s]/g, '');
    if (/^\d{7}$/.test(t)) return `${Number(t.slice(0, 3)) + 1911}-${t.slice(3, 5)}-${t.slice(5, 7)}`;
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    return null;
  };
  /** 金額（萬元）：可寫 5000、5000萬、1億、50000000元；沒寫單位且 ≥ 100000 視為「元」並提醒 */
  function wan(s, warns, label) {
    const t = String(s || '').replace(/[,，\s]/g, '');
    let m;
    if ((m = t.match(/^([\d.]+)億(?:([\d.]+)萬)?元?$/))) return Number(m[1]) * 10000 + (m[2] ? Number(m[2]) : 0);
    if ((m = t.match(/^([\d.]+)萬元?$/))) return Number(m[1]);
    if ((m = t.match(/^([\d.]+)元$/))) return Number(m[1]) / 10000;
    const n = toNum(t);
    if (n !== null && n >= 100000) { warns.push(`${label}「${s}」單位不明，視為「元」換算為 ${n / 10000} 萬元`); return n / 10000; }
    return n;
  }

  const SECTIONS = [
    ['product', /^商品/], ['insured', /^要保人/], ['period', /^保險期間/], ['sites', /^(營業)?處所/], ['elevators', /^電梯/],
    ['staff', /^(員工|人員)名冊/], ['riders', /^附加條款/], ['deductible', /^自負額/],
    ['retro', /^追溯日/], ['form', /^(投保資料|問卷)/], ['rows', /(明細|名冊|清單)$/],
  ];
  const EXPECT_KEYS = [['status', /^狀態/], ['premium', /^(應收)?保費$/], ['main', /^主(保險)?保費/], ['riders', /^附加條款保費/],
    ['errors', /^錯誤包含/], ['uw', /^核保包含/], ['warnings', /^提醒包含/], ['legal', /^法定最低/]];

  /** 文字 → 多個案例的原始段落 */
  function splitCases(text) {
    const lines = String(text || '').replace(/^﻿/, '').split(/\r?\n/);
    const cases = [];
    let cur = null;
    const start = (name) => { cur = { name: name || `案例 ${cases.length + 1}`, sec: {}, expect: {}, mode: 'input', last: null }; cases.push(cur); };
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || /^(#|\/\/)/.test(line)) continue;
      let m;
      if ((m = line.match(/^\[\s*案例\s*(.*?)\]$/))) { start(m[1].trim()); continue; }
      if (!cur) start('');
      if (/^\[\s*(預期|期望)結果\s*\]$/.test(line)) { cur.mode = 'expect'; continue; }
      if (/^\[.*\]$/.test(line)) { cur.mode = 'input'; continue; } // [輸入欄位] 等標題
      const kv = line.match(/^([^:：]+?)\s*[:：]\s*(.*)$/);
      if (cur.mode === 'expect') {
        if (kv) {
          const k = EXPECT_KEYS.find(([, re]) => re.test(kv[1].trim()));
          if (k) { (cur.expect[k[0]] = cur.expect[k[0]] || []).push(kv[2].trim()); continue; }
        }
        continue;
      }
      const head = kv ? SECTIONS.find(([, re]) => re.test(kv[1].trim())) : SECTIONS.find(([, re]) => re.test(line));
      if (head && (kv || (line.length <= 14 && !/[、，,]/.test(line)))) {
        cur.last = head[0];
        cur.sec[head[0]] = cur.sec[head[0]] || [];
        const rest = kv ? kv[2].trim() : '';
        if (rest) cur.sec[head[0]].push(rest);
        continue;
      }
      if (cur.last) cur.sec[cur.last].push(line);
    }
    return cases;
  }

  /** 欄位值：選項可寫代碼或名稱；勾選寫 是／否 */
  function fieldVal(d, v, W, where) {
    const t = String(v ?? '').trim();
    if (d.type === 'check') return /^(是|有|Y|YES|1|true|v|✓)$/i.test(t);
    if (d.type === 'num' || d.type === 'int') { const n = /萬|億/.test(t) ? wan(t, W, d.label) : toNum(t.replace(/[元人天次層公秉㎡]/g, '')); return n === null ? t : n; }
    if (d.type === 'date') return rocToIso(t) || t;
    if (d.type === 'select') {
      const o = d.options.find(([k, l]) => String(k).toUpperCase() === t.toUpperCase() || norm(l) === norm(t) || norm(l).replace(/^\w+/, '') === norm(t) || norm(l).includes(norm(t)) && norm(t).length >= 2);
      if (!o) W.push(`${where}${d.label}「${t}」無法辨識`);
      return o ? o[0] : t;
    }
    return t;
  }
  /** 樣板 B 超額～G：投保資料（標籤: 值）與明細（依欄位順序） */
  function parseGeneric(c, GP, out, W, E) {
    const f = {};
    const lines = (c.sec.form || []).flatMap((l) => l.split(/[；;]/));
    for (const l of lines) {
      for (const part of (l.match(/[:：=＝]/g) || []).length > 1 ? l.split(/[、，,](?=[^、，,:：=＝]+[:：=＝])/) : [l]) {
        const m = part.match(/^\s*(.+?)\s*[:：=＝]\s*(.*)$/);
        if (!m) { if (part.trim()) W.push(`投保資料「${part.trim()}」沒有「欄位: 值」`); continue; }
        const d = (GP.form || []).find((x) => norm(x.label) === norm(m[1]) || x.k === m[1].trim() || norm(x.label).startsWith(norm(m[1])));
        if (!d) { W.push(`投保資料欄位「${m[1]}」找不到`); continue; }
        f[d.k] = fieldVal(d, m[2], W, '');
      }
    }
    out.input.f = f;
    if (GP.rows) {
      out.input.rows = (c.sec.rows || []).map((l) => l.replace(/^\d+\s*[.、．)]\s*/, '')).filter(Boolean).map((l, i) => {
        const t = l.split(/[、，,\t]/).map((x) => x.trim()); // 明細依欄位位置，空欄要保留
        const r = {};
        GP.rows.cols.forEach((col, j) => { if (t[j] !== undefined && t[j] !== '') r[col.k] = fieldVal(col, t[j], W, `${GP.rows.label}第 ${i + 1} 筆：`); });
        return r;
      });
    }
  }

  /**
   * 單一案例 → { name, product, insured, input, expect, warnings, errors }
   * meta: { products:[{code,name,grp}], params }
   */
  function build(c, meta) {
    const W = [], E = [];
    const P = meta.params;
    const out = { name: c.name, product: null, insured: {}, input: {}, expect: {}, warnings: W, errors: E };
    // 商品
    const ptxt = (c.sec.product || []).join('');
    const prod = meta.products.find((p) => ptxt.includes(p.code)) || meta.products.find((p) => norm(ptxt).includes(norm(p.name)));
    if (!prod) { E.push(`商品「${ptxt}」找不到`); return out; }
    out.product = prod.code;
    const g = prod.grp;
    const GP = P[g] && P[g].products ? { ...P[g], ...P[g].products[prod.code], form: [...((P[g].products[prod.code] || {}).form || []), ...(P[g].common_form || [])] } : P[g];
    const generic = !['PL', 'EL', 'EM', 'EC'].includes(g);
    if (generic) out.input.product = prod.code;
    // 要保人：依內容辨識欄位
    const ins = splitItems((c.sec.insured || []).join('、'));
    if (ins.length) {
      out.insured.name = ins[0];
      for (const t of ins.slice(1)) {
        if (/@/.test(t)) out.insured.email = t;
        else if (/^\d{8}$/.test(t) && !out.insured.tax_id) out.insured.tax_id = t;
        else if (/^[\d\-()#\s+]{7,}$/.test(t)) out.insured.phone = t;
        else if (/[市縣區鄉鎮路街號段巷]/.test(t) && t.length > 5) out.insured.address = t;
        else if (!out.insured.contact) out.insured.contact = t;
        else W.push(`要保人欄位「${t}」無法辨識，略過`);
      }
    }
    // 保險期間與保額
    const per = splitItems((c.sec.period || []).join('、'));
    const dates = per.filter((t) => rocToIso(t));
    out.input.period_from = rocToIso(dates[0]);
    out.input.period_to = rocToIso(dates[1]);
    if (!out.input.period_from || !out.input.period_to) E.push('保險期間要有起日、迄日（民國 7 碼）');
    const lims = per.filter((t) => !rocToIso(t));
    const keys = generic ? (GP.limit_keys || []) : g === 'EM' ? ['person', 'accident', 'aggregate'] : g === 'EC' ? [] : ['person', 'accident', 'property', 'aggregate'];
    if (keys.length) {
      out.input.limits = {};
      keys.forEach((k, i) => { out.input.limits[k] = lims[i] !== undefined ? wan(lims[i], W, '保額') : (GP.basic || {})[k]; });
      if (lims.length && lims.length !== keys.length) W.push(`保額應有 ${keys.length} 項（${keys.join('/')}），實際 ${lims.length} 項`);
      if (!lims.length) W.push('未輸入保額，帶入基本保額');
    }
    // 自負額
    const ded = toNum(String((c.sec.deductible || []).join('')).replace(/[元]/g, ''));
    if (g !== 'EC' && GP.deductible !== null) out.input.deductible = ded !== null ? ded : (GP.deductible || [[2500]])[0][0];
    if (generic) {
      if (c.sec.retro) { out.input.retro_date = rocToIso(c.sec.retro.join('').trim()); if (!out.input.retro_date) E.push('追溯日格式錯誤（民國 7 碼）'); }
      parseGeneric(c, GP, out, W, E);
    }
    const rows = (k) => (c.sec[k] || []).map((l) => l.replace(/^\d+\s*[.、．)]\s*/, '')).filter(Boolean);

    if (g === 'PL') {
      const counties = P.LEGAL.counties.map((x) => x.county);
      const FIRE = [['sprinkler', /灑水/], ['alarm', /警報/], ['deficient', /缺失/]];
      // 行業名稱本身可能含「、」（例如 餐廳、飲料店），先換成代碼再切欄位
      const inds = [...P.PL.industries].sort((a, b) => b.name.length - a.name.length);
      out.input.sites = rows('sites').map((l0, i) => {
        let l = l0;
        for (const d of inds) l = l.replace(new RegExp(`${d.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s*[（(][^）)]*[)）])?`), d.code);
        const t = splitItems(l);
        const s = { name: '', county: '', industry: '', area: 0, staff: 0, turnover: 0, parking: 0, pools: 0, signs: 0 };
        const nums = [];
        t.forEach((x, j) => {
          const f = FIRE.find(([, re]) => re.test(x));
          const cty = counties.find((cc) => norm(cc) === norm(x));
          const ind = P.PL.industries.find((d) => norm(d.name) === norm(x) || d.code === x.toUpperCase());
          if (f) s[f[0]] = true;
          else if (/^(承租|租用)$/.test(x)) s.tenure = '承租';
          else if (/^自有$/.test(x)) s.tenure = '自有';
          else if (cty && !s.county) s.county = cty;
          else if (ind && !s.industry) s.industry = ind.code;
          else if (toNum(x) !== null) nums.push(toNum(x));
          else if (j === 0) s.name = x;
          else W.push(`處所 ${i + 1}「${x}」無法辨識`);
        });
        ['area', 'staff', 'turnover', 'parking', 'pools', 'signs'].forEach((k, j) => { if (nums[j] !== undefined) s[k] = nums[j]; });
        if (!s.county) E.push(`處所 ${i + 1}：縣市無法辨識`);
        if (!s.industry) E.push(`處所 ${i + 1}：行業無法辨識（請用行業清單名稱）`);
        return s;
      });
      out.input.riders = splitItems((c.sec.riders || []).join('、')).map((x) => {
        const m = x.match(/^(.*?)\s*[（(]\s*(?:保額|保險金額)?\s*[:：]?\s*([^)）]+)[)）]\s*$/);
        const nm = m ? m[1] : x;
        const def = P.PL.riders.find((r) => norm(r.name) === norm(nm) || r.code === nm.toUpperCase() || norm(r.name).startsWith(norm(nm)));
        if (!def) { E.push(`附加條款「${nm}」找不到`); return null; }
        const r = { code: def.code };
        if (def.calc === 'limit') { r.limit = m ? wan(m[2], W, def.name) : null; if (!r.limit) W.push(`${def.name}未輸入保額`); }
        return r;
      }).filter(Boolean);
    }
    if (g === 'EL') {
      out.input.elevators = rows('elevators').map((l, i) => {
        const t = splitItems(l);
        const nums = t.map(toNum).filter((n) => n !== null);
        const clsTok = t.find((x) => P.EL.classes.some((c2) => c2.code === x.toUpperCase() || c2.name === x || norm(c2.desc).includes(norm(x))));
        const cls = clsTok ? P.EL.classes.find((c2) => c2.code === clsTok.toUpperCase() || c2.name === clsTok || norm(c2.desc).includes(norm(clsTok))) : null;
        if (!cls) E.push(`電梯 ${i + 1}：用途類別無法辨識`);
        return { name: toNum(t[0]) === null && t[0] !== clsTok ? t[0] : '', usage: cls ? cls.code : '', floors: nums[0] || 0, capacity: nums[1] || 0 };
      });
    }
    if (g === 'EM' || g === 'EC') {
      const cls = P[g].classes;
      out.input.staff = rows('staff').map((l, i) => {
        const t = splitItems(l);
        const c2 = cls.find((x) => String(x.code).toUpperCase() === String(t[2] || '').toUpperCase() || x.name.replace(/\s/g, '') === String(t[2] || '').replace(/\s/g, ''));
        if (!c2) E.push(`員工 ${i + 1}：職業類別「${t[2] || ''}」無法辨識`);
        const amt = g === 'EC' ? wan(t[3], W, `員工 ${i + 1} 保額`) : toNum(String(t[3] || '').replace(/元/g, ''));
        return g === 'EC'
          ? { name: t[0] || '', job: t[1] || '', cls: c2 ? c2.code : '', limit: amt || 0 }
          : { name: t[0] || '', job: t[1] || '', cls: c2 ? c2.code : '', salary: amt || 0, labor: !/^(否|N|NO|0|無|未投保)$/i.test(String(t[4] || '').trim()) };
      });
    }
    // 預期結果
    const ex = c.expect;
    if (ex.status) out.expect.status = ex.status[0];
    if (ex.premium) out.expect.premium = ex.premium[0] === '無' || ex.premium[0] === '-' ? null : toNum(String(ex.premium[0]).replace(/[元NT$]/g, ''));
    if (ex.main) out.expect.main = toNum(String(ex.main[0]).replace(/[元NT$]/g, ''));
    if (ex.riders) {
      out.expect.riders = {};
      splitItems(ex.riders.join('、')).forEach((x) => { const [k, v] = x.split(/[=＝]/); if (v !== undefined) out.expect.riders[k.trim()] = toNum(v.replace(/元/g, '')); });
    }
    ['errors', 'uw', 'warnings'].forEach((k) => { if (ex[k]) out.expect[k] = ex[k]; });
    if (ex.legal) out.expect.legal = ex.legal[0];
    return out;
  }

  function parse(text, meta) { return splitCases(text).map((c) => build(c, meta)); }

  /** 計價結果與預期比對 → [{ item, expect, actual, ok }] */
  function compare(expect, r) {
    const chk = [];
    const add = (item, e, a, ok) => chk.push({ item, expect: e, actual: a, ok });
    if (expect.status !== undefined) add('狀態', expect.status, r.status, r.status === expect.status);
    if (expect.premium !== undefined) add('應收保費', expect.premium, r.premium, r.premium === expect.premium);
    if (expect.main !== undefined) add('主保費', expect.main, r.main_premium, r.main_premium === expect.main);
    for (const [k, v] of Object.entries(expect.riders || {})) {
      const x = (r.riders || []).find((y) => y.name === k || y.code === k || y.name.startsWith(k));
      add(`附加條款 ${k}`, v, x ? x.premium : '（無）', Boolean(x) && x.premium === v);
    }
    const has = (arr, s) => (arr || []).some((m) => m.includes(s));
    for (const s of expect.errors || []) add('錯誤包含', s, (r.errors || []).join('；') || '（無）', has(r.errors, s));
    for (const s of expect.uw || []) add('核保包含', s, (r.uw || []).join('；') || '（無）', has(r.uw, s));
    for (const s of expect.warnings || []) add('提醒包含', s, (r.warnings || []).join('；') || '（無）', has(r.warnings, s));
    if (expect.legal !== undefined) {
      const ks = (r.legal && r.legal.keys) || ['person', 'accident', 'property', 'aggregate'];
      const l = r.legal && r.legal.basis && r.legal.basis.length ? ks.map((k) => r.legal.min[k] || 0).join('/') : '無';
      add('法定最低', expect.legal, l, l === expect.legal.replace(/\s|萬/g, ''));
    }
    return chk;
  }

  /** 文字 → 每個案例的原文 [{ name, text }]（存進案例庫用） */
  function splitRaw(text) {
    const lines = String(text || '').replace(/^﻿/, '').split(/\r?\n/);
    const out = [];
    let cur = null;
    for (const l of lines) {
      const m = l.trim().match(/^\[\s*案例\s*(.*?)\]$/);
      if (m) { cur = { name: m[1].trim(), lines: [l.trim()] }; out.push(cur); continue; }
      if (!cur) { if (!l.trim() || /^(#|\/\/)/.test(l.trim())) continue; cur = { name: '', lines: [] }; out.push(cur); }
      cur.lines.push(l);
    }
    return out.map((c, i) => {
      const name = c.name || `案例 ${i + 1}`;
      const body = c.lines.join('\n').trim();
      return { name, text: /^\[\s*案例/.test(body) ? body : `[案例 ${name}]\n${body}` };
    });
  }

  /** 以實際計價結果產生 [預期結果]（設為基準）；保留原本的「包含」檢核 */
  function expectFromResult(r, oldExpect = {}) {
    const L = [`狀態: ${r.status}`];
    if (r.premium !== null && r.premium !== undefined) L.push(`保費: ${r.premium}`);
    if (r.main_premium !== null && r.main_premium !== undefined) L.push(`主保費: ${r.main_premium}`);
    const rs = (r.riders || []).filter((x) => x.premium !== null && x.premium !== undefined);
    if (rs.length) L.push(`附加條款保費: ${rs.map((x) => `${x.name}=${x.premium}`).join('、')}`);
    if (r.legal && r.legal.basis) { const ks = r.legal.keys || ['person', 'accident', 'property', 'aggregate']; L.push(`法定最低: ${r.legal.basis.length ? ks.map((k) => r.legal.min[k] || 0).join('/') : '無'}`); }
    const keep = (arr, key, actual) => (arr || []).filter((x) => (actual || []).some((m) => m.includes(x))).forEach((x) => L.push(`${key}: ${x}`));
    keep(oldExpect.errors, '錯誤包含', r.errors);
    keep(oldExpect.uw, '核保包含', r.uw);
    keep(oldExpect.warnings, '提醒包含', r.warnings);
    if (r.status === '需修正' && !(oldExpect.errors || []).some((x) => (r.errors || []).some((m) => m.includes(x))) && (r.errors || [])[0]) L.push(`錯誤包含: ${r.errors[0]}`);
    if (r.status === '需核保' && !(oldExpect.uw || []).some((x) => (r.uw || []).some((m) => m.includes(x))) && (r.uw || [])[0]) L.push(`核保包含: ${r.uw[0]}`);
    return L;
  }
  /** 把案例原文的 [預期結果] 換成新內容 */
  function replaceExpect(text, lines, note) {
    const t = String(text || '');
    const i = t.search(/^\s*\[\s*(預期|期望)結果\s*\]\s*$/m);
    const head = (i >= 0 ? t.slice(0, i) : t).replace(/\s+$/, '');
    return `${head}\n[預期結果]\n${note ? `# ${note}\n` : ''}${lines.join('\n')}\n`;
  }

  return { parse, compare, splitCases, splitRaw, expectFromResult, replaceExpect, wan };
}));
