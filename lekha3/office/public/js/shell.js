/* App shell: navigation by role, top bar, user menu, search, licence banner */
(function () {
'use strict';
const A = window.A; const { $, $$, esc } = A;

/* [label, route, permission(s) any-of] */
const NAV = [
  ['', [['Dashboard', 'dash', ['doc.view']], ['Approvals', 'inbox', ['doc.approve']]]],
  ['Sales', [['Sales invoices', 'docs/INV', ['doc.view']], ['Sales returns', 'docs/CN', ['doc.view']], ['Receipts', 'docs/RCPT', ['doc.view']], ['Customers', 'parties/customer', ['masters.parties', 'reports.parties']]]],
  ['Purchases', [['Purchase bills', 'docs/BILL', ['doc.view']], ['Purchase returns', 'docs/DN', ['doc.view']], ['Payments', 'docs/PAY', ['doc.view']], ['Suppliers', 'parties/supplier', ['masters.parties', 'reports.parties']]]],
  ['Bank & cash', [['Money in', 'docs/MIN', ['doc.view']], ['Money out', 'docs/MOUT', ['doc.view']], ['Transfers', 'docs/TRF', ['doc.view']], ['Bank & cash accounts', 'banks', ['reports.financial']]]],
  ['Inventory', [['Items', 'items', ['masters.items', 'reports.stock']], ['Stock journal', 'docs/ADJ', ['doc.view']], ['Stock transfers', 'docs/STR', ['doc.view']], ['NRV write-down', 'docs/NRV', ['doc.view']], ['Warehouses', 'warehouses', ['masters.items']], ['Stock summary', 'r/stock', ['reports.stock']]]],
  ['Fixed assets', [['Asset register', 'assets', ['masters.assets', 'reports.financial']], ['Depreciation runs', 'docs/DEP', ['doc.view']], ['Disposals', 'docs/DISP', ['doc.view']]]],
  ['Accounting', [['Journals', 'docs/JNL', ['doc.view']], ['Opening balances', 'docs/OPEN', ['doc.view']], ['VAT settlement', 'docs/VATPAY', ['doc.view']], ['Chart of accounts', 'accounts', ['masters.accounts', 'reports.financial']], ['Tax & TDS rates', 'rates', ['masters.accounts']], ['Periods & year end', 'periods', ['periods.manage', 'audit.view']]]],
  ['Reports', [['Financial statements', 'r/fs', ['reports.financial']], ['Trial balance', 'r/tb', ['reports.financial']], ['Profit or loss', 'r/pl', ['reports.financial']], ['Financial position', 'r/bs', ['reports.financial']], ['Cash flows', 'r/cf', ['reports.financial']], ['Account ledger', 'r/ledger', ['reports.financial']], ['Day book', 'r/daybook', ['reports.financial']], ['Journal register', 'r/journal', ['reports.financial']], ['Receivables ageing', 'r/aged', ['reports.parties']], ['Payables ageing', 'r/aged?ctrl=AP', ['reports.parties']], ['Party statement', 'r/statement', ['reports.parties']], ['VAT register', 'r/vat', ['reports.tax']], ['TDS register', 'r/tds', ['reports.tax']], ['Stock ledger', 'r/stockledger', ['reports.stock']], ['PPE schedule', 'r/ppe', ['reports.financial']]]],
  ['Control', [['Integrity checks', 'integrity', ['audit.view']], ['Audit trail', 'audit', ['audit.view']], ['Users & roles', 'users', ['users.manage']], ['Sign-ins & sessions', 'sessions', ['doc.view']], ['Company settings', 'settings', ['company.settings']], ['Backup & restore', 'backup', ['backup']], ['Licence', 'licence', ['company.settings']]]]
];
const allowed = ps => ps.some(p => A.can(p));

A.openCompany = async function (cid) {
  A.cid = cid; try { A.boot = await A.get(A.c('/boot')); } catch (e) { A.cid = null; A.fail(e); return A.home(); }
  sessionStorage.setItem('lekha.cid', cid); $('#screen').hidden = true; $('#app').hidden = false;
  document.body.classList.toggle('ro', A.ro());
  drawShell(); if (!location.hash || location.hash === '#') location.hash = '/dash'; else A.route();
};
A.reboot = async () => { A.boot = await A.get(A.c('/boot')); A.me.licence = A.boot.licence; document.body.classList.toggle('ro', A.ro()); drawShell(); };

function drawShell() {
  const B = A.boot, s = B.settings;
  $('#coName').textContent = s.name;
  $('#coMeta').textContent = (s.pan ? 'PAN ' + s.pan + ' · ' : '') + (s.vatReg ? 'VAT registered' : 'Not VAT registered') + ' · ' + (A.bsMode() ? 'BS ' + BS.fmtBs(A.today()) : A.fdAD(A.today()));
  $('#umName').textContent = A.me.user.name;
  $('#nav').innerHTML = NAV.map(([g, items]) => { const ok = items.filter(i => allowed(i[2])); if (!ok.length) return ''; return (g ? '<div class="grp">' + esc(g) + '</div>' : '') + ok.map(([l, r]) => '<a href="#/' + r + '" data-r="' + esc(r) + '">' + esc(l) + (r === 'inbox' && B.inbox ? '<span class="n">' + B.inbox + '</span>' : '') + '</a>').join(''); }).join('') +
    '<div class="grp"></div><a href="#" id="navHelp">Help centre</a><a href="#" id="navExit">Change company</a>';
  const L = B.licence; const lb = $('#lic');
  if (L.mode !== 'ok') { lb.hidden = false; lb.className = 'licbar bad'; lb.innerHTML = '<b>Read-only.</b> ' + esc(L.msg) + (A.can('company.settings') ? ' <a href="#/licence">Licence details</a>' : ''); }
  else if (L.msg || (L.graceLeft != null && L.graceLeft <= 5)) { lb.hidden = false; lb.className = 'licbar warn'; lb.innerHTML = esc(L.msg || ('Lekha could not reach the licence server recently. ' + L.graceLeft + ' day(s) left before it becomes read-only.')) + (A.can('company.settings') ? ' <a href="#/licence">Details</a>' : ''); }
  else lb.hidden = true;
  $('#umMenu').innerHTML = '<div class="uh"><b>' + esc(A.me.user.name) + '</b><span>' + esc(A.me.user.roleName) + ' · ' + esc(A.me.user.username) + '</span></div>' +
    '<button data-um="pw">Change my password</button><button data-um="2fa">' + (A.me.user.totp_on ? 'Two-step verification: on' : 'Turn on two-step verification') + '</button><button data-um="sess">My sign-ins & sessions</button>' +
    '<button data-um="theme">Light / dark appearance</button><button data-um="exit">Change company</button><button data-um="out">Sign out</button>';
}
A.navMark = (name, arg) => { const key = name + (arg ? '/' + arg : ''); const full = key + (location.hash.includes('?') ? '?' + location.hash.split('?')[1] : ''); let hit = null; $$('#nav a[data-r]').forEach(a => { a.classList.remove('on'); if (a.dataset.r === full) hit = a; }); if (!hit) $$('#nav a[data-r]').forEach(a => { if (!hit && a.dataset.r.split('?')[0] === key) hit = a; }); if (!hit && name === 'doc') { const t = (A.curDocType || ''); hit = $('#nav a[data-r="docs/' + t + '"]'); } if (hit) hit.classList.add('on'); };

/* ---------- global events ---------- */
document.addEventListener('click', e => {
  const t = e.target;
  if (t.closest('[data-back]')) { history.back(); return; }
  if (t.closest('#burger')) { $('#side').classList.toggle('open'); return; }
  if (t.closest('#navExit') || t.closest('#coSwitch')) { e.preventDefault(); A.cid = null; A.boot = null; location.hash = ''; A.home(); return; }
  if (t.closest('#navHelp') || t.closest('#helpBtn')) { e.preventDefault(); A.help(A.helpFor && A.helpFor()); return; }
  if (t.closest('#umBtn')) { $('#umMenu').hidden = !$('#umMenu').hidden; return; }
  if (!t.closest('#umMenu')) $('#umMenu').hidden = true;
  const um = t.closest('[data-um]'); if (um) { $('#umMenu').hidden = true; ({ pw: myPassword, '2fa': my2fa, sess: () => A.go('/sessions'), theme: theme, exit: () => { A.cid = null; A.boot = null; location.hash = ''; A.home(); }, out: A.logout })[um.dataset.um](); }
  if (!t.closest('.search')) $('#sres').hidden = true;
  if (window.innerWidth < 900 && $('#side').classList.contains('open') && !t.closest('#side')) $('#side').classList.remove('open');
});
document.addEventListener('keydown', e => { if (e.key === 'F1') { e.preventDefault(); A.help(A.helpFor && A.helpFor()); } if (e.altKey && e.key.toLowerCase() === 'n' && A.cur && A.cur.name === 'docs') { const b = $('#newBtn'); b && b.click(); } });
function theme() { const r = document.documentElement; const cur = r.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'); r.dataset.theme = cur === 'dark' ? 'light' : 'dark'; localStorage.setItem('lekha.theme', r.dataset.theme); }
(() => { const t = localStorage.getItem('lekha.theme'); if (t) document.documentElement.dataset.theme = t; })();

/* ---------- search ---------- */
let sq;
$('#gsearch').addEventListener('input', e => { clearTimeout(sq); const q = e.target.value.trim(); if (q.length < 2) { $('#sres').hidden = true; return; } sq = setTimeout(async () => {
  const ql = q.toLowerCase(); const out = [];
  A.boot.parties.filter(p => p.name.toLowerCase().includes(ql) || (p.pan || '').includes(q)).slice(0, 5).forEach(p => out.push(['#/party/' + p.id, p.name, p.kind]));
  A.boot.items.filter(i => i.name.toLowerCase().includes(ql) || (i.code || '').toLowerCase().includes(ql)).slice(0, 5).forEach(i => out.push(['#/item/' + i.id, i.name, 'item']));
  if (A.can('doc.view')) { try { const r = await A.get(A.c('/docs?limit=8&q=' + encodeURIComponent(q))); r.rows.forEach(d => out.push(['#/doc/' + d.id, (d.number || 'Draft') + ' · ' + (d.party || d.narration || ''), A.boot.docTypes[d.type].name])); } catch (x) { } }
  $('#sres').innerHTML = out.length ? out.map(o => '<button data-h="' + esc(o[0]) + '"><span>' + esc(o[1]) + '</span><span class="mute small">' + esc(o[2]) + '</span></button>').join('') : '<div class="pad2 mute">Nothing found.</div>'; $('#sres').hidden = false;
}, 250); });
$('#sres').addEventListener('click', e => { const b = e.target.closest('[data-h]'); if (b) { location.hash = b.dataset.h.slice(1); $('#sres').hidden = true; $('#gsearch').value = ''; } });

/* ---------- my account ---------- */
function myPassword() {
  const m = A.modal('Change my password', '<label class="f">Current password<input type="password" id="cu" autocomplete="current-password"></label><label class="f">New password<input type="password" id="pw" autocomplete="new-password"><small class="hint">At least 10 characters with upper and lower case, a number and a symbol. Your other sessions will be signed out.</small></label><label class="f">Repeat<input type="password" id="pw2" autocomplete="new-password"></label><div class="errs"></div>',
    { size: 'small', foot: '<button class="btn" data-close>Cancel</button><button class="btn pri" id="ok">Change password</button>' });
  m.querySelector('#ok').onclick = e => A.busy(e.target, async () => { const v = i => m.querySelector(i).value; if (v('#pw') !== v('#pw2')) { m.querySelector('.errs').textContent = 'Passwords do not match.'; return; } try { await A.post('/api/me/password', { current: v('#cu'), password: v('#pw') }); m.close(); A.toast('Password changed.'); } catch (x) { m.querySelector('.errs').textContent = x.message; } });
}
async function my2fa() {
  if (A.me.user.totp_on) {
    const m = A.modal('Two-step verification', '<p>Two-step verification is <b>on</b>. To turn it off, enter your password and a current code.</p><label class="f">Password<input type="password" id="pw"></label><label class="f">Code from your app<input id="cd" class="otp" inputmode="numeric" maxlength="6"></label><div class="errs"></div>', { size: 'small', foot: '<button class="btn" data-close>Keep it on</button><button class="btn danger" id="ok">Turn off</button>' });
    m.querySelector('#ok').onclick = e => A.busy(e.target, async () => { try { await A.post('/api/me/2fa/disable', { password: m.querySelector('#pw').value, code: m.querySelector('#cd').value }); A.me = await A.get('/api/me'); m.close(); drawShell(); A.toast('Two-step verification turned off.'); } catch (x) { m.querySelector('.errs').textContent = x.message; } });
    return;
  }
  let r; try { r = await A.post('/api/me/2fa/setup'); } catch (x) { return A.fail(x); }
  const m = A.modal('Turn on two-step verification', '<ol class="steps"><li>Install an authenticator app on your phone (Google Authenticator, Microsoft Authenticator or similar). It works without internet.</li><li>Scan this code, or type the key.</li></ol><div class="qr">' + r.qr + '</div><p class="center"><code>' + esc(r.secret) + '</code></p><ol start="3" class="steps"><li>Enter the 6-digit code the app shows.</li></ol><input id="cd" class="otp" inputmode="numeric" maxlength="6"><div class="errs"></div>',
    { size: 'small', foot: '<button class="btn" data-close>Cancel</button><button class="btn pri" id="ok">Turn on</button>' });
  m.querySelector('#ok').onclick = e => A.busy(e.target, async () => { try { await A.post('/api/me/2fa/enable', { code: m.querySelector('#cd').value }); A.me = await A.get('/api/me'); m.close(); drawShell(); A.toast('Two-step verification is on.'); } catch (x) { m.querySelector('.errs').textContent = x.message; } });
}

/* ---------- approvals inbox ---------- */
A.routes.inbox = async v => {
  const r = await A.get(A.c('/docs?status=submitted&limit=500'));
  v.innerHTML = A.head('Approvals', 'Documents waiting for a checker. You cannot approve a document you created or submitted' + (A.me.user.approval_limit != null ? ', or one above your approval limit of Rs ' + A.m(A.me.user.approval_limit) : '') + '.') +
    (r.rows.length ? '<div class="card scroll"><table class="stack"><thead><tr><th>Document</th><th>Date</th><th>Party / narration</th><th class="r">Amount</th><th>Entered by</th><th>Submitted by</th></tr></thead><tbody>' +
      r.rows.map(d => '<tr class="click" data-h="/doc/' + d.id + '"><td data-l="Document">' + esc(A.boot.docTypes[d.type].name) + '</td><td data-l="Date">' + A.fd(d.date) + '</td><td data-l="Party">' + esc(d.party || d.narration || '') + '</td><td class="r" data-l="Amount">' + A.m(d.total) + '</td><td data-l="Entered by">' + esc(d.created_by) + '</td><td data-l="Submitted by">' + esc(d.submitted_by || '') + '</td></tr>').join('') + '</tbody></table></div>'
      : '<div class="card">' + A.empty('Nothing to approve', 'When someone submits a document that needs approval it appears here.') + '</div>');
};
document.addEventListener('click', e => { const tr = e.target.closest('tr[data-h]'); if (tr && !e.target.closest('a,button,input,select')) A.go(tr.dataset.h); });
})();
