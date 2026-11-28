/* First-run setup, sign in, two-factor, password change, company home */
(function () {
'use strict';
const A = window.A; const { $, esc } = A;
const LOGO = '<div class="logo-row"><svg width="38" height="38" viewBox="0 0 34 34" aria-hidden="true"><rect x="3" y="4" width="26" height="27" rx="3" fill="#fff"/><rect x="3" y="4" width="6" height="27" rx="2" fill="#e0559a"/><path d="M13 12h12M13 17h12M13 22h8" stroke="#2a0f35" stroke-width="2" stroke-linecap="round"/></svg><b>Lekha</b></div>';
const SIDE = '<div class="authside">' + LOGO + '<h1>Accounts you can stand behind.</h1><p>Double-entry books under IFRS, with Nepal VAT, TDS and Bikram Sambat dates. Your data stays on your office computer.</p><ul><li>Every posted entry is locked and traceable</li><li>Built-in checks prove the books balance</li><li>Approvals, roles and a tamper-evident audit trail</li></ul></div>';
function screen(inner) { $('#app').hidden = true; const s = $('#screen'); s.hidden = false; s.innerHTML = '<div class="auth">' + SIDE + '<div class="authmain"><div class="authbox">' + inner + '</div></div></div>'; return s; }
const err = (s, m) => { const e = s.querySelector('.errs'); if (e) e.textContent = m || ''; };

A.start = async function () {
  let st; try { st = await A.get('/api/setup'); } catch (e) { screen('<h2>Cannot connect</h2><p>' + esc(e.message) + '</p><button class="btn pri" id="rt">Try again</button>').querySelector('#rt').onclick = A.start; return; }
  A.setup = st;
  if (!st.users) return st.licence.mode === 'none' ? activation(st, true) : ownerForm();
  try { A.me = await A.get('/api/me', { quiet: true }); }
  catch (e) { if (e.data && e.data.need2fa) return twoFactor(); return login(); }
  if (A.me.user.must_change) return A.forcePassword();
  const last = sessionStorage.getItem('lekha.cid');
  if (last && A.me.companies.some(c => c.id === last)) return A.openCompany(last);
  if (A.me.companies.length === 1 && !A.cid) return A.openCompany(A.me.companies[0].id);
  home();
};

/* ---------- licence activation (also reachable later from Control › Licence) ---------- */
function activation(st, first) {
  const s = screen('<h2>' + (first ? 'Welcome — activate Lekha' : 'Activate licence') + '</h2><p class="mute">Enter the email address your licence is registered to. We will email you a 6-digit code. Only your name and email go to the licence server; your accounts never leave this computer.</p>' +
    '<form id="f1"><label class="f">Business or your name<input id="nm" required autocomplete="organization"></label><label class="f">Email<input id="em" type="email" required autocomplete="email"></label>' +
    '<details><summary>Licence server (change only if your provider asks)</summary><label class="f">Server address<input id="sv" value="' + esc(st.defaultServer || '') + '"></label></details>' +
    '<div class="errs"></div><button class="btn pri">Send code</button></form>' +
    '<form id="f2" hidden><p>We sent a code to <b id="emv"></b>.</p><label class="f">6-digit code<input id="cd" class="otp" inputmode="numeric" maxlength="6" autocomplete="one-time-code" required></label><div class="errs"></div><button class="btn pri">Activate</button><button type="button" class="btn" id="bk">Use a different email</button></form>' +
    '<p class="links small mute">Installation ID: ' + esc(st.iid) + '</p>');
  s.querySelector('#f1').onsubmit = e => { e.preventDefault(); A.busy(e.submitter, async () => {
    try { const r = await A.post('/api/setup/activate', { email: s.querySelector('#em').value, name: s.querySelector('#nm').value, server: s.querySelector('#sv').value.trim() || undefined }); s.querySelector('#f1').hidden = true; s.querySelector('#f2').hidden = false; s.querySelector('#emv').textContent = s.querySelector('#em').value; if (r.devCode) s.querySelector('#cd').value = r.devCode; s.querySelector('#cd').focus(); }
    catch (x) { err(s.querySelector('#f1'), x.message); } }); };
  s.querySelector('#bk').onclick = () => { s.querySelector('#f1').hidden = false; s.querySelector('#f2').hidden = true; };
  s.querySelector('#f2').onsubmit = e => { e.preventDefault(); A.busy(e.submitter, async () => {
    try { const L = await A.post('/api/setup/verify', { code: s.querySelector('#cd').value }); if (L.mode === 'readonly' && L.reason === 'pending') { screen('<h2>Waiting for approval</h2><p>Your licence request has been received. Your provider will approve it shortly; you will get an email. Then press the button below.</p><button class="btn pri" id="ag">Check again</button>').querySelector('#ag').onclick = async () => { try { await A.post('/api/licence/refresh'); } catch (x) { } A.start(); }; return; } A.start(); }
    catch (x) { err(s.querySelector('#f2'), x.message); } }); };
}
A.activation = activation;

function ownerForm() {
  const s = screen('<h2>Create the owner account</h2><p class="mute">The owner has full control, including users and backups. Choose a strong password and keep it safe — it cannot be recovered by email.</p><form>' +
    '<label class="f">Your name<input id="nm" required autocomplete="name"></label><label class="f">Username<input id="un" required autocomplete="username" pattern="[A-Za-z0-9._\\-]{3,30}" title="3–30 letters, numbers, dot, dash or underscore"></label>' +
    '<label class="f">Email<input id="em" type="email" autocomplete="email"></label><label class="f">Password<input id="pw" type="password" required autocomplete="new-password"><small class="hint">At least 10 characters with upper and lower case letters, a number and a symbol.</small></label>' +
    '<label class="f">Repeat password<input id="pw2" type="password" required autocomplete="new-password"></label><div class="errs"></div><button class="btn pri">Create owner</button></form>');
  s.querySelector('form').onsubmit = e => { e.preventDefault(); const v = id => s.querySelector(id).value; if (v('#pw') !== v('#pw2')) return err(s, 'The two passwords do not match.');
    A.busy(e.submitter, async () => { try { await A.post('/api/setup/owner', { name: v('#nm'), username: v('#un'), email: v('#em'), password: v('#pw') }); A.start(); } catch (x) { err(s, x.message); } }); };
}

function login() {
  const s = screen('<h2>Sign in</h2><form><label class="f">Username<input id="un" required autocomplete="username" autocapitalize="off"></label><label class="f">Password<input id="pw" type="password" required autocomplete="current-password"></label><div class="errs"></div><button class="btn pri">Sign in</button></form><p class="links small mute">Forgot your password? Ask your Lekha owner or administrator to reset it.</p>');
  s.querySelector('form').onsubmit = e => { e.preventDefault(); A.busy(e.submitter, async () => {
    try { const r = await A.post('/api/login', { username: s.querySelector('#un').value.trim(), password: s.querySelector('#pw').value }); if (r.need2fa) return twoFactor(); A.start(); }
    catch (x) { err(s, x.message); s.querySelector('#pw').select(); } }); };
}
function twoFactor() {
  const s = screen('<h2>Two-step verification</h2><p class="mute">Open your authenticator app and enter the 6-digit code for Lekha.</p><form><label class="f">Code<input id="cd" class="otp" inputmode="numeric" maxlength="6" autocomplete="one-time-code" required></label><div class="errs"></div><button class="btn pri">Verify</button><button type="button" class="btn" id="cn">Cancel</button></form>');
  s.querySelector('form').onsubmit = e => { e.preventDefault(); A.busy(e.submitter, async () => { try { await A.post('/api/login/2fa', { code: s.querySelector('#cd').value }); A.start(); } catch (x) { err(s, x.message); } }); };
  s.querySelector('#cn').onclick = async () => { await A.post('/api/logout').catch(() => { }); login(); };
}
A.forcePassword = function () {
  const s = screen('<h2>Set your own password</h2><p class="mute">Your administrator gave you a temporary password. Choose a new one that only you know.</p><form><label class="f">Temporary password<input id="cu" type="password" required autocomplete="current-password"></label><label class="f">New password<input id="pw" type="password" required autocomplete="new-password"><small class="hint">At least 10 characters with upper and lower case, a number and a symbol.</small></label><label class="f">Repeat new password<input id="pw2" type="password" required autocomplete="new-password"></label><div class="errs"></div><button class="btn pri">Save password</button><button type="button" class="btn" id="lo">Sign out</button></form>');
  s.querySelector('form').onsubmit = e => { e.preventDefault(); const v = id => s.querySelector(id).value; if (v('#pw') !== v('#pw2')) return err(s, 'The two passwords do not match.');
    A.busy(e.submitter, async () => { try { await A.post('/api/me/password', { current: v('#cu'), password: v('#pw') }); A.toast('Password changed.'); A.start(); } catch (x) { err(s, x.message); } }); };
  s.querySelector('#lo').onclick = A.logout;
};
A.logout = async () => { await A.post('/api/logout').catch(() => { }); A.me = null; A.cid = null; A.boot = null; sessionStorage.removeItem('lekha.cid'); location.hash = ''; A.start(); };

/* ---------- company home ---------- */
function home() {
  A.cid = null; A.boot = null; sessionStorage.removeItem('lekha.cid'); $('#app').hidden = true;
  const L = A.me.licence; const s = $('#screen'); s.hidden = false;
  const canNew = A.can('company.settings') && !A.ro(); const canRestore = A.can('backup') && !A.ro();
  s.innerHTML = '<div class="cohome"><div class="cotop">' + LOGO.replace('logo-row', 'logo-row dark').replace('fill="#fff"', 'fill="#2a0f35"').replace('stroke="#2a0f35"', 'stroke="#fff"') + '<div class="acts"><span class="mute small">' + esc(A.me.user.name) + ' · ' + esc(A.me.user.roleName) + '</span><button class="btn" id="hp">Help</button><button class="btn" id="lo">Sign out</button></div></div>' +
    '<div class="cobody">' + (L.mode !== 'ok' ? '<div class="banner bad">' + esc(L.msg) + (A.can('company.settings') ? ' <button class="btn sm" id="lchk">Check licence now</button>' : '') + '</div>' : L.msg ? '<div class="banner warn">' + esc(L.msg) + '</div>' : '') +
    '<h1>Choose a company</h1><p class="mute">Each company keeps its own books in its own file on this computer.' + (L.maxCompanies ? ' Your licence allows ' + L.maxCompanies + ' compan' + (L.maxCompanies === 1 ? 'y' : 'ies') + '.' : '') + '</p>' +
    '<div class="cogrid">' + A.me.companies.map(c => '<button class="card cocard" data-co="' + esc(c.id) + '"><b>' + esc(c.name) + '</b><span>Created ' + esc(A.fdAD(c.created_at.slice(0, 10))) + '</span></button>').join('') +
    (canNew ? '<button class="card cocard new" id="nc"><b>+ Create a company</b><span>Set up a new set of books</span></button>' : '') +
    (canRestore ? '<button class="card cocard new" id="rs"><b>Restore from backup</b><span>Open a .lekha backup file as a company</span></button>' : '') + '</div>' +
    (!A.me.companies.length && !canNew ? A.empty('No companies yet', 'Ask your owner or administrator to create a company or give you access.') : '') + '</div></div>';
  s.querySelectorAll('[data-co]').forEach(b => b.onclick = () => A.openCompany(b.dataset.co));
  s.querySelector('#lo').onclick = A.logout; s.querySelector('#hp').onclick = () => A.help && A.help('start');
  const lc = s.querySelector('#lchk'); if (lc) lc.onclick = () => A.busy(lc, async () => { await A.post('/api/licence/refresh'); A.start(); });
  const nc = s.querySelector('#nc'); if (nc) nc.onclick = newCompany;
  const rs = s.querySelector('#rs'); if (rs) rs.onclick = restore;
}
A.home = home;
function newCompany() {
  const m = A.modal('Create a company', '<div class="grid w2"><label class="f">Company name<input id="n" required placeholder="e.g. Emerald Traders Pvt. Ltd."></label><label class="f">PAN / VAT number<input id="p" inputmode="numeric" maxlength="9"></label>' +
    '<label class="f">Address<input id="ad"></label><label class="f">Phone<input id="ph"></label>' +
    '<label class="f">Registered for VAT?<select id="v"><option value="1">Yes — charge 13% VAT</option><option value="0">No — PAN only</option></select></label><label class="f">Dates<select id="dm"><option value="BS">Bikram Sambat (BS)</option><option value="AD">English (AD)</option></select></label></div>' +
    '<p class="note">Lekha creates an IFRS chart of accounts, Nepal VAT and TDS codes, a Main Store warehouse and the fiscal year (Shrawan–Asar). You can change all of these later.</p><div class="errs"></div>',
    { foot: '<button class="btn" data-close>Cancel</button><button class="btn pri" id="ok">Create company</button>' });
  m.querySelector('#ok').onclick = e => A.busy(e.target, async () => {
    const v = id => m.querySelector(id).value.trim(); if (!v('#n')) { m.querySelector('.errs').textContent = 'Enter the company name.'; return; }
    try { const r = await A.post('/api/companies', { name: v('#n'), pan: v('#p'), address: v('#ad'), phone: v('#ph'), vatReg: v('#v') === '1', dateMode: v('#dm') }); m.close(); A.me = await A.get('/api/me'); A.openCompany(r.id); }
    catch (x) { m.querySelector('.errs').textContent = x.message; } });
}
function restore() {
  const m = A.modal('Restore from backup', '<p>Choose a <b>.lekha</b> backup file. It is opened as a new company — your existing companies are not changed. Lekha checks the books are intact before opening.</p><input type="file" id="f" accept=".lekha,.db"><div class="errs"></div>',
    { size: 'small', foot: '<button class="btn" data-close>Cancel</button><button class="btn pri" id="ok">Restore</button>' });
  m.querySelector('#ok').onclick = e => A.busy(e.target, async () => {
    const f = m.querySelector('#f').files[0]; if (!f) { m.querySelector('.errs').textContent = 'Choose a file.'; return; }
    try { const r = await A.api('POST', '/api/restore', await f.arrayBuffer()); m.close(); A.toast('Restored: ' + r.name + (r.checks && r.checks.some(c => !c.pass) ? ' — some integrity checks need attention' : '')); A.me = await A.get('/api/me'); home(); }
    catch (x) { m.querySelector('.errs').textContent = x.message; } });
}
})();
