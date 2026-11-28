/* Lekha core: API client, formatting, dates, dialogs, router */
(function () {
'use strict';
const A = window.A = { routes: {}, me: null, cid: null, boot: null };
const $ = A.$ = (s, r) => (r || document).querySelector(s);
const $$ = A.$$ = (s, r) => [...(r || document).querySelectorAll(s)];
const esc = A.esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- API ---------- */
A.api = async function (method, url, body, opt) {
  const h = { 'X-Lekha': '1' }; let b; const seq = A.seq;
  if (body instanceof Blob || body instanceof ArrayBuffer) { h['Content-Type'] = 'application/octet-stream'; b = body; }
  else if (body !== undefined) { h['Content-Type'] = 'application/json'; b = JSON.stringify(body); }
  let r; try { r = await fetch(url, { method, headers: h, body: b, credentials: 'same-origin' }); }
  catch (e) { throw Object.assign(new Error('Cannot reach the Lekha server. Check that the office computer running Lekha is on and connected.'), { status: 0 }); }
  const j = await r.json().catch(() => ({}));
  if (method === 'GET' && A.cid && seq !== A.seq && !(opt && opt.keep)) throw Object.assign(new Error('Page changed'), { stale: true }); // the user has moved to another page: drop late results
  if (!r.ok) {
    const e = Object.assign(new Error(j.error || ('Error ' + r.status)), { status: r.status, data: j });
    if (r.status === 401 && !(opt && opt.quiet)) { A.me = null; A.start(); }
    if (r.status === 403 && j.mustChange) { A.forcePassword(); }
    throw e;
  }
  return j;
};
A.get = (u, o) => A.api('GET', u, undefined, o);
A.post = (u, b) => A.api('POST', u, b || {});
A.put = (u, b) => A.api('PUT', u, b || {});
A.del = u => A.api('DELETE', u);
A.c = p => '/api/c/' + A.cid + p;
A.can = p => !!(A.me && A.me.user.perms.includes(p));
A.ro = () => !A.me || !A.me.licence || A.me.licence.mode !== 'ok';

/* ---------- numbers ---------- */
const grp = s => { const [i, d] = s.split('.'); const neg = i[0] === '-'; let x = neg ? i.slice(1) : i; let out = x.length > 3 ? x.slice(-3) : x; x = x.length > 3 ? x.slice(0, -3) : ''; while (x.length > 2) { out = x.slice(-2) + ',' + out; x = x.slice(0, -2); } if (x) out = x + ',' + out; return (neg ? '-' : '') + out + (d ? '.' + d : ''); };
A.m = p => grp((Math.round(+p || 0) / 100).toFixed(2));                       // paisa → 1,23,456.00
A.mz = p => +p ? A.m(p) : '';                                                  // blank for zero
A.mb = p => { p = Math.round(+p || 0); return p < 0 ? '(' + A.m(-p) + ')' : p ? A.m(p) : '–'; }; // statements: brackets, dash for nil
A.r = p => (Math.round(+p || 0) / 100);                                        // paisa → rupees number
A.q = n => { n = +n || 0; return Math.abs(n - Math.round(n)) < 1e-9 ? grp(String(Math.round(n))) : grp(n.toFixed(Math.min(4, (String(n).split('.')[1] || '').length))); };
A.num = v => { const n = parseFloat(String(v == null ? '' : v).replace(/,/g, '')); return isNaN(n) ? 0 : n; };
A.words = function (paisa) {
  const a = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const two = x => x < 20 ? a[x] : b[Math.floor(x / 10)] + (x % 10 ? ' ' + a[x % 10] : '');
  const three = x => (x >= 100 ? a[Math.floor(x / 100)] + ' Hundred' + (x % 100 ? ' ' : '') : '') + (x % 100 ? two(x % 100) : '');
  const w = x => { if (x === 0) return 'Zero'; let s = ''; for (const [v, nm] of [[1e9, 'Arab'], [1e7, 'Crore'], [1e5, 'Lakh'], [1e3, 'Thousand']]) { if (x >= v) { s += w(Math.floor(x / v)) + ' ' + nm + ' '; x %= v; } } if (x) s += three(x); return s.trim(); };
  paisa = Math.abs(Math.round(paisa)); const rs = Math.floor(paisa / 100), ps = paisa % 100;
  return 'Rupees ' + w(rs) + (ps ? ' and ' + two(ps) + ' Paisa' : '') + ' Only';
};

/* ---------- dates (stored AD, shown BS or AD by company setting) ---------- */
A.bsMode = () => !A.boot || A.boot.settings.dateMode !== 'AD';
A.today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
A.addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
A.fdAD = ad => ad ? (+ad.slice(8, 10)) + ' ' + MON[+ad.slice(5, 7) - 1] + ' ' + ad.slice(0, 4) : '';
A.fd = ad => !ad ? '' : A.bsMode() ? BS.fmtBs(ad, 'iso') : A.fdAD(ad);
A.fdl = ad => !ad ? '' : A.bsMode() ? BS.fmtBs(ad) + ' (' + A.fdAD(ad) + ')' : A.fdAD(ad);
A.fdt = iso => iso ? A.fd(iso.slice(0, 10)) + ' ' + new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
/* date input: BS text box (YYYY-MM-DD) with AD hint, or native date picker in AD mode */
A.di = (attrs, ad) => A.bsMode()
  ? '<span class="dwrap"><input class="bsd" type="text" inputmode="numeric" autocomplete="off" placeholder="YYYY-MM-DD (BS)" ' + attrs + ' value="' + esc(ad ? BS.fmtBs(ad, 'iso') : '') + '"><small class="hint">' + esc(ad ? A.fdAD(ad) : 'Bikram Sambat') + '</small></span>'
  : '<input type="date" ' + attrs + ' value="' + esc(ad || '') + '">';
A.dv = el => { if (!el) return ''; if (el.classList.contains('bsd')) { const v = BS.parseBs(el.value); const h = el.nextElementSibling; if (h) h.textContent = v ? A.fdAD(v) : (el.value ? 'Not a valid BS date' : 'Bikram Sambat'); return v || ''; } return el.value; };
document.addEventListener('input', e => { if (e.target.classList && e.target.classList.contains('bsd')) A.dv(e.target); });

/* ---------- small builders ---------- */
A.opt = (v, label, sel) => '<option value="' + esc(v) + '"' + (String(v) === String(sel == null ? '' : sel) ? ' selected' : '') + '>' + esc(label) + '</option>';
A.opts = (list, sel, blank) => (blank !== undefined ? A.opt('', blank, sel) : '') + list.map(x => Array.isArray(x) ? A.opt(x[0], x[1], sel) : A.opt(x, x, sel)).join('');
A.pill = s => '<span class="pill st-' + esc(s) + '">' + esc({ draft: 'Draft', submitted: 'Awaiting approval', posted: 'Posted', reversed: 'Reversed', voided: 'Void', rejected: 'Returned' }[s] || s) + '</span>';
A.field = (label, inner, hint) => '<label class="f">' + esc(label) + inner + (hint ? '<small class="hint">' + esc(hint) + '</small>' : '') + '</label>';
A.inp = (k, v, extra) => '<input data-k="' + k + '" value="' + esc(v == null ? '' : v) + '"' + (extra || '') + '>';
A.vals = root => { const o = {}; $$('[data-k]', root).forEach(el => { const k = el.dataset.k; o[k] = el.type === 'checkbox' ? el.checked : (el.classList.contains('bsd') || el.type === 'date') ? A.dv(el) : el.value; }); return o; };
A.head = (title, sub, acts) => '<div class="head"><div><h1>' + esc(title) + '</h1>' + (sub ? '<p>' + sub + '</p>' : '') + '</div><div class="acts noprint">' + (acts || '') + '</div></div>';
A.empty = (t, s) => '<div class="empty"><h3>' + esc(t) + '</h3><p>' + (s || '') + '</p></div>';
A.accName = id => { const a = A.boot && A.boot.accounts.find(x => x.id === +id); return a ? a.code + ' · ' + a.name : ''; };
A.accOpts = (sel, filter, blank) => A.opts(A.boot.accounts.filter(a => a.active && (!filter || filter(a))).map(a => [a.id, a.code + ' · ' + a.name]), sel, blank === undefined ? 'Choose account' : blank);
A.bankOpts = sel => A.accOpts(sel, a => a.bank, 'Choose bank or cash');
A.partyOpts = (kind, sel) => A.opts(A.boot.parties.filter(p => p.active && (!kind || p.kind === kind || p.kind === 'both')).map(p => [p.id, p.name]), sel, 'Choose ' + (kind || 'party'));
A.itemOpts = (sel, f) => A.opts(A.boot.items.filter(i => i.active && (!f || f(i))).map(i => [i.id, i.name + (i.code ? ' (' + i.code + ')' : '')]), sel, 'Choose item');
A.whOpts = sel => A.opts(A.boot.warehouses.filter(w => w.active).map(w => [w.id, w.name]), sel);

/* ---------- dialogs ---------- */
A.modal = function (title, body, o) {
  o = o || {}; const el = document.createElement('div'); el.className = 'modal';
  el.innerHTML = '<div class="dlg ' + (o.size || '') + '" role="dialog" aria-modal="true" aria-label="' + esc(title) + '"><header><h2>' + esc(title) + '</h2><button class="x" data-close aria-label="Close">×</button></header><div class="body">' + body + '</div>' + (o.foot ? '<footer>' + o.foot + '</footer>' : '') + '</div>';
  $('#modals').appendChild(el); const prev = document.activeElement;
  const close = () => { el.remove(); document.removeEventListener('keydown', key); if (prev && prev.focus) prev.focus(); o.onClose && o.onClose(); };
  const key = e => { if (e.key === 'Escape' && $('#modals').lastElementChild === el) close(); };
  document.addEventListener('keydown', key);
  el.addEventListener('click', e => { if (e.target.closest('[data-close]')) close(); });
  setTimeout(() => { if (el.contains(document.activeElement)) return; const f = el.querySelector('input:not([type=hidden]):not([readonly]),select,textarea,.btn.pri'); f && f.focus(); }, 30);
  el.close = close; return el;
};
A.ask = function (title, msg, o) { // returns Promise<string|null>; o: {reason, ok, danger, input, value}
  o = o || {};
  return new Promise(res => {
    let done = false;
    const m = A.modal(title, '<p>' + msg + '</p>' + (o.reason || o.input ? '<label class="f">' + esc(o.input || 'Reason (kept in the audit trail)') + '<textarea id="askr" rows="2">' + esc(o.value || '') + '</textarea></label>' : '') + '<div class="errs" id="aske"></div>',
      { size: 'small', foot: '<button class="btn" data-close>Cancel</button><button class="btn ' + (o.danger ? 'danger' : 'pri') + '" id="asko">' + esc(o.ok || 'OK') + '</button>', onClose: () => { if (!done) res(null); } });
    m.querySelector('#asko').onclick = () => { const r = m.querySelector('#askr'); const v = r ? r.value.trim() : 'ok'; if (o.reason && !v) { m.querySelector('#aske').textContent = 'Please give a reason.'; return; } done = true; m.close(); res(v || 'ok'); };
  });
};
let tt; A.toast = (msg, bad) => { const t = $('#toast'); t.textContent = msg; t.className = 'toast' + (bad ? ' bad' : ''); t.hidden = false; clearTimeout(tt); tt = setTimeout(() => t.hidden = true, bad ? 6000 : 3200); };
A.fail = e => { if (e && e.stale) return; A.toast(e.message || String(e), true); if (e && e.status !== 0 && !e.status) console.error(e); };
A.busy = async (btn, fn) => { if (btn) { if (btn.disabled) return; btn.disabled = true; } try { return await fn(); } catch (e) { A.fail(e); } finally { if (btn) btn.disabled = false; } };

/* ---------- export / print ---------- */
A.csv = (name, tableEl) => {
  const rows = $$('tr', tableEl).map(tr => $$('th,td', tr).map(c => '"' + c.innerText.replace(/"/g, '""').replace(/\n/g, ' ').trim() + '"').join(','));
  const blob = new Blob(['﻿' + rows.join('\r\n')], { type: 'text/csv' }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name + '.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};

/* ---------- router (#/route/arg?k=v) ---------- */
A.go = h => { if (location.hash === '#' + h) A.route(); else location.hash = h; };
A.parse = () => { const h = location.hash.slice(1) || '/dash'; const [p, qs] = h.split('?'); const parts = p.split('/').filter(Boolean); return { name: parts[0] || 'dash', arg: parts.slice(1).join('/'), q: Object.fromEntries(new URLSearchParams(qs || '')) }; };
A.qs = q => { const s = new URLSearchParams(Object.entries(q).filter(([, v]) => v !== '' && v != null)).toString(); return s ? '?' + s : ''; };
A.route = async function () {
  if (!A.cid || !A.boot) return; const r = A.parse(); const fn = A.routes[r.name] || A.routes.dash; const v = $('#view');
  A.cur = r; A.navMark && A.navMark(r.name, r.arg); const seq = A.seq = (A.seq || 0) + 1;
  v.innerHTML = '<div class="loading">Loading…</div>';
  try { await fn(v, r.arg, r.q); } catch (e) { if (seq !== A.seq) return; v.innerHTML = A.head('Something went wrong') + '<div class="card pad"><p class="neg">' + esc(e.message) + '</p><button class="btn" data-back>Go back</button></div>'; if (e.status !== 403) console.error(e); }
  if (window.innerWidth < 900) $('#side').classList.remove('open');
  window.scrollTo(0, 0);
};
window.addEventListener('hashchange', () => A.route());
window.addEventListener('unhandledrejection', e => { if (e.reason && e.reason.stale) e.preventDefault(); });
})();
