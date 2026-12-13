/* 藍天產險 商業責任保險 B2B 報價（前端） */
(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (n) => (n === null || n === undefined || n === '' ? '' : Number(n).toLocaleString('zh-TW'));
  const taipei = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  const roc = (iso) => { if (!iso) return ''; const [y, m, d] = String(iso).slice(0, 10).split('-'); return `${String(Number(y) - 1911).padStart(3, '0')}${m}${d}`; };
  const rocShow = (iso) => { const r = roc(iso); return r ? `${r.slice(0, 3)}/${r.slice(3, 5)}/${r.slice(5)}` : ''; };
  const isoOf = (r) => (/^\d{7}$/.test(r) ? `${Number(r.slice(0, 3)) + 1911}-${r.slice(3, 5)}-${r.slice(5, 7)}` : '');
  const addYear = (iso) => `${Number(iso.slice(0, 4)) + 1}${iso.slice(4)}`;
  const LIMITS = { person: '每一個人體傷（萬）', accident: '每一事故體傷（萬）', property: '每一事故財損（萬）', aggregate: '保險期間最高（萬）' };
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
  }
  document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));

  const prod = () => META.products.find((p) => p.code === $('qProduct').value);
  const grp = () => (prod() || {}).grp;
  const P = () => META.params[grp()];

  // ═════════ 報價表單 ═════════
  function fillProducts() {
    const enabled = META.products.filter((p) => p.enabled);
    const off = META.products.filter((p) => !p.enabled);
    $('qProduct').innerHTML = `<optgroup label="開放報價">${enabled.map((p) => `<option value="${p.code}">${p.code} ${esc(p.name)}</option>`).join('')}</optgroup>
      <optgroup label="尚未開放（第二批以後）">${off.map((p) => `<option value="${p.code}" disabled>${p.code} ${esc(p.name)}</option>`).join('')}</optgroup>`;
  }
  const industriesFor = () => {
    const p = prod();
    const all = META.params.PL.industries;
    return p && p.industries ? all.filter((i) => p.industries.includes(i.code)) : all;
  };

  function newSite() { const ind = industriesFor()[0]; return { name: '', county: '', industry: ind ? ind.code : '', area: '', staff: '', turnover: '' }; }
  function newEl() { return { name: '', usage: 'B', floors: '', capacity: '' }; }
  function newStaff() { return grp() === 'EC' ? { name: '', job: '', cls: '1', limit: '' } : { name: '', job: '', cls: 'A', salary: '', labor: true }; }

  function resetForm(keepInsured) {
    Object.assign(S, { id: null, quote_no: '', status: '', riders: {} });
    if (!keepInsured) ['iName', 'iTax', 'iContact', 'iPhone', 'iAddr', 'iEmail'].forEach((k) => { $(k).value = ''; });
    const t = taipei();
    $('pFrom').value = roc(t); $('pTo').value = roc(addYear(t));
    S.sites = [newSite()]; S.elevators = [newEl()]; S.staff = [];
    applyProduct(true);
  }

  /** 換商品：切換畫面區塊、保額欄位、自負額選單 */
  function applyProduct(fillBasic) {
    const g = grp();
    const p = prod();
    document.querySelectorAll('.tplPL, .tplEL, .tplEM, .tplEC').forEach((el) => {
      el.classList.toggle('hidden', !el.classList.contains(`tpl${g}`));
    });
    $('qProdNote').textContent = `${p.template === 'A' ? 'A 處所型' : 'B 人員名冊型'}　${P().note || ''}${p.industries ? `　（限行業：${industriesFor().map((i) => i.name).join('、')}）` : ''}`;
    const keys = g === 'EM' ? ['person', 'accident', 'aggregate'] : g === 'EC' ? [] : ['person', 'accident', 'property', 'aggregate'];
    const prev = readLimits();
    $('limitBox').innerHTML = keys.map((k) => `<label>${LIMITS[k]}<input class="lim" data-k="${k}" inputmode="numeric" value="${esc(fillBasic ? P().basic[k] : (prev[k] ?? P().basic[k]))}"></label>`).join('');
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
    applyProduct(grp() !== lastGrp); lastGrp = grp();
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
    });
    tbl.addEventListener('change', (e) => { if (e.target.tagName === 'SELECT' || e.target.type === 'checkbox') e.target.dispatchEvent(new Event('input', { bubbles: true })); });
    tbl.addEventListener('click', (e) => {
      const d = e.target.dataset.del;
      if (d === undefined) return;
      arr().splice(Number(d), 1); render(); legalHint();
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
  function renderRiders() {
    $('riderBox').innerHTML = META.params.PL.riders.map((r) => {
      const on = S.riders[r.code];
      const desc = r.calc === 'pct' ? `主保費 ${r.rate * 100}%` : r.calc === 'per' ? `每${r.unit} ${num(r.rate)} 元（數量填在處所）` : r.calc === 'limit' ? `保額 × ${r.rate}` : `${num(r.rate)} 元`;
      return `<label><input type="checkbox" data-r="${r.code}" ${on ? 'checked' : ''}> ${esc(r.name)} <small>${esc(desc)}</small>
        ${r.calc === 'limit' ? `<input class="num" data-rl="${r.code}" inputmode="numeric" placeholder="保險金額" value="${esc(on && on.limit ? on.limit : '')}"> 萬元 <small class="conv" data-cv="${r.code}">${esc(wanText(on && on.limit))}</small>` : ''}</label>`;
    }).join('');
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
    if (e.target.dataset.rl && e.target.value) box.checked = true;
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

  // ── 組合輸入、試算 ──
  function collect() {
    const g = grp();
    const input = { period_from: $('pFrom').value.trim(), period_to: $('pTo').value.trim() };
    if (g !== 'EC') { input.limits = readLimits(); input.deductible = Number($('qDed').value); }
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
      ${f.limit !== null && f.limit !== undefined ? `<tr><td>保額係數</td><td class="n">× ${f.limit}<span class="mini">（每人 ${f.limit_mp} 倍、每事故 ${f.limit_ma} 倍）</span></td></tr>` : ''}
      ${f.deductible_discount ? `<tr><td>自負額減費</td><td class="n">${Math.round(f.deductible_discount * 100)}%</td></tr>` : ''}
      ${r.legal && r.legal.basis && r.legal.basis.length ? `<tr><td>法定最低</td><td class="n">${r.legal.min.person}/${r.legal.min.accident}/${r.legal.min.property}/${r.legal.min.aggregate} 萬</td></tr>` : ''}</table>` : '';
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
        <td class="mini">${esc(String(r.updated_at || '').slice(0, 16).replace('T', ' '))}</td>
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
    const lim = inp.limits ? Object.entries(inp.limits).map(([k, v]) => `${LIMITS[k] ? LIMITS[k].replace('（萬）', '') : k} ${num(v)} 萬`).join('、') : '';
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
      <details class="mt"><summary>處理紀錄</summary><table class="t">${q.logs.map((l) => `<tr><td class="mini">${esc(String(l.at).slice(0, 16).replace('T', ' '))}</td><td>${esc(l.action)}</td><td>${esc(l.user_code)}</td><td>${esc(l.note)}</td></tr>`).join('')}</table></details>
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
  const GRP_NAME = { PL: '公共意外', EL: '電梯', EM: '僱主意外', EC: '僱主補償', SHORT: '短期費率', LEGAL: '法定最低保額' };
  async function loadParams() {
    const rows = await get('params');
    $('paramBox').innerHTML = `<table class="t"><thead><tr><th>群組</th><th class="n">版本</th><th>生效日</th><th>狀態</th><th>說明</th><th>建立</th><th></th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td>${r.grp} ${GRP_NAME[r.grp] || ''}</td><td class="n">v${r.version}</td><td>${rocShow(r.eff_date)}</td><td>${tag(r.status)}${META.versions[r.grp] === r.version ? ' <span class="mini">使用中</span>' : ''}</td>
        <td>${esc(r.note)}</td><td class="mini">${esc(r.created_by)} ${esc(String(r.created_at).slice(0, 10))}</td><td><button type="button" class="small" data-p="${r.id}">${r.status === '草稿' ? '編輯' : '查看'}</button></td></tr>`).join('')}</tbody></table>`;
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
          <button type="button" data-a="del" class="danger">刪除草稿</button>` : '<button type="button" data-a="new" class="primary">另存新草稿</button>'}</div>`, true);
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
          if (a === 'save') toast('已儲存');
          closeModal(); loadParams();
        });
      });
    } catch (err) { toast(err.message, true); }
  });

  // ═════════ 列印報價單 ═════════
  async function printQuote(id) {
    const q = await get('quote', { id });
    const g = META.products.find((p) => p.code === q.product).grp;
    const r = q.result || {};
    const inp = q.input || {};
    const final = q.final_premium ?? r.premium;
    const lim = inp.limits ? `<table><tr>${Object.keys(inp.limits).map((k) => `<th>${LIMITS[k].replace('（萬）', '')}</th>`).join('')}</tr><tr>${Object.values(inp.limits).map((v) => `<td class="n">NT$ ${num(v * 10000)}</td>`).join('')}</tr></table>` : '';
    let detail = '';
    if (g === 'PL') detail = `<table><tr><th>#</th><th>處所</th><th>縣市</th><th>行業</th><th>面積㎡</th></tr>${(inp.sites || []).map((s, i) => `<tr><td>${i + 1}</td><td>${esc(s.name || '')}</td><td>${esc(s.county)}</td><td>${esc((META.params.PL.industries.find((x) => x.code === s.industry) || {}).name || s.industry)}</td><td class="n">${num(s.area)}</td></tr>`).join('')}</table>`;
    if (g === 'EL') detail = `<table><tr><th>#</th><th>電梯</th><th>用途</th><th>樓層</th><th>載客</th></tr>${(inp.elevators || []).map((e, i) => `<tr><td>${i + 1}</td><td>${esc(e.name || '')}</td><td>${esc(e.usage)}</td><td class="n">${e.floors}</td><td class="n">${e.capacity}</td></tr>`).join('')}</table>`;
    if (g === 'EM' || g === 'EC') detail = `<p>被保險員工 ${(inp.staff || []).length} 人（名冊詳附件）</p>`;
    let area = $('printArea');
    if (!area) { area = document.createElement('div'); area.id = 'printArea'; document.body.appendChild(area); }
    area.innerHTML = `<h1>藍天產物保險股份有限公司　報價單</h1>
      <p style="text-align:center">${esc(q.product_name)}　報價單號 ${esc(q.quote_no)}　報價日 ${rocShow(String(q.created_at).slice(0, 10))}</p>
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
