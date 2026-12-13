/* 藍天產險 商業責任保險 B2B 報價（前端） */
(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (n) => (n === null || n === undefined || n === '' ? '' : Number(n).toLocaleString('zh-TW'));
  const taipei = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  const roc = (iso) => { if (!iso) return ''; const [y, m, d] = String(iso).slice(0, 10).split('-'); return `${String(Number(y) - 1911).padStart(3, '0')}${m}${d}`; };
  const rocShow = (iso) => { const r = roc(iso); return r ? `${r.slice(0, 3)}/${r.slice(3, 5)}/${r.slice(5)}` : ''; };
  /** 資料庫時間（UTC）→ 台北時間 'YYYY-MM-DD HH:MM' */
  const tw = (ts) => { const t = Date.parse(ts); return Number.isFinite(t) ? new Date(t + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ') : ''; };
  const isoOf = (r) => (/^\d{7}$/.test(r) ? `${Number(r.slice(0, 3)) + 1911}-${r.slice(3, 5)}-${r.slice(5, 7)}` : '');
  const addYear = (iso) => `${Number(iso.slice(0, 4)) + 1}${iso.slice(4)}`;
  const LIMITS = { person: '每一個人體傷（萬）', accident: '每一事故體傷（萬）', property: '每一事故財損（萬）', aggregate: '保險期間最高（萬）',
    claim: '每一賠償請求（萬）', death: '每人意外死亡（萬）', medical: '每人醫療費用（萬）', family: '家屬善後費用（萬）', serious: '每人重傷（萬）', other: '每人其他傷害（萬）' };
  const TPL = { A: 'A 處所型', B: 'B 人員名冊型', C: 'C 營業額型', D: 'D 工程合約型', E: 'E 專業人員型', F: 'F 行程人數型', G: 'G 個案核保型' };
  const OLD_GRP = ['PL', 'EL', 'EM', 'EC'];
  const isGen = (g) => Boolean(g) && !OLD_GRP.includes(g);
  const EDITABLE = ['草稿', '可投保', '需核保'];

  let META = null;
  let me = null;
  const S = { id: null, quote_no: '', status: '', product: '', sites: [], elevators: [], staff: [], riders: {} };

  // ── 共用 ──
  const toast = (msg, err) => {
    const t = $('toast');
    t.textContent = msg; t.className = 'toast' + (err ? ' err' : '');
    clearTimeout(t._h); t._h = setTimeout(() => t.classList.add('hidden'), err ? 6000 : 3000);
  };
  async function api(path, opt = {}) {
    const r = await fetch(path, { credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, ...opt, body: opt.body ? JSON.stringify(opt.body) : undefined });
    const d = await r.json().catch(() => ({}));
    if (r.status === 401) { location.href = d.login || '/'; throw new Error('請重新登入'); }
    if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
    return d;
  }
  const get = (op, params = {}) => api(`/api/quote?${new URLSearchParams({ op, ...params })}`);
  const post = (body) => api('/api/quote', { method: 'POST', body });
  async function busy(btn, fn) {
    btn.disabled = true;
    try { await fn(); } catch (e) { toast(e.message, true); } finally { btn.disabled = false; }
  }
  const empty = (msg) => `<div class="empty">${esc(msg)}</div>`;
  const tag = (s) => `<span class="tag ${esc(s)}">${esc(s)}</span>`;
  function modal(title, html, wide) {
    $('mTitle').textContent = title; $('mBody').innerHTML = html; $('mBody').onclick = null;
    document.querySelector('#modal .box').classList.toggle('wide', Boolean(wide));
    $('modal').classList.remove('hidden');
  }
  const closeModal = () => $('modal').classList.add('hidden');
  $('mClose').onclick = closeModal;
  $('modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });
  function download(name, text, type = 'text/csv') {
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([text], { type })), download: name });
    a.click(); URL.revokeObjectURL(a.href);
  }

  // ── 分頁 ──
  function showTab(name) {
    document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('on', x.dataset.tab === name));
    document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('hidden', p.id !== `tab-${name}`));
    if (name === 'list') loadList().catch((e) => toast(e.message, true));
    if (name === 'uw') loadUw().catch((e) => toast(e.message, true));
    if (name === 'param') loadParams().catch((e) => toast(e.message, true));
    if (name === 'test') loadTests().catch((e) => toast(e.message, true));
  }
  document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));

  const prod = () => META.products.find((p) => p.code === $('qProduct').value);
  const grp = () => (prod() || {}).grp;
  /** 商品的費率參數（G 個案核保依商品合併問卷） */
  function paramsOf(code) {
    const pr = META.products.find((p) => p.code === code) || {};
    const p = META.params[pr.grp];
    if (!p || !p.products) return p;
    const x = p.products[code] || {};
    return { ...p, ...x, form: [...(x.form || []), ...(p.common_form || [])] };
  }
  const P = () => paramsOf($('qProduct').value);
  const limLabel = (k, p = P()) => (p && p.limit_labels && p.limit_labels[k] ? `${p.limit_labels[k]}（萬）` : LIMITS[k] || k);

  // ═════════ 報價表單 ═════════
  function fillProducts() {
    const off = META.products.filter((p) => !p.enabled);
    $('qProduct').innerHTML = Object.entries(TPL).map(([t, label]) => {
      const list = META.products.filter((p) => p.enabled && p.template === t);
      return list.length ? `<optgroup label="${label}">${list.map((p) => `<option value="${p.code}">${p.code} ${esc(p.name)}</option>`).join('')}</optgroup>` : '';
    }).join('') + (off.length ? `<optgroup label="尚未開放">${off.map((p) => `<option value="${p.code}" disabled>${p.code} ${esc(p.name)}</option>`).join('')}</optgroup>` : '');
  }
  const industriesFor = () => {
    const p = prod();
    const all = META.params.PL.industries;
    return p && p.industries ? all.filter((i) => p.industries.includes(i.code)) : all;
  };

  function newSite() { const ind = industriesFor()[0]; return { name: '', county: '', industry: ind ? ind.code : '', area: '', staff: '', turnover: '', tenure: '自有' }; }
  function newEl() { return { name: '', usage: 'B', floors: '', capacity: '' }; }
  function newStaff() { return grp() === 'EC' ? { name: '', job: '', cls: '1', limit: '' } : { name: '', job: '', cls: 'A', salary: '', labor: true }; }

  function resetForm(keepInsured) {
    Object.assign(S, { id: null, quote_no: '', status: '', riders: {} });
    if (!keepInsured) ['iName', 'iTax', 'iContact', 'iPhone', 'iAddr', 'iEmail'].forEach((k) => { $(k).value = ''; });
    const t = taipei();
    $('pFrom').value = roc(t); $('pTo').value = roc(addYear(t));
    S.sites = [newSite()]; S.elevators = [newEl()]; S.staff = []; S.gen = { f: {}, rows: [] }; $('pRetro').value = '';
    applyProduct(true);
  }

  /** 換商品：切換畫面區塊、保額欄位、自負額選單 */
  function applyProduct(fillBasic) {
    const g = grp();
    const p = prod();
    document.querySelectorAll('.tplPL, .tplEL, .tplEM, .tplEC, .tplGEN').forEach((el) => {
      el.classList.toggle('hidden', !el.classList.contains(`tpl${isGen(g) ? 'GEN' : g}`));
    });
    $('qProdNote').textContent = `${TPL[p.template] || ''}　${P().note || ''}${p.industries ? `　（限行業：${industriesFor().map((i) => i.name).join('、')}）` : ''}`;
    const keys = isGen(g) ? (P().limit_keys || []) : g === 'EM' ? ['person', 'accident', 'aggregate'] : g === 'EC' ? [] : ['person', 'accident', 'property', 'aggregate'];
    const prev = readLimits();
    $('limitBox').innerHTML = keys.map((k) => `<label>${limLabel(k)}<input class="lim" data-k="${k}" inputmode="numeric" value="${esc(fillBasic ? P().basic[k] : (prev[k] ?? P().basic[k]))}"></label>`).join('');
    $('limitBox').classList.toggle('hidden', !keys.length);
    $('limitBar').classList.toggle('hidden', !keys.length);
    $('btnLegal').classList.toggle('hidden', g !== 'PL');
    $('legalNote').textContent = '';
    $('dedWrap').classList.toggle('hidden', !P().deductible);
    if (P().deductible) {
      const v = $('qDed').value;
      $('qDed').innerHTML = P().deductible.map(([amt, d]) => `<option value="${amt}">${num(amt)} 元${d ? `（減費 ${Math.round(d * 100)}%）` : ''}</option>`).join('');
      if ([...$('qDed').options].some((o) => o.value === v)) $('qDed').value = v;
    }
    if (g === 'PL') {
      const inds = industriesFor().map((i) => i.code);
      S.sites.forEach((s) => { if (!inds.includes(s.industry)) s.industry = inds[0]; });
      renderSites(); renderRiders(); legalHint();
    }
    if (g === 'EL') renderEls();
    if (isGen(g)) renderGen();
    if (g === 'EM' || g === 'EC') {
      S.staff = S.staff.filter((x) => x.name).map((x) => ({ ...newStaff(), name: x.name, job: x.job }));
      $('staffHint').textContent = g === 'EM'
        ? '欄位：姓名、職稱、職業類別（A 內勤／B 外勤門市技術／C 工廠司機維修／D 高危險）、月薪（元）、是否投保勞保（是／否）。保費 = 月薪 × 月數 × 費率 × 保額係數。'
        : '欄位：姓名、職稱、職業類別（1～6）、個人保額（萬元）。保費 = 保額（萬）× 每萬元費率。';
      renderStaff();
    }
    $('calcBox').innerHTML = '';
    lastGrp = g;
    showNo();
  }
  function showNo() {
    $('qNo').innerHTML = S.id ? `修改中：<b>${esc(S.quote_no)}</b> ${tag(S.status)}` : '新報價';
  }
  let lastGrp = '';
  $('qProduct').addEventListener('change', () => {
    if (S.id) { // 修改中換商品 → 另存成新報價單，原報價單不動
      toast(`已改商品，存檔時會另開新報價單（${S.quote_no} 不變）`);
      Object.assign(S, { id: null, quote_no: '', status: '' });
    }
    S.riders = {};
    S.gen = { f: {}, rows: [] };
    applyProduct(grp() !== lastGrp || isGen(grp())); lastGrp = grp();
  });
  $('btnClear').onclick = () => { if (confirm('清空目前輸入的內容？')) { resetForm(false); $('caseBox').innerHTML = ''; } };
  $('btnBasic').onclick = () => { document.querySelectorAll('#limitBox .lim').forEach((i) => { i.value = P().basic[i.dataset.k]; }); };

  function readLimits() {
    const o = {};
    document.querySelectorAll('#limitBox .lim').forEach((i) => { o[i.dataset.k] = i.value === '' ? '' : Number(i.value); });
    return o;
  }
  function periodNote() {
    const a = isoOf($('pFrom').value), b = isoOf($('pTo').value);
    $('pDays').textContent = a && b ? `共 ${Math.round((Date.parse(b) - Date.parse(a)) / 86400000)} 天` : '';
  }
  $('pFrom').addEventListener('change', () => { const a = isoOf($('pFrom').value); if (a) $('pTo').value = roc(addYear(a)); periodNote(); });
  $('pTo').addEventListener('input', periodNote);

  // ── 處所 ──
  const COUNTIES = () => META.params.LEGAL.counties.map((c) => c.county);
  function renderSites() {
    const inds = industriesFor();
    const sel = (v, opts) => opts.map(([k, t]) => `<option value="${esc(k)}" ${String(k) === String(v) ? 'selected' : ''}>${esc(t)}</option>`).join('');
    $('siteTbl').querySelector('tbody').innerHTML = S.sites.map((s, i) => `<tr data-i="${i}">
      <td class="c">${i + 1}</td>
      <td><input data-f="name" value="${esc(s.name)}" placeholder="本店"></td>
      <td><select data-f="county"><option value="">請選擇</option>${sel(s.county, COUNTIES().map((c) => [c, c]))}</select></td>
      <td><select class="ind" data-f="industry">${sel(s.industry, inds.map((x) => [x.code, `${x.name}（${META.params.PL.classes.find((c) => c.code === x.cls).name}）`]))}</select></td>
      <td><input class="num" data-f="area" inputmode="decimal" value="${esc(s.area)}"></td>
      <td><input class="num" data-f="staff" inputmode="numeric" value="${esc(s.staff)}"></td>
      <td><input class="num" data-f="turnover" inputmode="numeric" value="${esc(s.turnover)}"></td>
      <td><select data-f="tenure">${sel(s.tenure || '自有', [['自有', '自有'], ['承租', '承租']])}</select></td>
      <td class="fire"><label><input type="checkbox" data-f="sprinkler" ${s.sprinkler ? 'checked' : ''}> 自動灑水</label>
        <label><input type="checkbox" data-f="alarm" ${s.alarm ? 'checked' : ''}> 火警自動警報</label>
        <label><input type="checkbox" data-f="deficient" ${s.deficient ? 'checked' : ''}> 消防檢查缺失</label></td>
      <td><input class="num" data-f="parking" inputmode="numeric" value="${esc(s.parking ?? '')}" style="width:60px"></td>
      <td><input class="num" data-f="pools" inputmode="numeric" value="${esc(s.pools ?? '')}" style="width:50px"></td>
      <td><input class="num" data-f="signs" inputmode="numeric" value="${esc(s.signs ?? '')}" style="width:50px"></td>
      <td><button type="button" class="small danger" data-del="${i}" ${S.sites.length === 1 ? 'disabled' : ''}>刪除</button></td></tr>`).join('');
  }
  function bindRows(tbl, arr, render) {
    tbl.addEventListener('input', (e) => {
      const tr = e.target.closest('tr[data-i]'); const f = e.target.dataset.f;
      if (!tr || !f) return;
      arr()[tr.dataset.i][f] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
      if (f === 'county' || f === 'industry' || f === 'area') legalHint();
      if (tbl.id === 'siteTbl' && ['industry', 'parking', 'pools', 'signs', 'tenure'].includes(f)) refreshRiders();
    });
    tbl.addEventListener('change', (e) => { if (e.target.tagName === 'SELECT' || e.target.type === 'checkbox') e.target.dispatchEvent(new Event('input', { bubbles: true })); });
    tbl.addEventListener('click', (e) => {
      const d = e.target.dataset.del;
      if (d === undefined) return;
      arr().splice(Number(d), 1); render(); legalHint(); if (tbl.id === 'siteTbl') refreshRiders();
    });
  }
  bindRows($('siteTbl'), () => S.sites, renderSites);
  $('btnAddSite').onclick = () => { S.sites.push(newSite()); renderSites(); };

  // ── 法定最低保額（與後端同一規則，畫面先提示） ──
  function legalOf() {
    const L = META.params.LEGAL;
    let req = [0, 0, 0, 0]; const basis = [];
    for (const s of S.sites) {
      const ind = META.params.PL.industries.find((x) => x.code === s.industry);
      const c = L.counties.find((x) => x.county === s.county);
      if (c && ind && ind.consumer && Number(s.area) >= c.area) { req = req.map((v, i) => Math.max(v, c.min[i])); basis.push(`${s.county}消費場所（${c.area}㎡以上）`); }
      if (ind && ind.legal && L.industries[ind.legal]) { req = req.map((v, i) => Math.max(v, L.industries[ind.legal].min[i])); basis.push(L.industries[ind.legal].name); }
    }
    return { min: { person: req[0], accident: req[1], property: req[2], aggregate: req[3] }, basis: [...new Set(basis)] };
  }
  function legalHint() {
    if (grp() !== 'PL') return;
    const l = legalOf();
    $('legalNote').textContent = l.basis.length ? `法定最低：${l.min.person}/${l.min.accident}/${l.min.property}/${l.min.aggregate} 萬（${l.basis.join('、')}）` : '目前處所無強制最低保額';
  }
  $('btnLegal').onclick = () => {
    const l = legalOf();
    if (!l.basis.length) { toast('目前處所無強制最低保額'); return; }
    document.querySelectorAll('#limitBox .lim').forEach((i) => { i.value = Math.max(Number(i.value) || 0, l.min[i.dataset.k] || 0); });
    legalHint();
  };

  // ── 附加條款 ──
  /** 附加條款適用條件（與計價引擎 riderIneligible 同一規則） */
  function riderWhy(def) {
    const e = def.eligible;
    if (!e) return null;
    const ind = (c) => META.params.PL.industries.find((x) => x.code === c) || {};
    if (e.flag) return S.sites.some((s) => ind(s.industry)[e.flag]) ? null : e.text;
    if (e.field && e.equals) return S.sites.some((s) => (s[e.field] || '自有') === e.equals) ? null : e.text;
    if (e.field) return S.sites.some((s) => Number(s[e.field]) > 0) ? null : e.text;
    return null;
  }
  /** 處所改變後：不適用的附加條款反灰、已勾的自動取消 */
  function refreshRiders() {
    if (grp() !== 'PL') return;
    const dropped = [];
    for (const r of META.params.PL.riders) {
      const why = riderWhy(r);
      const box = $('riderBox').querySelector(`[data-r="${r.code}"]`);
      if (!box) continue;
      box.disabled = Boolean(why);
      box.closest('label').classList.toggle('off', Boolean(why));
      box.closest('label').title = why ? `不適用：${why}` : '';
      const tip = $('riderBox').querySelector(`[data-why="${r.code}"]`);
      tip.textContent = why ? `（不適用：${why}）` : '';
      if (why && S.riders[r.code]) { delete S.riders[r.code]; box.checked = false; dropped.push(r.name); }
    }
    if (dropped.length) toast(`已取消不適用的附加條款：${dropped.join('、')}`);
  }
  function renderRiders() {
    $('riderBox').innerHTML = META.params.PL.riders.map((r) => {
      const on = S.riders[r.code];
      const desc = r.calc === 'pct' ? `主保費 ${r.rate * 100}%` : r.calc === 'per' ? `每${r.unit} ${num(r.rate)} 元（數量填在處所）` : r.calc === 'limit' ? `保額 × ${r.rate}` : `${num(r.rate)} 元`;
      return `<label><input type="checkbox" data-r="${r.code}" ${on ? 'checked' : ''}> ${esc(r.name)} <small>${esc(desc)}</small>
        ${r.calc === 'limit' ? `<input class="num" data-rl="${r.code}" inputmode="numeric" placeholder="保險金額" value="${esc(on && on.limit ? on.limit : '')}"> 萬元 <small class="conv" data-cv="${r.code}">${esc(wanText(on && on.limit))}</small>` : ''}
        <small class="why" data-why="${r.code}"></small></label>`;
    }).join('');
    refreshRiders();
  }
  /** 萬元 → 「＝ 1 億 2,000 萬元」，避免把元當萬元輸入 */
  function wanText(v) {
    const n = Number(v);
    if (!(n > 0)) return '';
    const yi = Math.floor(n / 10000), w = n % 10000;
    return `＝ ${yi ? `${num(yi)} 億` : ''}${w ? ` ${num(w)} 萬` : ''}元${n > 1000000 ? '（請確認單位）' : ''}`;
  }
  $('riderBox').addEventListener('input', (e) => {
    const c = e.target.dataset.r || e.target.dataset.rl;
    if (!c) return;
    const box = $('riderBox').querySelector(`[data-r="${c}"]`);
    const lim = $('riderBox').querySelector(`[data-rl="${c}"]`);
    if (e.target.dataset.rl && e.target.value && !box.disabled) box.checked = true;
    if (e.target.dataset.rl) $('riderBox').querySelector(`[data-cv="${c}"]`).textContent = wanText(e.target.value);
    S.riders = { ...S.riders };
    if (box.checked) S.riders[c] = { code: c, ...(lim ? { limit: Number(lim.value) || null } : {}) }; else delete S.riders[c];
  });

  // ── 電梯 ──
  function renderEls() {
    const cls = META.params.EL.classes;
    $('elTbl').querySelector('tbody').innerHTML = S.elevators.map((e, i) => `<tr data-i="${i}"><td class="c">${i + 1}</td>
      <td><input data-f="name" value="${esc(e.name)}" placeholder="1 號梯"></td>
      <td><select data-f="usage">${cls.map((c) => `<option value="${c.code}" ${c.code === e.usage ? 'selected' : ''}>${esc(c.name)}：${esc(c.desc)}</option>`).join('')}</select></td>
      <td><input class="num" data-f="floors" inputmode="numeric" value="${esc(e.floors)}"></td>
      <td><input class="num" data-f="capacity" inputmode="numeric" value="${esc(e.capacity)}"></td>
      <td><button type="button" class="small danger" data-del="${i}" ${S.elevators.length === 1 ? 'disabled' : ''}>刪除</button></td></tr>`).join('');
  }
  bindRows($('elTbl'), () => S.elevators, renderEls);
  $('btnAddEl').onclick = () => { S.elevators.push(newEl()); renderEls(); };

  // ── 員工名冊 ──
  function staffCols() {
    return grp() === 'EC'
      ? [['name', '姓名'], ['job', '職稱'], ['cls', '職業類別'], ['limit', '個人保額（萬）']]
      : [['name', '姓名'], ['job', '職稱'], ['cls', '職業類別'], ['salary', '月薪（元）'], ['labor', '投保勞保']];
  }
  function renderStaff() {
    const cols = staffCols();
    const cls = P().classes;
    $('staffTbl').querySelector('thead').innerHTML = `<tr><th>#</th>${cols.map(([, t]) => `<th>${t}</th>`).join('')}<th></th></tr>`;
    const MAX = 300;
    $('staffTbl').querySelector('tbody').innerHTML = S.staff.slice(0, MAX).map((s, i) => `<tr data-i="${i}"><td class="c">${i + 1}</td>${cols.map(([k]) => {
      if (k === 'cls') return `<td><select data-f="cls">${cls.map((c) => `<option value="${c.code}" ${String(c.code) === String(s.cls) ? 'selected' : ''}>${esc(c.code === c.name ? c.name : `${c.code} ${c.name}`)}</option>`).join('')}</select></td>`;
      if (k === 'labor') return `<td class="c"><input type="checkbox" data-f="labor" ${s.labor !== false ? 'checked' : ''}></td>`;
      const n = k === 'salary' || k === 'limit';
      return `<td><input ${n ? 'class="num" inputmode="numeric"' : ''} data-f="${k}" value="${esc(s[k] ?? '')}"></td>`;
    }).join('')}<td><button type="button" class="small danger" data-del="${i}">刪除</button></td></tr>`).join('')
      + (S.staff.length > MAX ? `<tr><td colspan="9" class="c mini">另有 ${S.staff.length - MAX} 位未顯示（已匯入，會一併計價）</td></tr>` : '');
    const total = grp() === 'EC' ? S.staff.reduce((t, s) => t + (Number(s.limit) || 0), 0) : S.staff.reduce((t, s) => t + (Number(s.salary) || 0), 0);
    $('staffCount').textContent = S.staff.length ? `共 ${S.staff.length} 人，${grp() === 'EC' ? '保額合計' : '月薪合計'} ${num(total)}${grp() === 'EC' ? ' 萬' : ' 元'}` : '';
  }
  bindRows($('staffTbl'), () => S.staff, renderStaff);
  $('staffTbl').addEventListener('change', () => renderStaffCount());
  function renderStaffCount() {
    const total = grp() === 'EC' ? S.staff.reduce((t, s) => t + (Number(s.limit) || 0), 0) : S.staff.reduce((t, s) => t + (Number(s.salary) || 0), 0);
    $('staffCount').textContent = S.staff.length ? `共 ${S.staff.length} 人，${grp() === 'EC' ? '保額合計' : '月薪合計'} ${num(total)}${grp() === 'EC' ? ' 萬' : ' 元'}` : '';
  }
  $('btnAddStaff').onclick = () => { S.staff.push(newStaff()); renderStaff(); };
  $('btnClrStaff').onclick = () => { if (S.staff.length && confirm('清空員工名冊？')) { S.staff = []; renderStaff(); } };

  /** 名冊文字（Excel 貼上為 Tab 分隔，CSV 為逗號分隔）→ 員工陣列；第一列若是標題自動略過 */
  function parseRoster(text) {
    const lines = text.replace(/^﻿/, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const split = (l) => (l.includes('\t') ? l.split('\t') : l.split(',')).map((c) => c.trim().replace(/^"|"$/g, ''));
    const rows = lines.map(split);
    if (rows.length && /姓名|name/i.test(rows[0][0])) rows.shift();
    const cls = P().classes;
    const errs = [];
    const toCls = (v) => {
      const s = String(v || '').trim().toUpperCase();
      const c = cls.find((x) => String(x.code).toUpperCase() === s || x.name === v || x.name.replace(/\s/g, '') === s.replace(/\s/g, ''));
      return c ? c.code : null;
    };
    const out = rows.map((r, i) => {
      const c = toCls(r[2]);
      if (!r[0]) errs.push(`第 ${i + 1} 列沒有姓名`);
      if (!c) errs.push(`第 ${i + 1} 列職業類別「${r[2] || ''}」無法辨識`);
      const amt = Number(String(r[3] || '').replace(/[,\s元萬]/g, ''));
      if (!(amt > 0)) errs.push(`第 ${i + 1} 列${grp() === 'EC' ? '保額' : '月薪'}「${r[3] || ''}」不是數字`);
      return grp() === 'EC'
        ? { name: r[0] || '', job: r[1] || '', cls: c || '1', limit: amt || '' }
        : { name: r[0] || '', job: r[1] || '', cls: c || 'A', salary: amt || '', labor: !/^(否|N|NO|0|無|未投保)$/i.test(String(r[4] || '').trim()) };
    });
    return { rows: out, errs };
  }
  function importRoster(text) {
    const { rows, errs } = parseRoster(text);
    if (!rows.length) { toast('沒有讀到資料', true); return false; }
    const replace = !S.staff.length || confirm(`讀到 ${rows.length} 位。\n按「確定」取代目前名冊，按「取消」附加在後面。`);
    S.staff = replace ? rows : S.staff.concat(rows);
    renderStaff();
    if (errs.length) toast(`已匯入，但有 ${errs.length} 個欄位要修正：${errs.slice(0, 3).join('；')}${errs.length > 3 ? '…' : ''}`, true);
    else toast(`已匯入 ${rows.length} 位`);
    return true;
  }
  $('btnPaste').onclick = () => {
    modal('從 Excel 貼上員工名冊', `<p class="hint">在 Excel 選取資料列（可含標題列）複製後貼在下面。欄位順序：${staffCols().map(([, t]) => t).join('、')}。</p>
      <textarea id="pasteTxt" class="json" style="min-height:240px" placeholder="王小明\t店長\tB\t42000\t是"></textarea>
      <div class="acts"><button type="button" id="pasteOk" class="primary">匯入</button></div>`);
    $('pasteTxt').focus();
    $('pasteOk').onclick = () => { if (importRoster($('pasteTxt').value)) closeModal(); };
  };
  $('csvFile').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const buf = await f.arrayBuffer();
    let text = new TextDecoder('utf-8').decode(buf);
    if (text.includes('�')) text = new TextDecoder('big5').decode(buf); // Excel 存的 CSV 常是 Big5
    importRoster(text);
    e.target.value = '';
  });
  $('btnTpl').onclick = () => {
    const head = staffCols().map(([, t]) => t).join(',');
    const ex = grp() === 'EC' ? '王小明,店長,2,100\r\n李小華,司機,4,200' : '王小明,店長,B,42000,是\r\n李小華,司機,C,38000,是';
    download(`員工名冊範本_${grp()}.csv`, `﻿${head}\r\n${ex}\r\n`);
  };

  // ── 樣板 B 超額、C～G：依參數 form／rows 產生欄位 ──
  S.gen = { f: {}, rows: [] };
  function fieldHtml(d, v, attr) {
    const req = d.req ? '<span class="req">*</span>' : '';
    const cond = d.req_if ? '<span class="mini">（依投保方式）</span>' : '';
    if (d.type === 'check') return `<label class="chk1"><span><input type="checkbox" ${attr} ${v === true ? 'checked' : ''}> ${esc(d.label)}${req}</span></label>`;
    let ctl;
    if (d.type === 'select') ctl = `<select ${attr}><option value="">請選擇</option>${d.options.map(([k, l]) => `<option value="${esc(k)}" ${String(k) === String(v ?? '') ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
    else ctl = `<input ${attr} ${d.type === 'num' || d.type === 'int' ? 'inputmode="decimal" class="num"' : ''} ${d.type === 'date' ? 'maxlength="7" placeholder="1160101"' : ''} value="${esc(v ?? '')}">`;
    return `<label${d.type === 'text' ? ' class="span2"' : ''}><span>${esc(d.label)}${req}${cond}</span>${ctl}</label>`;
  }
  function renderGen() {
    const p = P();
    $('genRetro').classList.toggle('hidden', !p.claims_made);
    $('genLegend').textContent = prod().template === 'G' ? '核保問卷' : '投保資料';
    $('genForm').innerHTML = (p.form || []).map((d) => fieldHtml(d, S.gen.f[d.k], `data-gk="${d.k}"`)).join('');
    $('genRowsBox').classList.toggle('hidden', !p.rows);
    if (p.rows) {
      if (!S.gen.rows.length) S.gen.rows.push({});
      $('genRowsLegend').textContent = p.rows.label;
      $('genRowsHint').textContent = p.rows.req_if ? '（依投保方式填寫）' : '';
      renderGenRows();
    }
  }
  function renderGenRows() {
    const cols = P().rows.cols;
    $('genTbl').querySelector('thead').innerHTML = `<tr><th>#</th>${cols.map((c) => `<th>${esc(c.label)}${c.req ? '<span class="req">*</span>' : ''}</th>`).join('')}<th></th></tr>`;
    $('genTbl').querySelector('tbody').innerHTML = S.gen.rows.map((r, i) => `<tr data-i="${i}"><td class="c">${i + 1}</td>${cols.map((c) => {
      const v = r[c.k];
      if (c.type === 'select') return `<td><select data-f="${c.k}"><option value=""></option>${c.options.map(([k, l]) => `<option value="${esc(k)}" ${String(k) === String(v ?? '') ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></td>`;
      if (c.type === 'check') return `<td class="c"><input type="checkbox" data-f="${c.k}" ${v === true ? 'checked' : ''}></td>`;
      return `<td><input data-f="${c.k}" ${c.type === 'num' || c.type === 'int' ? 'class="num" inputmode="decimal"' : ''} ${c.type === 'date' ? 'maxlength="7" placeholder="1160101" style="width:90px"' : ''} value="${esc(v ?? '')}"></td>`;
    }).join('')}<td><button type="button" class="small danger" data-del="${i}">刪除</button></td></tr>`).join('');
  }
  $('genForm').addEventListener('input', (e) => { const k = e.target.dataset.gk; if (k) S.gen.f[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value; });
  $('genForm').addEventListener('change', (e) => { if (e.target.dataset.gk) e.target.dispatchEvent(new Event('input', { bubbles: true })); });
  bindRows($('genTbl'), () => S.gen.rows, renderGenRows);
  $('btnGenAdd').onclick = () => { S.gen.rows.push({}); renderGenRows(); };
  $('btnGenPaste').onclick = () => {
    const cols = P().rows.cols;
    modal(`從 Excel 貼上${P().rows.label}`, `<p class="hint">欄位順序：${cols.map((c) => c.label).join('、')}。選項可寫代碼或名稱；日期用民國 7 碼。</p>
      <textarea id="gPaste" class="json" style="min-height:240px"></textarea><div class="acts"><button type="button" class="primary" id="gPasteOk">匯入</button></div>`);
    $('gPasteOk').onclick = () => {
      const lines = $('gPaste').value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const rows = lines.map((l) => (l.includes('\t') ? l.split('\t') : l.split(','))).filter((t) => !cols.some((c, j) => t[j] === c.label)).map((t) => {
        const r = {};
        cols.forEach((c, j) => {
          const v = String(t[j] ?? '').trim();
          if (c.type === 'select') { const o = c.options.find(([k, l]) => String(k) === v || l === v || l.includes(v) && v.length >= 2); r[c.k] = o ? o[0] : v; }
          else if (c.type === 'check') r[c.k] = /^(是|有|Y|1)$/i.test(v);
          else r[c.k] = v.replace(/,/g, '');
        });
        return r;
      });
      if (!rows.length) { toast('沒有讀到資料', true); return; }
      S.gen.rows = S.gen.rows.filter((r) => Object.values(r).some((v) => v !== '' && v !== undefined)).concat(rows);
      renderGenRows(); closeModal(); toast(`已匯入 ${rows.length} 筆`);
    };
  };
  /** 畫面值 → 計價輸入（數字轉數字、日期轉西元） */
  function convVal(d, v) {
    if (d.type === 'check') return v === true;
    if (v === undefined || v === null || v === '') return '';
    if (d.type === 'num' || d.type === 'int') { const n = Number(String(v).replace(/,/g, '')); return Number.isFinite(n) ? n : v; }
    if (d.type === 'date') return isoOf(String(v)) || v;
    return v;
  }
  function genInput() {
    const p = P();
    const f = {};
    for (const d of p.form || []) f[d.k] = convVal(d, S.gen.f[d.k]);
    const rows = p.rows ? S.gen.rows.filter((r) => Object.values(r).some((v) => v !== '' && v !== undefined && v !== false))
      .map((r) => Object.fromEntries(p.rows.cols.map((c) => [c.k, convVal(c, r[c.k])]))) : [];
    return { product: $('qProduct').value, f, rows, retro_date: p.claims_made ? isoOf($('pRetro').value.trim()) || $('pRetro').value.trim() : undefined };
  }
  /** 存檔的輸入 → 畫面值（日期轉民國） */
  function genFromInput(code, inp) {
    const p = paramsOf(code) || {};
    const back = (d, v) => (d.type === 'date' && v ? roc(v) : v);
    const f = {};
    for (const d of p.form || []) if (inp.f && inp.f[d.k] !== undefined) f[d.k] = back(d, inp.f[d.k]);
    const rows = (inp.rows || []).map((r) => Object.fromEntries((p.rows ? p.rows.cols : []).map((c) => [c.k, back(c, r[c.k])])));
    return { f, rows };
  }

  // ── 組合輸入、試算 ──
  function collect() {
    const g = grp();
    const input = { period_from: $('pFrom').value.trim(), period_to: $('pTo').value.trim() };
    if (g !== 'EC') { input.limits = readLimits(); if (P().deductible !== null) input.deductible = Number($('qDed').value); }
    if (isGen(g)) Object.assign(input, genInput());
    if (g === 'PL') {
      input.sites = S.sites.map((s) => ({ ...s, area: Number(s.area) || 0, staff: Number(s.staff) || 0, turnover: Number(s.turnover) || 0,
        parking: Number(s.parking) || 0, pools: Number(s.pools) || 0, signs: Number(s.signs) || 0 }));
      input.riders = Object.values(S.riders);
    }
    if (g === 'EL') input.elevators = S.elevators.map((e) => ({ ...e, floors: Number(e.floors) || 0, capacity: Number(e.capacity) || 0 }));
    if (g === 'EM') input.staff = S.staff.map((s) => ({ ...s, salary: Number(s.salary) || 0 }));
    if (g === 'EC') input.staff = S.staff.map((s) => ({ ...s, limit: Number(s.limit) || 0 }));
    return input;
  }
  const insured = () => ({ name: $('iName').value, tax_id: $('iTax').value, contact: $('iContact').value, phone: $('iPhone').value, address: $('iAddr').value, email: $('iEmail').value });

  function resultHtml(r, g) {
    const st = r.status === '可投保' ? 'ok' : r.status === '需核保' ? 'uw' : 'bad';
    const list = (arr, cls, title) => (arr && arr.length ? `<div><b>${title}</b><ul class="msgs ${cls}">${arr.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : '');
    let units = '';
    if (r.units && r.units.length) {
      if (g === 'PL') {
        units = `<table class="t"><thead><tr><th>#</th><th>處所</th><th>行業／類別</th><th class="n">基本保費</th><th class="n">行業</th><th class="n">面積</th><th class="n">員工</th><th class="n">營業額</th><th class="n">消防</th><th class="n">加減費</th><th class="n">保費</th></tr></thead><tbody>
          ${r.units.map((u) => `<tr><td>${u.no}</td><td>${esc(u.name)}</td><td>${esc(u.industry)}<br><span class="mini">${esc(u.cls)}</span></td><td class="n">${num(u.base)}</td>
            <td class="n">${u.f_industry ?? ''}</td><td class="n">${u.f_area ?? ''}</td><td class="n">${u.f_staff ?? ''}</td><td class="n">${u.f_turnover ?? ''}</td><td class="n">${u.f_fire ?? ''}</td>
            <td class="n">${u.adj ?? ''}${u.adj_capped ? '<br><span class="mini">已達上下限</span>' : ''}</td><td class="n money">${num(u.premium)}</td></tr>`).join('')}</tbody></table>`;
      } else if (isGen(g)) {
        units = `<table class="t"><thead><tr><th>#</th><th>項目</th><th>計算</th><th class="n">保費</th></tr></thead><tbody>
          ${r.units.slice(0, 100).map((u) => `<tr><td>${u.no}</td><td>${esc(u.name)}</td><td>${esc(u.desc)}</td><td class="n money">${u.premium === null ? '核保' : num(u.premium)}</td></tr>`).join('')}</tbody></table>`;
      } else if (g === 'EL') {
        units = `<table class="t"><thead><tr><th>#</th><th>電梯</th><th>類別</th><th class="n">基本保費</th><th class="n">樓層加費</th><th class="n">載客加費</th><th class="n">保費</th></tr></thead><tbody>
          ${r.units.map((u) => `<tr><td>${u.no}</td><td>${esc(u.name)}</td><td>${esc(u.cls)}</td><td class="n">${num(u.base)}</td><td class="n">${u.f_floor}</td><td class="n">${u.f_cap}</td><td class="n money">${num(u.premium)}</td></tr>`).join('')}</tbody></table>`;
      } else {
        const show = r.units.slice(0, 50);
        units = `<table class="t"><thead><tr><th>#</th><th>姓名</th><th>職稱</th><th>類別</th>${g === 'EM' ? '<th class="n">月薪</th><th class="n">月數</th><th class="n">費率</th><th>勞保</th>' : '<th class="n">保額(萬)</th><th class="n">每萬元</th>'}<th class="n">保費</th></tr></thead><tbody>
          ${show.map((u) => `<tr><td>${u.no}</td><td>${esc(u.name)}</td><td>${esc(u.job)}</td><td>${esc(u.cls)}</td>${g === 'EM' ? `<td class="n">${num(u.salary)}</td><td class="n">${u.months}</td><td class="n">${u.rate ?? '核保'}</td><td>${u.labor ? '有' : '<b>無</b>'}</td>` : `<td class="n">${num(u.limit)}</td><td class="n">${u.per10k ?? '核保'}</td>`}<td class="n money">${num(u.premium)}</td></tr>`).join('')}
          ${r.units.length > 50 ? `<tr><td colspan="9" class="c mini">另 ${r.units.length - 50} 位未列出</td></tr>` : ''}</tbody></table>`;
      }
    }
    const riders = r.riders && r.riders.length ? `<table class="t mt"><thead><tr><th>附加條款</th><th class="n">保額(萬)</th><th class="n">保費</th></tr></thead><tbody>${r.riders.map((x) => `<tr><td>${esc(x.name)}</td><td class="n">${num(x.limit)}</td><td class="n money">${num(x.premium)}</td></tr>`).join('')}</tbody></table>` : '';
    const f = r.factors || {};
    const fac = r.factors ? `<table><tr><td>期間</td><td class="n">${esc(f.short_note)}${f.short !== 1 ? `（× ${f.short}）` : ''}</td></tr>
      ${f.limit !== null && f.limit !== undefined ? `<tr><td>保額係數</td><td class="n">× ${f.limit}<span class="mini">${f.limit_key ? `（${esc(limLabel(f.limit_key).replace('（萬）', ''))} ${f.limit_mp} 倍）` : `（每人 ${f.limit_mp} 倍、每事故 ${f.limit_ma} 倍）`}</span></td></tr>` : ''}
      ${f.deductible_discount ? `<tr><td>自負額減費</td><td class="n">${Math.round(f.deductible_discount * 100)}%</td></tr>` : ''}
      ${r.legal && r.legal.basis && r.legal.basis.length ? `<tr><td>法定最低</td><td class="n">${(r.legal.keys || ['person', 'accident', 'property', 'aggregate']).map((k) => r.legal.min[k] || 0).join('/')} 萬</td></tr>` : ''}</table>` : '';
    const prem = `<div class="prem"><div>試算結果 <span class="st ${st}">${esc(r.status)}</span></div>
      <div class="big">${r.premium === null || r.premium === undefined ? '—' : `NT$ ${num(r.premium)}`}</div>
      ${r.lines && r.lines.length ? `<table>${r.lines.map((l) => `<tr class="${l.total ? 'total' : ''}"><td>${esc(l.label)}</td><td class="n">${num(l.value)}</td></tr>`).join('')}</table>` : ''}
      <hr>${fac}</div>`;
    return `<div class="res"><div>${list(r.errors, 'err', '需修正')}${list(r.uw, 'uw', '需送核保')}${list(r.warnings, 'warn', '提醒')}${units}${riders}</div>${prem}</div>`;
  }

  $('btnCalc').onclick = (e) => busy(e.target, async () => {
    const d = await post({ op: 'calc', product: $('qProduct').value, input: collect() });
    $('calcBox').innerHTML = resultHtml(d.result, grp());
  });
  $('btnSave').onclick = (e) => busy(e.target, async () => {
    const d = await post({ op: 'save', id: S.id, product: $('qProduct').value, insured: insured(), input: collect() });
    Object.assign(S, { id: d.id, quote_no: d.quote_no, status: d.status });
    showNo();
    $('calcBox').innerHTML = resultHtml(d.result, grp()) + `<div class="acts">
      ${d.status === '可投保' ? '<button type="button" class="primary" id="aSubmit">確認報價</button>' : ''}
      ${d.status === '需核保' ? '<button type="button" class="primary" id="aSubmit">送核保</button>' : ''}
      <button type="button" class="secondary" id="aPrint">列印報價單</button></div>`;
    toast(`已存檔 ${d.quote_no}（${d.status}）`);
    if ($('aSubmit')) $('aSubmit').onclick = (ev) => busy(ev.target, async () => { const x = await post({ op: 'submit', id: S.id }); toast(`${S.quote_no} ${x.status}`); resetForm(false); showTab('list'); });
    $('aPrint').onclick = () => printQuote(S.id);
  });

  /** 把報價單載回表單修改 */
  function loadIntoForm(q) {
    $('qProduct').value = q.product;
    const i = q.insured || {};
    $('iName').value = i.name || ''; $('iTax').value = i.tax_id || ''; $('iContact').value = i.contact || '';
    $('iPhone').value = i.phone || ''; $('iAddr').value = i.address || ''; $('iEmail').value = i.email || '';
    const inp = q.input || {};
    $('pFrom').value = roc(inp.period_from); $('pTo').value = roc(inp.period_to);
    S.sites = inp.sites && inp.sites.length ? inp.sites.map((s) => ({ ...s })) : [newSite()];
    S.elevators = inp.elevators && inp.elevators.length ? inp.elevators.map((e) => ({ ...e })) : [newEl()];
    S.staff = (inp.staff || []).map((s) => ({ ...s }));
    S.riders = Object.fromEntries((inp.riders || []).map((r) => [r.code, r]));
    S.gen = genFromInput(q.product, inp);
    $('pRetro').value = inp.retro_date ? roc(inp.retro_date) : '';
    Object.assign(S, { id: q.id, quote_no: q.quote_no, status: q.status });
    const g = META.products.find((p) => p.code === q.product).grp;
    applyProduct(false);
    if (g === 'EM' || g === 'EC') { S.staff = (inp.staff || []).map((s) => ({ ...s })); renderStaff(); }
    if (inp.limits) document.querySelectorAll('#limitBox .lim').forEach((el) => { el.value = inp.limits[el.dataset.k] ?? ''; });
    if (inp.deductible) $('qDed').value = inp.deductible;
    periodNote(); legalHint();
    if (q.result) $('calcBox').innerHTML = resultHtml(q.result, g);
    showTab('new');
  }

  // ═════════ 測試案例匯入（Output Function：案例文字 → 報價畫面） ═════════
  let CASES = [];
  const caseMeta = () => ({ products: META.products, params: META.params });
  function checkHtml(chk) {
    if (!chk.length) return '<p class="hint">案例沒有 [預期結果]，只帶入資料。</p>';
    const ok = chk.every((x) => x.ok);
    return `<div class="chk ${ok ? 'pass' : 'fail'}"><b>${ok ? '✔ 符合預期' : '✘ 與預期不符'}</b>
      <table class="t mt"><thead><tr><th>檢核項目</th><th>預期</th><th>實際</th><th class="c">結果</th></tr></thead><tbody>
      ${chk.map((x) => `<tr class="${x.ok ? '' : 'bad'}"><td>${esc(x.item)}</td><td>${esc(x.expect === null ? '（無）' : x.expect)}</td><td>${esc(x.actual === null || x.actual === undefined ? '（無）' : x.actual)}</td><td class="c">${x.ok ? '✔' : '✘'}</td></tr>`).join('')}
      </tbody></table></div>`;
  }
  function parseMsgs(c) {
    return (c.errors.length ? `<ul class="msgs err">${c.errors.map((x) => `<li>案例解析：${esc(x)}</li>`).join('')}</ul>` : '')
      + (c.warnings.length ? `<ul class="msgs uw">${c.warnings.map((x) => `<li>案例解析：${esc(x)}</li>`).join('')}</ul>` : '');
  }
  /** 帶入畫面 → 試算 → 比對預期 */
  async function applyCase(c) {
    if (!c.product) { toast(c.errors.join('；') || '案例沒有商品', true); return; }
    loadIntoForm({ id: null, quote_no: '', status: '', product: c.product, insured: c.insured, input: c.input, result: null });
    $('caseBox').innerHTML = `<p><b>案例：</b>${esc(c.name)}</p>${parseMsgs(c)}`;
    // 畫面會自動取消不適用的附加條款；測試時仍送去計價，驗證後端也會擋
    const dropped = (c.input.riders || []).filter((r) => !S.riders[r.code]);
    if (dropped.length) {
      dropped.forEach((r) => { S.riders[r.code] = r; });
      const names = dropped.map((r) => (META.params.PL.riders.find((x) => x.code === r.code) || {}).name || r.code);
      $('caseBox').innerHTML += `<p class="hint">畫面已擋下不適用的附加條款：${esc(names.join('、'))}（測試仍送計價，驗證後端檢核）</p>`;
    }
    if (c.errors.length) return;
    await new Promise((r) => setTimeout(r, 50));
    const d = await post({ op: 'calc', product: $('qProduct').value, input: collect() }); // 用畫面上的值計價，驗證「帶入」也正確
    $('calcBox').innerHTML = resultHtml(d.result, grp());
    $('caseBox').innerHTML += checkHtml(CaseParse.compare(c.expect, d.result));
    $('caseBox').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  const show = (v) => (v === null || v === undefined ? '（無）' : v);
  function failText(chk) {
    const bad = chk.filter((y) => !y.ok);
    return bad.length ? bad.map((y) => `${y.item}：預期 ${show(y.expect)}，實際 ${show(y.actual)}`).join('；') : '沒有預期結果';
  }
  /** 批次：每個案例送後端試算（不存檔）並比對 */
  async function runAll(btn) {
    const rows = [];
    for (const [i, c] of CASES.entries()) {
      btn.textContent = `執行中 ${i + 1}/${CASES.length}…`;
      if (c.errors.length) { rows.push({ c, i, chk: [{ item: '案例解析', expect: '', actual: c.errors.join('；'), ok: false }] }); continue; }
      try {
        const d = await post({ op: 'calc', product: c.product, input: c.input });
        rows.push({ c, i, chk: CaseParse.compare(c.expect, d.result), r: d.result });
      } catch (e) { rows.push({ c, i, chk: [{ item: 'API', expect: '', actual: e.message, ok: false }] }); }
    }
    btn.textContent = '全部執行';
    const pass = rows.filter((x) => x.chk.length && x.chk.every((y) => y.ok)).length;
    $('caseRun').innerHTML = `<p><b>通過 ${pass} / ${rows.length}</b></p><table class="t"><thead><tr><th>案例</th><th>狀態</th><th class="n">保費</th><th>結果</th><th></th></tr></thead><tbody>
      ${rows.map((x) => { const ok = x.chk.length && x.chk.every((y) => y.ok); return `<tr class="${ok ? '' : 'bad'}"><td>${esc(x.c.name)}</td><td>${esc(x.r ? x.r.status : '')}</td><td class="n">${num(x.r && x.r.premium)}</td>
        <td>${ok ? '✔ 通過' : `✘ ${esc(failText(x.chk))}`}</td>
        <td><button type="button" class="small" data-ci="${x.i}">帶入畫面</button></td></tr>`; }).join('')}</tbody></table>`;
    const csvRows = [['案例', '通過', '狀態', '保費', '不符項目']].concat(rows.map((x) => [x.c.name, x.chk.length && x.chk.every((y) => y.ok) ? 'Y' : 'N', x.r ? x.r.status : '', x.r ? x.r.premium : '', x.chk.filter((y) => !y.ok).map((y) => `${y.item}:${y.expect}/${y.actual}`).join('；')]));
    $('caseCsv').classList.remove('hidden');
    $('caseCsv').onclick = () => download(`測試結果_${roc(taipei())}.csv`, '﻿' + csvRows.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n'));
  }
  $('btnCase').onclick = () => {
    modal('匯入測試案例', `<p class="hint">貼上依畫面段落撰寫的案例文字（可由 AI 產生），或選擇 .txt 檔。多個案例用 <code>[案例 名稱]</code> 分隔；<code>[預期結果]</code> 之後寫預期狀態、保費等，帶入後會自動試算並比對。只試算，不存報價單。</p>
      <div class="bar"><label class="filebtn secondary">選擇案例檔<input type="file" id="caseFile" accept=".txt,text/plain" hidden></label>
        <button type="button" class="secondary" id="caseSample">範例格式</button></div>
      <textarea id="caseTxt" class="json" style="min-height:260px"></textarea>
      <div class="acts"><button type="button" class="primary" id="caseParse">解析</button></div>
      <div id="caseList"></div><div class="bar mt"><button type="button" id="caseAll" class="hidden">全部執行</button><button type="button" id="caseCsv" class="secondary hidden">下載測試結果 CSV</button></div><div id="caseRun"></div>`, true);
    $('caseFile').onchange = async (e) => { const f = e.target.files[0]; if (f) $('caseTxt').value = await f.text(); };
    $('caseSample').onclick = () => {
      $('caseTxt').value = `[案例 TC01 一般零售店]
商品: PL01 營業處所公共意外責任保險
要保人（被保險人）: 藍天文具行、12345678、王小明、02-12345678、新北市板橋區文化路1號、abc@example.com
保險期間與保額: 1160101、1170101、100、400、100、1000
營業處所:
1.本店、新北市、一般零售店舖、80、5、500、自動灑水、0、0、2
附加條款: 廣告看板及招牌責任附加條款、建築物承租人火災責任附加條款(保額:5000萬)
自負額與試算: 2500
[預期結果]
# 11414 × 灑水 0.95 = 10843；招牌 2 面 × 800 = 1600；承租人火災 5000 萬 × 10000 × 0.0003 = 15000
狀態: 可投保
主保費: 10843
附加條款保費: 廣告看板及招牌責任附加條款=1600、建築物承租人火災責任附加條款=15000
保費: 27443
`;
    };
    $('caseParse').onclick = () => {
      CASES = CaseParse.parse($('caseTxt').value, caseMeta());
      if (!CASES.length) { toast('沒有讀到案例', true); return; }
      $('caseList').innerHTML = `<table class="t mt"><thead><tr><th>#</th><th>案例</th><th>商品</th><th>預期</th><th>解析</th><th></th></tr></thead><tbody>
        ${CASES.map((c, i) => `<tr><td>${i + 1}</td><td>${esc(c.name)}</td><td>${esc(c.product || '')}</td><td>${esc([c.expect.status, c.expect.premium !== undefined ? num(c.expect.premium) : ''].filter(Boolean).join(' '))}</td>
          <td>${c.errors.length ? `<span class="bad">${esc(c.errors.join('；'))}</span>` : c.warnings.length ? `<span class="mini">${esc(c.warnings.join('；'))}</span>` : '正常'}</td>
          <td><button type="button" class="small primary" data-ci="${i}">帶入畫面</button></td></tr>`).join('')}</tbody></table>`;
      $('caseAll').classList.toggle('hidden', CASES.length < 1);
      $('caseRun').innerHTML = '';
    };
    $('caseAll').onclick = (e) => busy(e.target, () => runAll(e.target));
    $('mBody').onclick = (e) => {
      const i = e.target.dataset.ci;
      if (i === undefined) return;
      closeModal();
      applyCase(CASES[Number(i)]).catch((err) => toast(err.message, true));
    };
  };

  // ═════════ 報價單清單 ═════════
  async function loadList() {
    const rows = await get('quotes', { status: $('fStatus').value, kw: $('fKw').value.trim(), mine: $('fMine').checked ? '1' : '' });
    $('listBox').innerHTML = rows.length ? `<div class="wrap"><table class="t"><thead><tr><th>報價單號</th><th>商品</th><th>要保人</th><th>保險期間</th><th class="n">試算保費</th><th class="n">確定保費</th><th>狀態</th>${me.type === 'E' ? '<th>業代</th>' : ''}<th>更新</th><th></th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td class="mono">${esc(r.quote_no)}</td><td>${esc(r.product_name)}</td><td>${esc(r.insured_name)}</td><td>${rocShow(r.period_from)}～${rocShow(r.period_to)}</td>
        <td class="n">${num(r.premium)}</td><td class="n money">${num(r.final_premium)}</td><td>${tag(r.status)}</td>${me.type === 'E' ? `<td>${esc(r.agent_code)}</td>` : ''}
        <td class="mini">${esc(tw(r.updated_at))}</td>
        <td><button type="button" class="small" data-open="${r.id}">${EDITABLE.includes(r.status) ? '修改' : '查看'}</button> <button type="button" class="small" data-view="${r.id}">明細</button></td></tr>`).join('')}
      </tbody></table></div>` : empty('沒有報價單');
  }
  $('btnFind').onclick = (e) => busy(e.target, loadList);
  $('fKw').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('btnFind').click(); });
  $('fStatus').addEventListener('change', () => loadList().catch((e) => toast(e.message, true)));
  $('listBox').addEventListener('click', async (e) => {
    const o = e.target.dataset.open, v = e.target.dataset.view;
    try {
      if (o) { const q = await get('quote', { id: o }); if (EDITABLE.includes(q.status)) loadIntoForm(q); else viewQuote(q); }
      if (v) viewQuote(await get('quote', { id: v }));
    } catch (err) { toast(err.message, true); }
  });

  function viewQuote(q, uwMode) {
    const g = META.products.find((p) => p.code === q.product).grp;
    const inp = q.input || {};
    const qp = paramsOf(q.product);
    const lim = inp.limits ? Object.entries(inp.limits).map(([k, v]) => `${limLabel(k, qp).replace('（萬）', '')} ${num(v)} 萬`).join('、') : '';
    const actions = [];
    if (!uwMode) {
      if (q.status === '可投保') actions.push('<button type="button" class="primary" data-a="submit">確認報價</button>');
      if (q.status === '需核保') actions.push('<button type="button" class="primary" data-a="submit">送核保</button>');
      if (EDITABLE.includes(q.status)) actions.push('<button type="button" data-a="edit">修改</button>');
      actions.push('<button type="button" data-a="copy">複製成新報價</button>');
      if (!['作廢', '已出單'].includes(q.status)) actions.push('<button type="button" class="danger" data-a="void">作廢</button>');
    }
    actions.push('<button type="button" class="secondary" data-a="print">列印報價單</button>');
    const uw = uwMode ? `<fieldset class="box2 mt"><legend>核保</legend><div class="bar">
        <label>核定保費 <input id="uwPrem" class="num" inputmode="numeric" value="${q.premium ?? ''}" style="width:120px"> 元</label>
        <label class="grow">意見／拒保原因 <input id="uwNote" maxlength="200" style="width:100%"></label></div>
        <div class="acts"><button type="button" class="primary" data-a="approve">核保通過</button><button type="button" class="danger" data-a="reject">拒保</button></div></fieldset>` : '';
    modal(`${q.quote_no}　${q.product_name}`, `<p>${tag(q.status)}　要保人：<b>${esc(q.insured.name)}</b> ${esc(q.insured.tax_id || '')}　業代：${esc(q.agent_code)}　期間：${rocShow(q.period_from)}～${rocShow(q.period_to)}</p>
      <p class="mini">${esc(lim)}${inp.deductible ? `　自負額 ${num(inp.deductible)} 元` : ''}　費率版本：${esc(Object.entries(q.param_vers || {}).map(([k, v]) => `${k} v${v}`).join('、'))}</p>
      ${q.final_premium !== null ? `<p>確定保費：<b class="money">NT$ ${num(q.final_premium)}</b>${q.uw_note ? `　核保意見：${esc(q.uw_note)}` : ''}</p>` : (q.uw_note ? `<p>核保意見：${esc(q.uw_note)}</p>` : '')}
      ${resultHtml(q.result, g)}${uw}
      <details class="mt"><summary>處理紀錄</summary><table class="t">${q.logs.map((l) => `<tr><td class="mini">${esc(tw(l.at))}</td><td>${esc(l.action)}</td><td>${esc(l.user_code)}</td><td>${esc(l.note)}</td></tr>`).join('')}</table></details>
      <div class="acts">${actions.join('')}</div>`, true);
    $('mBody').querySelector('.acts:last-child').addEventListener('click', (e) => {
      const a = e.target.dataset.a;
      if (!a) return;
      busy(e.target, async () => {
        if (a === 'print') return printQuote(q.id);
        if (a === 'edit') { closeModal(); return loadIntoForm(q); }
        if (a === 'submit') { const x = await post({ op: 'submit', id: q.id }); toast(`${q.quote_no} ${x.status}`); }
        if (a === 'copy') { const x = await post({ op: 'copy', id: q.id }); toast(`已複製為 ${x.quote_no}`); closeModal(); return loadIntoForm(await get('quote', { id: x.id })); }
        if (a === 'void') { const note = prompt('作廢原因（可空白）'); if (note === null) return; await post({ op: 'void', id: q.id, note }); toast('已作廢'); }
        closeModal(); loadList().catch(() => {});
      });
    });
    if (uwMode) {
      $('mBody').querySelector('fieldset .acts').addEventListener('click', (e) => {
        const a = e.target.dataset.a;
        if (!a) return;
        busy(e.target, async () => {
          await post({ op: 'uw', id: q.id, decision: a, premium: $('uwPrem').value, note: $('uwNote').value });
          toast(`${q.quote_no} ${a === 'approve' ? '核保通過' : '拒保'}`);
          closeModal(); loadUw();
        });
      });
    }
  }

  // ═════════ 核保 ═════════
  async function loadUw() {
    const rows = await get('quotes', { status: '送核保' });
    $('uwBox').innerHTML = rows.length ? `<table class="t"><thead><tr><th>報價單號</th><th>商品</th><th>要保人</th><th>業代</th><th class="n">試算保費</th><th></th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td>${esc(r.quote_no)}</td><td>${esc(r.product_name)}</td><td>${esc(r.insured_name)}</td><td>${esc(r.agent_type)} ${esc(r.agent_code)}</td><td class="n">${num(r.premium) || '—'}</td>
        <td><button type="button" class="small primary" data-uw="${r.id}">核保</button></td></tr>`).join('')}</tbody></table>` : empty('目前沒有待核保的報價單');
  }
  $('uwBox').addEventListener('click', async (e) => {
    if (!e.target.dataset.uw) return;
    try { viewQuote(await get('quote', { id: e.target.dataset.uw }), true); } catch (err) { toast(err.message, true); }
  });

  // ═════════ 費率參數 ═════════
  const GRP_NAME = { PL: '公共意外', EL: '電梯', EM: '僱主意外', EC: '僱主補償', SHORT: '短期費率', LEGAL: '法定最低保額', XE: '超額僱主', PR: '產品責任', PO: '意外污染',
    CA: '營繕承包人', AE: '建築師技師', MD: '醫師業務', CP: '會計師', LW: '律師', AG: '代理人經紀人', AD: '公證人', TR: '旅行業', EV: '活動事件', MR: '大眾捷運', RW: '鐵路', G: '個案核保問卷' };
  async function loadParams() {
    const rows = await get('params');
    $('paramBox').innerHTML = `<table class="t"><thead><tr><th>群組</th><th class="n">版本</th><th>生效日</th><th>狀態</th><th>說明</th><th>建立</th><th></th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td>${r.grp} ${GRP_NAME[r.grp] || ''}</td><td class="n">v${r.version}</td><td>${rocShow(r.eff_date)}</td><td>${tag(r.status)}${META.versions[r.grp] === r.version ? ' <span class="mini">使用中</span>' : ''}</td>
        <td>${esc(r.note)}</td><td class="mini">${esc(r.created_by)} ${esc(tw(r.created_at).slice(0, 10))}</td><td><button type="button" class="small" data-p="${r.id}">${r.status === '草稿' ? '編輯' : '查看'}</button></td></tr>`).join('')}</tbody></table>`;
  }
  $('paramBox').addEventListener('click', async (e) => {
    if (!e.target.dataset.p) return;
    try {
      const p = await get('param', { id: e.target.dataset.p });
      const draft = p.status === '草稿';
      modal(`${p.grp} ${GRP_NAME[p.grp] || ''}　v${p.version}（${p.status}）`, `<p class="hint">${draft ? '編輯 JSON 後儲存；儲存時系統會用這組參數試算一次，結構有誤會擋下。' : '生效中的參數不能直接改，請「另存新草稿」後修改。'}</p>
        <label>說明 <input id="pNote" value="${esc(p.note || '')}" maxlength="100" style="width:60%"></label>
        <textarea id="pJson" class="json mt" ${draft ? '' : 'readonly'}>${esc(JSON.stringify(p.params, null, 2))}</textarea>
        <div class="acts">${draft ? `<button type="button" data-a="save" class="primary">儲存草稿</button>
          <label>生效日 <input id="pEff" class="d7" maxlength="7" value="${roc(taipei())}"></label><button type="button" data-a="on">設為生效</button>
          <button type="button" data-a="del" class="danger">刪除草稿</button><button type="button" data-a="test">用此草稿執行測試</button>` : '<button type="button" data-a="new" class="primary">另存新草稿</button>'}</div><div id="pTest"></div>`, true);
      $('mBody').querySelector('.acts').addEventListener('click', (ev) => {
        const a = ev.target.dataset.a;
        if (!a) return;
        busy(ev.target, async () => {
          if (a === 'save') await post({ op: 'paramsave', id: p.id, grp: p.grp, params: $('pJson').value, note: $('pNote').value });
          if (a === 'new') { const x = await post({ op: 'paramsave', grp: p.grp, params: $('pJson').value, note: $('pNote').value || `由 v${p.version} 複製` }); toast(`已建立 v${x.version} 草稿`); }
          if (a === 'on') {
            await post({ op: 'paramsave', id: p.id, grp: p.grp, params: $('pJson').value, note: $('pNote').value });
            if (!confirm(`${p.grp} v${p.version} 自 ${$('pEff').value} 起生效？之後的新報價都會用這個版本。`)) return;
            await post({ op: 'paramon', id: p.id, eff_date: $('pEff').value });
            META = { ...META, ...(await get('meta')) };
          }
          if (a === 'del') { if (!confirm('刪除這個草稿？')) return; await post({ op: 'paramdel', id: p.id }); }
          if (a === 'test') {
            await post({ op: 'paramsave', id: p.id, grp: p.grp, params: $('pJson').value, note: $('pNote').value });
            const d = await api('/api/test', { method: 'POST', body: { op: 'run', draft_id: p.id } });
            $('pTest').innerHTML = `<p class="hint mt">用草稿參數重算全部啟用案例（不影響案例的最近結果）。「不符」就是這次改費率會改變結果的案例，請確認是否符合預期。</p>${runHtml(d)}`;
            return;
          }
          if (a === 'save') toast('已儲存');
          closeModal(); loadParams();
        });
      });
    } catch (err) { toast(err.message, true); }
  });

  // ═════════ 測試案例庫（常態測試：AI 產生、匯入、執行、基準、紀錄） ═════════
  const tget = (op, params = {}) => api(`/api/test?${new URLSearchParams({ op, ...params })}`);
  const tpost = (body) => api('/api/test', { method: 'POST', body });
  let TCASES = [];
  const lastTag = (c) => {
    if (!c.last_run_at) return '<span class="mini">未執行</span>';
    const t = `<br><span class="mini">${esc(tw(c.last_run_at).slice(5))}</span>`;
    if (c.last_pass === true) return `<span class="okc">✔ 通過</span>${t}`;
    if (c.last_pass === false) return `<span class="bad">✘ 不符</span>${t}`;
    return `<span class="mini">未設基準</span>${t}`;
  };
  async function loadTests() {
    const d = await tget('cases', { suite: $('tSuite').value, status: $('tStatus').value });
    TCASES = d.cases;
    const cur = $('tSuite').value;
    $('tSuite').innerHTML = `<option value="">全部</option>${d.suites.map((x) => `<option value="${esc(x.suite)}">${esc(x.suite)}（${x.active}/${x.n}）</option>`).join('')}`;
    $('tSuite').value = d.suites.some((x) => x.suite === cur) ? cur : '';
    $('tList').innerHTML = TCASES.length ? `<div class="wrap"><table class="t"><thead><tr><th><input type="checkbox" id="tAll"></th><th>案例組</th><th>案例</th><th>商品</th><th>來源</th><th>狀態</th><th>最近結果</th><th>實際</th><th></th></tr></thead><tbody>
      ${TCASES.map((c) => { const r = c.last_detail && c.last_detail.result; return `<tr class="${c.last_pass === false ? 'bad' : ''}"><td><input type="checkbox" class="tck" value="${c.id}"></td><td>${esc(c.suite)}</td><td>${esc(c.name)}</td><td>${esc(c.product)}</td><td>${esc(c.source)}</td><td>${tag(c.status)}</td>
        <td>${lastTag(c)}</td><td class="mini">${r ? `${esc(r.status)} ${r.premium === null ? '' : num(r.premium)}` : ''}</td>
        <td><button type="button" class="small" data-tv="${c.id}">明細</button> <button type="button" class="small" data-tf="${c.id}">帶入畫面</button></td></tr>`; }).join('')}
      </tbody></table></div>` : empty('案例庫是空的：按「AI 產生案例」或「匯入案例」開始');
    const all = $('tAll');
    if (all) all.onchange = () => document.querySelectorAll('.tck').forEach((x) => { x.checked = all.checked; });
  }
  const checked = () => [...document.querySelectorAll('.tck:checked')].map((x) => Number(x.value));
  $('tSuite').onchange = () => loadTests().catch((e) => toast(e.message, true));
  $('tStatus').onchange = $('tSuite').onchange;

  function runHtml(d) {
    const bad = d.detail.filter((x) => x.pass === false);
    const nob = d.detail.filter((x) => x.pass === null);
    return `<div class="chk ${d.failed ? 'fail' : 'pass'}"><b>${esc(d.scope)}｜${esc(d.params_note)}：通過 ${d.passed}／不符 ${d.failed}／未設基準 ${d.nobase}（共 ${d.total}）</b>
      ${bad.length ? `<table class="t mt"><thead><tr><th>案例</th><th>不符項目</th><th></th></tr></thead><tbody>${bad.map((x) => `<tr class="bad"><td>${esc(x.name)}</td><td>${x.fails.map((f) => `${esc(f.item)}：預期 ${esc(show(f.expect))}，實際 ${esc(show(f.actual))}`).join('<br>')}</td><td><button type="button" class="small" data-tv="${x.id}">明細</button></td></tr>`).join('')}</tbody></table>` : ''}
      ${nob.length ? `<p class="mini mt">未設基準：${nob.map((x) => `${esc(x.name)}（${esc(x.status || '')} ${x.premium === null ? '' : num(x.premium)}）`).join('、')}　→ 確認實際結果正確後勾選按「確認並設為基準」</p>` : ''}</div>`;
  }
  async function doRun(body, btn) {
    const old = btn.textContent;
    btn.textContent = '執行中…';
    try {
      const d = await tpost({ op: 'run', ...body });
      $('tRunBox').innerHTML = runHtml(d);
      if (!body.draft_id) await loadTests();
      return d;
    } finally { btn.textContent = old; }
  }
  $('tRunAll').onclick = (e) => busy(e.target, () => doRun({ suite: $('tSuite').value }, e.target));
  $('tRunSel').onclick = (e) => busy(e.target, async () => { const ids = checked(); if (!ids.length) throw new Error('請勾選案例'); await doRun({ ids }, e.target); });
  $('tBase').onclick = (e) => busy(e.target, async () => {
    const ids = checked();
    if (!ids.length) throw new Error('請勾選案例');
    if (!confirm(`以目前生效參數的計算結果，作為這 ${ids.length} 個案例的預期結果並啟用？\n請先確認實際結果是正確的。`)) return;
    const d = await tpost({ op: 'baseline', ids });
    toast(`已設基準 ${d.done.length} 案${d.bad.length ? `；無法設定：${d.bad.join('；')}` : ''}`, d.bad.length > 0);
    await loadTests();
  });
  const setSt = (st) => (e) => busy(e.target, async () => { const ids = checked(); if (!ids.length) throw new Error('請勾選案例'); await tpost({ op: 'status', ids, status: st }); toast(`已${st} ${ids.length} 案`); await loadTests(); });
  $('tOn').onclick = setSt('啟用');
  $('tOff').onclick = setSt('停用');
  $('tDel').onclick = (e) => busy(e.target, async () => { const ids = checked(); if (!ids.length) throw new Error('請勾選案例'); if (!confirm(`刪除 ${ids.length} 個案例？`)) return; await tpost({ op: 'delete', ids }); await loadTests(); });
  $('tExport').onclick = (e) => busy(e.target, async () => { const d = await tget('export', { suite: $('tSuite').value }); download(`測試案例_${$('tSuite').value || '全部'}_${roc(taipei())}.txt`, d.text, 'text/plain'); });

  // 明細／編輯
  async function viewCase(id) {
    const c = await tget('case', { id });
    const det = c.last_detail;
    const r = det && det.result;
    modal(`${c.suite}｜${c.name}`, `<div class="bar"><label>案例組 <input id="tcSuite" value="${esc(c.suite)}" maxlength="40"></label><label class="grow">名稱 <input id="tcName" value="${esc(c.name)}" maxlength="120" style="width:100%"></label>${tag(c.status)}<span class="mini">${esc(c.source)}・${esc(c.created_by || '')}</span></div>
      <textarea id="tcBody" class="json mt" style="min-height:300px">${esc(c.body)}</textarea>
      ${det ? `<h4>最近執行（${esc(tw(c.last_run_at))}）</h4>${det.chk && det.chk.length ? checkHtml(det.chk) : '<p class="hint">沒有預期結果：確認下面的實際結果正確後，可按「設為基準」。</p>'}
        ${r ? `<p>實際：<b>${esc(r.status)}</b>　保費 ${r.premium === null ? '—' : num(r.premium)}</p>${(r.errors || []).length ? `<ul class="msgs err">${r.errors.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}${(r.uw || []).length ? `<ul class="msgs uw">${r.uw.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}${(r.warnings || []).length ? `<ul class="msgs warn">${r.warnings.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}` : ''}` : '<p class="hint">尚未執行。</p>'}
      <div class="acts"><button type="button" class="primary" data-a="save">儲存</button><button type="button" data-a="run">執行</button><button type="button" data-a="base">設為基準</button><button type="button" data-a="fill">帶入畫面</button></div>`, true);
    $('mBody').querySelector('.acts').onclick = (e) => {
      const a = e.target.dataset.a;
      if (!a) return;
      busy(e.target, async () => {
        if (a === 'fill') { closeModal(); return fillCase($('tcBody').value); }
        if (a === 'save' || a === 'run' || a === 'base') {
          if ($('tcBody').value !== c.body || $('tcName').value !== c.name || $('tcSuite').value !== c.suite) {
            const x = await tpost({ op: 'save', id: c.id, name: $('tcName').value, suite: $('tcSuite').value, body: $('tcBody').value });
            if (x.warnings.length) toast(`已儲存；解析提醒：${x.warnings.join('；')}`, true); else if (a === 'save') toast('已儲存');
          }
        }
        if (a === 'run') await tpost({ op: 'run', ids: [c.id] });
        if (a === 'base') { if (!confirm('以目前結果作為預期結果並啟用？')) return; await tpost({ op: 'baseline', ids: [c.id] }); }
        await loadTests();
        if (a === 'save') closeModal(); else viewCase(c.id);
      });
    };
  }
  async function fillCase(text) {
    const [c] = CaseParse.parse(text, caseMeta());
    if (!c) throw new Error('案例無法解析');
    await applyCase(c);
  }
  document.addEventListener('click', (e) => {
    const v = e.target.dataset.tv, f = e.target.dataset.tf;
    if (v) { if (!$('modal').classList.contains('hidden')) closeModal(); viewCase(Number(v)).catch((err) => toast(err.message, true)); }
    if (f) busy(e.target, async () => { const c = await tget('case', { id: f }); await fillCase(c.body); });
  });
  $('tNew').onclick = () => {
    modal('新增測試案例', `<div class="bar"><label>案例組 <input id="tnSuite" value="${esc($('tSuite').value || '一般')}" maxlength="40"></label></div>
      <textarea id="tnBody" class="json mt" style="min-height:300px">[案例 新案例]
商品: PL01
要保人（被保險人）: 測試商行
保險期間與保額: 1160101、1170101、100、400、100、1000
營業處所:
1.本店、新北市、一般零售店舖、80、自有
自負額與試算: 2500
[預期結果]
狀態: 可投保
</textarea><div class="acts"><button type="button" class="primary" id="tnOk">儲存</button></div>`, true);
    $('tnOk').onclick = (e) => busy(e.target, async () => { await tpost({ op: 'save', suite: $('tnSuite').value, body: $('tnBody').value }); closeModal(); await loadTests(); });
  };

  // 匯入
  function importModal(title, text, suite, source, after) {
    modal(title, `<p class="hint">一段文字可含多個案例（用 <code>[案例 名稱]</code> 分隔）。匯入後為「草稿」；有 [預期結果] 的可直接啟用，沒有的請執行後「確認並設為基準」。</p>
      <div class="bar"><label>案例組 <input id="tiSuite" value="${esc(suite)}" maxlength="40"></label>
        <label class="filebtn secondary">選擇案例檔<input type="file" id="tiFile" accept=".txt,text/plain" hidden></label><span id="tiInfo" class="mini"></span></div>
      <textarea id="tiTxt" class="json mt" style="min-height:300px">${esc(text || '')}</textarea>
      <div id="tiParse"></div>
      <div class="acts"><button type="button" id="tiCheck">檢查格式</button><button type="button" class="primary" id="tiOk">存入案例庫</button></div>`, true);
    const check = () => {
      const cs = CaseParse.parse($('tiTxt').value, caseMeta());
      $('tiParse').innerHTML = cs.length ? `<table class="t mt"><thead><tr><th>案例</th><th>商品</th><th>預期</th><th>解析</th></tr></thead><tbody>${cs.map((c) => `<tr class="${c.errors.length ? 'bad' : ''}"><td>${esc(c.name)}</td><td>${esc(c.product || '')}</td><td>${esc(c.expect.status || '（無）')}</td><td>${c.errors.length ? esc(c.errors.join('；')) : c.warnings.length ? `<span class="mini">${esc(c.warnings.join('；'))}</span>` : '正常'}</td></tr>`).join('')}</tbody></table>` : empty('沒有讀到案例');
    };
    if (text) check();
    $('tiFile').onchange = async (e) => { const f = e.target.files[0]; if (f) { $('tiTxt').value = await f.text(); $('tiInfo').textContent = f.name; check(); } };
    $('tiCheck').onclick = check;
    $('tiOk').onclick = (e) => busy(e.target, async () => {
      const d = await tpost({ op: 'import', text: $('tiTxt').value, suite: $('tiSuite').value, source });
      closeModal();
      $('tSuite').value = d.suite;
      await loadTests();
      if (d.skipped.length) toast(`存入 ${d.saved.length} 案；略過 ${d.skipped.length} 案：${d.skipped.map((x) => `${x.name}（${x.errors[0]}）`).join('；')}`, true);
      else toast(`已存入 ${d.saved.length} 案（草稿）`);
      if (after && d.saved.length) await after(d.saved.map((x) => x.id));
    });
  }
  $('tImport').onclick = () => importModal('匯入測試案例', '', $('tSuite').value || '一般', '匯入');

  // AI 產生
  const FOCUS = ['附加條款適用條件（不適用要擋）', '各縣市法定最低保額邊界', '面積、員工、營業額級距邊界', '送核保條件', '輸入錯誤與不合理資料', '員工名冊異常', '短期與自負額'];
  $('tAi').onclick = () => {
    const prods = META.products.filter((p) => p.enabled);
    modal('AI 產生測試案例', `<p class="hint">AI 依目前生效的費率、行業、附加條款與法定保額規則產生案例，只寫預期狀態與訊息，不寫保費；保費由系統計算、你確認後設為基準。案例使用虛構資料。</p>
      <div class="grid4"><label>商品<select id="aiProd"><option value="">不限（混合）</option>${prods.map((p) => `<option value="${p.code}">${p.code} ${esc(p.name)}</option>`).join('')}</select></label>
        <label>案例數<input id="aiCount" type="number" min="1" max="10" value="5"></label>
        <label class="span2">存入案例組<input id="aiSuite" value="AI-${roc(taipei())}" maxlength="40"></label></div>
      <label class="mt" style="display:block">測試重點<textarea id="aiFocus" class="json" style="min-height:80px" placeholder="例：餐飲業在各縣市的法定最低保額，含剛好等於面積門檻的情況"></textarea></label>
      <div class="bar" id="aiChips">${FOCUS.map((f) => `<button type="button" class="small secondary" data-fc="${esc(f)}">${esc(f)}</button>`).join('')}</div>
      <div class="acts"><button type="button" class="primary" id="aiGo">產生</button></div>`, true);
    $('aiChips').onclick = (e) => { if (e.target.dataset.fc) $('aiFocus').value += ($('aiFocus').value ? '；' : '') + e.target.dataset.fc; };
    $('aiGo').onclick = (e) => busy(e.target, async () => {
      e.target.textContent = 'AI 產生中（約 20～50 秒）…';
      try {
        const suite = $('aiSuite').value;
        const d = await tpost({ op: 'ai', product: $('aiProd').value, count: $('aiCount').value, focus: $('aiFocus').value });
        importModal(`AI 產生的案例（${d.cases.length} 個，請檢視修改後存入）`, d.text, suite, 'AI', async (ids) => {
          $('tRunBox').innerHTML = '<p class="hint">執行剛存入的案例…</p>';
          const r = await tpost({ op: 'run', ids });
          $('tRunBox').innerHTML = runHtml(r);
          await loadTests();
        });
      } finally { e.target.textContent = '產生'; }
    });
  };

  // 執行紀錄
  $('tRuns').onclick = (e) => busy(e.target, async () => {
    const rows = await tget('runs');
    modal('測試執行紀錄', rows.length ? `<table class="t"><thead><tr><th>時間</th><th>範圍</th><th>參數</th><th class="n">通過</th><th class="n">不符</th><th class="n">未設基準</th><th>執行者</th><th></th></tr></thead><tbody>
      ${rows.map((r) => `<tr class="${r.failed ? 'bad' : ''}"><td>${esc(tw(r.run_at))}</td><td>${esc(r.scope)}</td><td>${esc(r.params_note)}</td><td class="n">${r.passed}</td><td class="n">${r.failed}</td><td class="n">${r.nobase}</td><td>${esc(r.run_by)}</td><td><button type="button" class="small" data-rid="${r.id}">結果</button></td></tr>`).join('')}</tbody></table><div id="runDet"></div>` : empty('還沒有執行紀錄'), true);
    $('mBody').onclick = (ev) => { const id = ev.target.dataset.rid; if (id) busy(ev.target, async () => { $('runDet').innerHTML = runHtml(await tget('run', { id })); }); };
  });

  // ═════════ 列印報價單 ═════════
  async function printQuote(id) {
    const q = await get('quote', { id });
    const g = META.products.find((p) => p.code === q.product).grp;
    const r = q.result || {};
    const inp = q.input || {};
    const final = q.final_premium ?? r.premium;
    const qp = paramsOf(q.product) || {};
    const lim = inp.limits ? `<table><tr>${Object.keys(inp.limits).map((k) => `<th>${limLabel(k, qp).replace('（萬）', '')}</th>`).join('')}</tr><tr>${Object.values(inp.limits).map((v) => `<td class="n">NT$ ${num(v * 10000)}</td>`).join('')}</tr></table>` : '';
    let detail = '';
    if (g === 'PL') detail = `<table><tr><th>#</th><th>處所</th><th>縣市</th><th>行業</th><th>面積㎡</th></tr>${(inp.sites || []).map((s, i) => `<tr><td>${i + 1}</td><td>${esc(s.name || '')}</td><td>${esc(s.county)}</td><td>${esc((META.params.PL.industries.find((x) => x.code === s.industry) || {}).name || s.industry)}</td><td class="n">${num(s.area)}</td></tr>`).join('')}</table>`;
    if (g === 'EL') detail = `<table><tr><th>#</th><th>電梯</th><th>用途</th><th>樓層</th><th>載客</th></tr>${(inp.elevators || []).map((e, i) => `<tr><td>${i + 1}</td><td>${esc(e.name || '')}</td><td>${esc(e.usage)}</td><td class="n">${e.floors}</td><td class="n">${e.capacity}</td></tr>`).join('')}</table>`;
    if (g === 'EM' || g === 'EC') detail = `<p>被保險員工 ${(inp.staff || []).length} 人（名冊詳附件）</p>`;
    if (isGen(g)) {
      const show = (d, v) => (d.type === 'check' ? (v ? '是' : '否') : d.type === 'select' ? ((d.options.find(([k]) => String(k) === String(v)) || [])[1] || v) : d.type === 'date' ? rocShow(v) : (d.type === 'num' || d.type === 'int') ? num(v) : v);
      detail = `<table>${(qp.form || []).filter((d) => inp.f && inp.f[d.k] !== '' && inp.f[d.k] !== undefined).map((d) => `<tr><th style="width:35%">${esc(d.label)}</th><td>${esc(show(d, inp.f[d.k]))}</td></tr>`).join('')}
        ${qp.claims_made ? `<tr><th>承保基礎</th><td>索賠基礎制，追溯日 ${rocShow(inp.retro_date)}</td></tr>` : ''}</table>`;
      if (qp.rows && (inp.rows || []).length) detail += `<h2>${esc(qp.rows.label)}</h2><table><tr>${qp.rows.cols.map((c) => `<th>${esc(c.label)}</th>`).join('')}</tr>${inp.rows.map((r) => `<tr>${qp.rows.cols.map((c) => `<td>${esc(show(c, r[c.k]))}</td>`).join('')}</tr>`).join('')}</table>`;
    }
    let area = $('printArea');
    if (!area) { area = document.createElement('div'); area.id = 'printArea'; document.body.appendChild(area); }
    area.innerHTML = `<h1>藍天產物保險股份有限公司　報價單</h1>
      <p style="text-align:center">${esc(q.product_name)}　報價單號 ${esc(q.quote_no)}　報價日 ${rocShow(tw(q.created_at).slice(0, 10))}</p>
      <h2>要保人／被保險人</h2><p>${esc(q.insured.name)}　統一編號 ${esc(q.insured.tax_id || '')}　${esc(q.insured.address || '')}</p>
      <h2>保險期間</h2><p>民國 ${rocShow(inp.period_from)} 中午 12 時起至 ${rocShow(inp.period_to)} 中午 12 時止</p>
      ${lim ? `<h2>保險金額</h2>${lim}` : ''}${inp.deductible ? `<p>每一事故自負額 NT$ ${num(inp.deductible)}</p>` : ''}
      <h2>承保明細</h2>${detail}
      ${(r.riders || []).length ? `<h2>附加條款</h2><table>${r.riders.map((x) => `<tr><td>${esc(x.name)}</td><td class="n">NT$ ${num(x.premium)}</td></tr>`).join('')}</table>` : ''}
      <h2>保險費</h2><p style="font-size:16px"><b>${final === null || final === undefined ? '待核保' : `NT$ ${num(final)} 元`}</b>（${esc(q.status)}）</p>
      <div class="foot">本報價單有效期間 30 日；實際承保條件與保費以本公司核保及正式保險單為準。<br>報價業代：${esc(q.agent_code)} ${esc(q.agent_name || '')}</div>`;
    window.print();
  }

  // ═════════ 登入（由產險系統選單帶 ?sso= 進入） ═════════
  async function boot() {
    const u = new URL(location.href);
    const sso = u.searchParams.get('sso');
    if (sso) {
      u.searchParams.delete('sso');
      history.replaceState(null, '', u.pathname + u.search);
      const r = await fetch('/api/auth', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'sso', token: sso }) });
      if (!r.ok) {
        const d = await r.json().catch(() => ({}));
        document.body.innerHTML = `<div class="msg err" style="max-width:520px;margin:60px auto">${esc(d.error || '登入失敗')}<br><br><a href="${esc(d.login || '/')}">回產險系統登入</a></div>`;
        return;
      }
    }
    const r = await fetch('/api/auth?me=1', { credentials: 'same-origin' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { location.href = d.login || '/'; return; }
    me = d;
    $('who').textContent = `${d.type === 'E' ? '公司業代' : '保經業代'} ${d.code}${d.name ? ' ' + d.name : ''}`;
    $('btnMenu').onclick = () => { location.href = d.menu; };
    $('btnLogout').onclick = async () => {
      await fetch('/api/auth', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'logout' }) });
      location.href = d.menu;
    };
    if (d.type === 'E') document.querySelectorAll('.staff').forEach((el) => el.classList.remove('hidden'));
    META = await get('meta');
    fillProducts();
    $('qProduct').value = 'PL01';
    resetForm(false);
    periodNote();
    legalHint();
    loadList().catch((e) => toast(e.message, true));
  }
  boot().catch((e) => toast(e.message, true));
})();
