'use strict';
/* Lekha office server. Runs on one PC in the office; other PCs and phones on the same network open it in a browser. */
const path = require('path'); const fs = require('fs'); const os = require('os');
(() => { const f = path.join(__dirname, '..', 'lekha.config'); if (fs.existsSync(f)) for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) { const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, ''); } })();
const express = require('express'); const QR = require('qrcode');
const U = require('./util'); const D = require('./defaults');
const { System, newTotpSecret, totpCheck } = require('./system');
const { Company } = require('./company');
const LIC = require('./licence');
const S = require('./engine/service'); const M = require('./engine/masters'); const R = require('./engine/reports'); const INV = require('./engine/invariants');

const PORT = +(process.env.PORT || 8080);
const DATA = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const sys = new System(DATA);
const app = express(); app.disable('x-powered-by'); app.set('trust proxy', false);
app.use(express.json({ limit: '5mb' }));
app.use((req, res, next) => { res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'same-origin', 'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; connect-src 'self'; frame-src 'self' blob: data:; object-src 'none'; base-uri 'self'" }); next(); });
app.use('/api', (req, res, next) => { if (req.method !== 'GET' && req.get('X-Lekha') !== '1') return res.status(403).json({ error: 'Bad request origin' }); next(); });
const wrap = fn => async (req, res) => { try { const r = await fn(req, res); if (!res.headersSent) res.json(r === undefined ? { ok: true } : r); } catch (e) { const st = e.status || 500; if (st >= 500) console.error(e); res.status(st).json(Object.assign({ error: st >= 500 && !e.status ? 'Server error: ' + e.message : e.message }, e.extra || {})); } };
const cookie = req => { const m = /(?:^|;\s*)lk=([^;]+)/.exec(req.headers.cookie || ''); return m ? decodeURIComponent(m[1]) : null; };
const setCookie = (res, tok) => res.cookie('lk', tok, { httpOnly: true, sameSite: 'strict', path: '/', maxAge: 12 * 36e5 });
const ip = req => (req.socket.remoteAddress || '').replace('::ffff:', '');

/* ---------- user context ---------- */
function auth(req, res, next) {
  const x = sys.session(cookie(req)); if (!x) return res.status(401).json({ error: 'Please sign in.' });
  if (x.s.pending_2fa) return res.status(401).json({ error: 'Enter your two-factor code.', need2fa: true });
  const u = x.u; req.user = { id: u.id, name: u.name, username: u.username, role: u.role, perms: new Set(D.ROLES[u.role].perms), approval_limit: u.approval_limit, companies: u.companies, warehouses: u.warehouses, sid: x.s.id, source: 'web ' + ip(req) + ' ' + (req.get('user-agent') || '').slice(0, 60), mustChange: !!u.must_change };
  if (u.must_change && !/^\/api\/(me|logout|session)/.test(req.originalUrl)) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  next();
}
const perm = p => (req, res, next) => { if (!req.user.perms.has(p)) return res.status(403).json({ error: 'You do not have permission: ' + (D.PERMS[p] || p) + '.' }); next(); };
const licState = () => LIC.state(sys);
const writable = (req, res, next) => { const L = licState(); if (L.mode !== 'ok') return res.status(402).json({ error: L.msg || 'Licence not active.', licence: L }); next(); };
function company(req, res, next) {
  const c = sys.db.prepare('SELECT * FROM companies WHERE id=? AND archived=0').get(req.params.cid); if (!c) return res.status(404).json({ error: 'Company not found.' });
  if (req.user.companies !== '*' && !req.user.companies.split(',').includes(c.id)) return res.status(403).json({ error: 'You do not have access to this company.' });
  let co = sys.open.get(c.id); if (!co) { co = new Company(path.join(DATA, 'companies', c.file), c.id); sys.open.set(c.id, co); }
  req.co = co; req.company = c; next();
}
const C = [auth, (req, res, next) => company(req, res, next)];
const W = [...C, (req, res, next) => req.method === 'GET' ? next() : writable(req, res, next)];

/* ---------- setup, licence, login ---------- */
app.get('/api/setup', wrap(() => ({ licence: licState(), users: sys.db.prepare('SELECT COUNT(*) n FROM users').get().n, iid: LIC.iid(sys), defaultServer: LIC.DEFAULT_SERVER, host: os.hostname(), urls: lanUrls() })));
app.post('/api/setup/activate', wrap(async req => { if (sys.db.prepare('SELECT COUNT(*) n FROM users').get().n && !sys.session(cookie(req))) throw new U.AppError('Sign in as an owner to change the licence.', 401); return LIC.activateStart(sys, req.body.server, String(req.body.email || '').trim().toLowerCase(), String(req.body.name || '').trim()); }));
app.post('/api/setup/verify', wrap(async req => { const r = await LIC.activateVerify(sys, req.body.code); sys.audit(null, 'licence activated', 'licence', LIC.iid(sys), null, { holder: r.holder, expires: r.expires }); return r; }));
app.post('/api/setup/owner', wrap((req, res) => {
  if (sys.db.prepare('SELECT COUNT(*) n FROM users').get().n) throw new U.AppError('Setup is already complete.', 409);
  if (licState().mode === 'none') throw new U.AppError('Activate the licence first.', 402);
  const u = sys.createUser(null, { username: req.body.username, name: req.body.name, email: req.body.email, password: req.body.password, role: 'owner' });
  const s = sys.login(u.username, req.body.password, ip(req), req.get('user-agent')); setCookie(res, s.token); return { ok: true };
}));
app.post('/api/login', wrap((req, res) => { if (req.ip && !rate('login:' + ip(req), 20, 6e5)) throw new U.AppError('Too many attempts. Wait 10 minutes.', 429); const s = sys.login(req.body.username, req.body.password, ip(req), req.get('user-agent')); setCookie(res, s.token); return { need2fa: s.need2fa, mustChange: s.mustChange }; }));
app.post('/api/login/2fa', wrap(req => { sys.verify2fa(cookie(req), req.body.code, ip(req), req.get('user-agent')); return { ok: true }; }));
app.post('/api/logout', wrap((req, res) => { sys.logout(cookie(req)); res.clearCookie('lk', { path: '/' }); }));
app.get('/api/me', auth, wrap(req => { const u = sys.user(req.user.id); const cos = sys.db.prepare('SELECT id, name, created_at FROM companies WHERE archived=0 ORDER BY name').all().filter(c => req.user.companies === '*' || req.user.companies.split(',').includes(c.id)); return { user: { id: u.id, username: u.username, name: u.name, email: u.email, role: u.role, roleName: D.ROLES[u.role].name, perms: [...req.user.perms], approval_limit: u.approval_limit, totp_on: !!u.totp_on, must_change: !!u.must_change }, companies: cos, licence: licState(), roles: D.ROLES, permsList: D.PERMS, docTypes: D.DOC_TYPES, classes: D.CLASSES, adjReasons: D.ADJ_REASONS }; }));
app.post('/api/me/password', auth, wrap(req => { const u = sys.user(req.user.id); if (!System.check(req.body.current, u.pass_hash)) throw new U.AppError('Current password is not correct.'); System.strong(req.body.password); sys.db.prepare('UPDATE users SET pass_hash=?, must_change=0 WHERE id=?').run(System.hash(req.body.password), u.id); sys.db.prepare('DELETE FROM sessions WHERE user_id=? AND id != ?').run(u.id, req.user.sid); sys.audit(req.user, 'change own password', 'user', u.id, null, { password: 'changed' }); }));
app.post('/api/me/2fa/setup', auth, wrap(async req => { const sec = newTotpSecret(); const u = sys.user(req.user.id); sys.set('totp_pending_' + u.id, sec); const uri = 'otpauth://totp/Lekha:' + encodeURIComponent(u.username) + '?secret=' + sec + '&issuer=Lekha'; return { secret: sec.replace(/(.{4})/g, '$1 ').trim(), uri, qr: await QR.toString(uri, { type: 'svg', margin: 1, width: 200 }) }; }));
app.post('/api/me/2fa/enable', auth, wrap(req => { const sec = sys.get('totp_pending_' + req.user.id); if (!sec || !totpCheck(sec, req.body.code)) throw new U.AppError('The code is not correct. Check the time on your phone.'); sys.db.prepare('UPDATE users SET totp_secret=?, totp_on=1 WHERE id=?').run(sec, req.user.id); sys.set('totp_pending_' + req.user.id, null); sys.audit(req.user, 'enable 2FA', 'user', req.user.id, { totp_on: 0 }, { totp_on: 1 }); }));
app.post('/api/me/2fa/disable', auth, wrap(req => { const u = sys.user(req.user.id); if (!System.check(req.body.password, u.pass_hash) || !totpCheck(u.totp_secret, req.body.code)) throw new U.AppError('Password or code is not correct.'); sys.db.prepare('UPDATE users SET totp_secret=NULL, totp_on=0 WHERE id=?').run(u.id); sys.audit(req.user, 'disable 2FA', 'user', u.id, { totp_on: 1 }, { totp_on: 0 }); }));
app.get('/api/sessions', auth, wrap(req => { const all = req.user.perms.has('users.manage'); return sys.db.prepare('SELECT s.id, s.user_id, u.name, u.username, s.created_at, s.last_seen, s.ip, s.agent FROM sessions s JOIN users u ON u.id=s.user_id' + (all ? '' : ' WHERE s.user_id=?') + ' ORDER BY s.last_seen DESC').all(...(all ? [] : [req.user.id])).map(s => Object.assign(s, { current: s.id === req.user.sid, id: s.id.slice(0, 16) })); }));
app.delete('/api/sessions/:id', auth, wrap(req => { const s = sys.db.prepare('SELECT * FROM sessions WHERE substr(id,1,16)=?').get(req.params.id); if (!s) return; if (s.user_id !== req.user.id && !req.user.perms.has('users.manage')) throw new U.AppError('Not allowed', 403); sys.db.prepare('DELETE FROM sessions WHERE id=?').run(s.id); sys.audit(req.user, 'end session', 'session', s.user_id, null, { ip: s.ip }); }));
app.get('/api/licence', auth, wrap(() => licState()));
app.post('/api/licence/refresh', auth, wrap(async () => LIC.refresh(sys)));

/* ---------- users (administrator) ---------- */
app.get('/api/users', auth, perm('users.manage'), wrap(() => ({ users: sys.users(), roles: D.ROLES, perms: D.PERMS })));
app.post('/api/users', auth, perm('users.manage'), writable, wrap(req => sys.createUser(req.user, Object.assign({}, req.body, { must_change: true }), licState())));
app.put('/api/users/:id', auth, perm('users.manage'), wrap(req => { const r = sys.updateUser(req.user, req.params.id, req.body); return { ok: true, id: r.id }; }));
app.get('/api/login-history', auth, wrap(req => sys.db.prepare('SELECT * FROM login_history' + (req.user.perms.has('users.manage') || req.user.perms.has('audit.view') ? '' : ' WHERE user_id=?') + ' ORDER BY id DESC LIMIT 500').all(...(req.user.perms.has('users.manage') || req.user.perms.has('audit.view') ? [] : [req.user.id]))));
app.get('/api/sys-audit', auth, perm('audit.view'), wrap(() => ({ rows: sys.db.prepare('SELECT * FROM sys_audit ORDER BY seq DESC LIMIT 1000').all(), verify: sys.verifyAudit() })));

/* ---------- companies ---------- */
app.post('/api/companies', auth, perm('company.settings'), writable, wrap(req => {
  const L = licState(); const n = sys.db.prepare('SELECT COUNT(*) n FROM companies WHERE archived=0').get().n; if (L.maxCompanies && n >= L.maxCompanies) throw new U.AppError('Your licence allows ' + L.maxCompanies + ' compan' + (L.maxCompanies === 1 ? 'y' : 'ies') + '.', 402);
  const name = String(req.body.name || '').trim().slice(0, 150); if (!name) throw new U.AppError('Enter the company name.');
  const id = 'c_' + U.rid(8); const file = id + '.db'; const co = new Company(path.join(DATA, 'companies', file), id);
  co.seed({ name, pan: String(req.body.pan || '').trim(), vatReg: req.body.vatReg !== false, address: String(req.body.address || ''), phone: String(req.body.phone || ''), dateMode: req.body.dateMode === 'AD' ? 'AD' : 'BS' }, req.user);
  sys.open.set(id, co); sys.db.prepare('INSERT INTO companies(id,name,file,created_at,created_by) VALUES(?,?,?,?,?)').run(id, name, file, U.now(), req.user.name);
  sys.audit(req.user, 'create company', 'company', id, null, { name }); return { id, name };
}));
app.get('/api/c/:cid/backup', ...C, perm('backup'), async (req, res) => { const f = path.join(DATA, 'backups', req.company.id + '-' + Date.now() + '.lekha'); try { await req.co.db.backup(f); req.co.audit(req.user, 'download backup', 'company', req.company.id); res.download(f, req.company.name.replace(/[^\w]+/g, '_') + '-' + U.BS.fmtBs(U.today(), 'iso') + '.lekha', () => fs.unlink(f, () => { })); } catch (e) { res.status(500).json({ error: e.message }); } });
app.post('/api/restore', auth, perm('backup'), writable, express.raw({ type: 'application/octet-stream', limit: '500mb' }), wrap(req => {
  const buf = req.body; if (!Buffer.isBuffer(buf) || buf.slice(0, 15).toString() !== 'SQLite format 3') throw new U.AppError('This is not a Lekha backup file.');
  const L = licState(); const n = sys.db.prepare('SELECT COUNT(*) n FROM companies WHERE archived=0').get().n; if (L.maxCompanies && n >= L.maxCompanies) throw new U.AppError('Your licence company limit is reached.', 402);
  const id = 'c_' + U.rid(8); const file = id + '.db'; const fp = path.join(DATA, 'companies', file); fs.writeFileSync(fp, buf);
  let co; try { co = new Company(fp, id); const name = (co.settings().name || 'Restored') + ' (restored)'; const chk = INV.checks(co); co.audit(req.user, 'restored from backup', 'company', id, null, { checks: chk.filter(c => !c.pass).map(c => c.key) }); sys.open.set(id, co); sys.db.prepare('INSERT INTO companies(id,name,file,created_at,created_by) VALUES(?,?,?,?,?)').run(id, name, file, U.now(), req.user.name); sys.audit(req.user, 'restore company', 'company', id, null, { name }); return { id, name, checks: chk }; }
  catch (e) { try { co && co.close(); fs.unlinkSync(fp); } catch (x) { } throw new U.AppError('Could not open the backup: ' + e.message); }
}));

/* ---------- company: settings & masters ---------- */
app.get('/api/c/:cid/boot', ...C, wrap(req => {
  const co = req.co; const db = co.db; const s = co.settings();
  return { company: req.company, settings: s, accounts: M.list(co, 'accounts'), parties: M.list(co, 'parties'), items: M.list(co, 'items'), warehouses: M.list(co, 'warehouses'), assets: M.list(co, 'fixed_assets'),
    taxCodes: db.prepare('SELECT t.*, (SELECT rate FROM tax_rates r WHERE r.code=t.code AND r.eff_from<=? ORDER BY eff_from DESC LIMIT 1) rate FROM tax_codes t').all(U.today()),
    tdsCodes: db.prepare('SELECT t.*, (SELECT rate FROM tds_rates r WHERE r.code=t.code AND r.eff_from<=? ORDER BY eff_from DESC LIMIT 1) rate FROM tds_codes t').all(U.today()),
    numbering: db.prepare('SELECT * FROM numbering').all(), periods: db.prepare('SELECT p.*, f.name fy, f.status fy_status FROM periods p JOIN fiscal_years f ON f.id=p.fy_id ORDER BY p.start').all(), fys: db.prepare('SELECT * FROM fiscal_years ORDER BY start').all(),
    classes: D.CLASSES, adjReasons: D.ADJ_REASONS, docTypes: D.DOC_TYPES, today: U.today(), inbox: req.user.perms.has('doc.approve') ? db.prepare("SELECT COUNT(*) n FROM documents WHERE status='submitted'").get().n : 0, licence: licState() };
}));
app.put('/api/c/:cid/settings', ...W, perm('company.settings'), wrap(req => { const co = req.co; const before = co.settings(); const allowed = ['name', 'pan', 'vatReg', 'address', 'phone', 'email', 'website', 'dateMode', 'allowSelfApproval', 'requireNarrationJNL', 'maxRounding', 'futureDays', 'approval', 'vat', 'tpl', 'policies']; const s = Object.assign({}, before); allowed.forEach(k => { if (req.body[k] !== undefined) s[k] = req.body[k]; }); if (s.pan && !/^\d{9}$/.test(s.pan)) throw new U.AppError('PAN must be 9 digits.'); co.saveSettings(s); const diff = {}, was = {}; allowed.forEach(k => { if (JSON.stringify(before[k]) !== JSON.stringify(s[k])) { was[k] = k === 'tpl' ? '(design)' : before[k]; diff[k] = k === 'tpl' ? '(design)' : s[k]; } }); co.audit(req.user, 'change settings', 'settings', null, null, was, diff, req.body.reason); if (s.name !== req.company.name) sys.db.prepare('UPDATE companies SET name=? WHERE id=?').run(s.name, req.company.id); return s; }));
app.put('/api/c/:cid/numbering/:type', ...W, perm('company.settings'), wrap(req => { const co = req.co; const b = co.db.prepare('SELECT * FROM numbering WHERE type=?').get(req.params.type); if (!b) throw new U.AppError('Unknown type'); const n = { prefix: String(req.body.prefix || '').slice(0, 30), next: Math.max(1, +req.body.next || 1), pad: Math.min(8, Math.max(1, +req.body.pad || 4)), freeze: req.body.freeze ? 1 : 0 }; co.db.prepare('UPDATE numbering SET prefix=?, next=?, pad=?, freeze=? WHERE type=?').run(n.prefix, n.next, n.pad, n.freeze, req.params.type); co.audit(req.user, 'change numbering', 'numbering', req.params.type, req.params.type, b, n); }));
app.get('/api/c/:cid/m/:kind', ...C, wrap(req => M.list(req.co, req.params.kind)));
app.post('/api/c/:cid/m/:kind', ...W, wrap(req => M.upsert(req.co, req.user, req.params.kind, req.body, req.body._reason)));
app.delete('/api/c/:cid/m/:kind/:id', ...W, wrap(req => M.remove(req.co, req.user, req.params.kind, req.params.id)));
app.post('/api/c/:cid/rates/:kind', ...W, wrap(req => M.setTaxRate(req.co, req.user, req.params.kind, String(req.body.code || '').toUpperCase().replace(/[^A-Z0-9-]/g, ''), req.body.rate, req.body.eff_from, req.body.name, req.body.extra)));
app.get('/api/c/:cid/rates', ...C, wrap(req => ({ tax: req.co.db.prepare('SELECT * FROM tax_rates ORDER BY code, eff_from').all(), tds: req.co.db.prepare('SELECT * FROM tds_rates ORDER BY code, eff_from').all() })));

/* ---------- company: documents ---------- */
app.get('/api/c/:cid/docs', ...C, perm('doc.view'), wrap(req => {
  const q = req.query; const w = ["closed_reason IS NOT 'discarded'"], a = [];
  if (q.type) { w.push('d.type IN (' + String(q.type).split(',').map(() => '?').join(',') + ')'); a.push(...String(q.type).split(',')); }
  if (q.status) { w.push('d.status IN (' + String(q.status).split(',').map(() => '?').join(',') + ')'); a.push(...String(q.status).split(',')); }
  if (q.from) { w.push('d.date >= ?'); a.push(q.from); } if (q.to) { w.push('d.date <= ?'); a.push(q.to); } if (q.party) { w.push('d.party_id=?'); a.push(+q.party); }
  if (q.q) { w.push('(d.number LIKE ? OR d.ref LIKE ? OR d.narration LIKE ? OR p.name LIKE ?)'); const s = '%' + q.q + '%'; a.push(s, s, s, s); }
  const lim = Math.min(500, +q.limit || 200), off = +q.offset || 0;
  const rows = req.co.db.prepare('SELECT d.id, d.type, d.number, d.date, d.status, d.party_id, d.ref, d.narration, d.total, d.created_by, d.submitted_by, d.approved_by, d.posted_by, d.closed_reason, p.name party FROM documents d LEFT JOIN parties p ON p.id=d.party_id WHERE ' + w.join(' AND ') + ' ORDER BY d.date DESC, d.id DESC LIMIT ? OFFSET ?').all(...a, lim + 1, off);
  const out = rows.slice(0, lim);
  if (['INV', 'BILL'].includes(q.type)) { const P = require('./engine/posting'); out.forEach(d => { if (d.status === 'posted') { const oi = req.co.db.prepare('SELECT id FROM open_items WHERE doc_id=? AND amount>0 ORDER BY id LIMIT 1').get(d.id); d.outstanding = oi ? P.outstanding(req.co.db, oi.id) : 0; d.due = req.co.db.prepare('SELECT due FROM open_items WHERE doc_id=? ORDER BY id LIMIT 1').get(d.id); d.due = d.due ? d.due.due : null; } }); }
  return { rows: out, more: rows.length > lim };
}));
app.get('/api/c/:cid/docs/:id', ...C, perm('doc.view'), wrap(req => { const d = S.pub(req.co, S.load(req.co, req.params.id)); if (d.journal_id) d.journalLines = req.co.db.prepare('SELECT jl.*, a.code, a.name acc FROM journal_lines jl JOIN accounts a ON a.id=jl.account_id WHERE jid=? ORDER BY line').all(d.journal_id); d.audit = req.co.db.prepare("SELECT at, user_name, action, before, after, reason, approval FROM audit_log WHERE entity='document' AND entity_id=? ORDER BY seq").all(String(d.id)); return d; }));
app.post('/api/c/:cid/preview', ...C, wrap(req => S.preview(req.co, req.user, req.body)));
app.post('/api/c/:cid/docs', ...W, wrap(req => S.save(req.co, req.user, req.body)));
app.post('/api/c/:cid/docs/:id/submit', ...W, wrap(req => S.submit(req.co, req.user, req.params.id, req.body.comment)));
app.post('/api/c/:cid/docs/:id/approve', ...W, wrap(req => S.approve(req.co, req.user, req.params.id, req.body.comment)));
app.post('/api/c/:cid/docs/:id/reject', ...W, wrap(req => S.reject(req.co, req.user, req.params.id, req.body.comment)));
app.post('/api/c/:cid/docs/:id/reverse', ...W, wrap(req => S.reverse(req.co, req.user, req.params.id, { reason: req.body.reason, date: req.body.date, void: !!req.body.void, copy: !!req.body.copy })));
app.delete('/api/c/:cid/docs/:id', ...W, wrap(req => S.deleteDraft(req.co, req.user, req.params.id, req.query.reason)));
app.get('/api/c/:cid/open-items', ...C, wrap(req => R.openItems(req.co, +req.query.party, req.query.ctrl === 'AP' ? 'AP' : 'AR')));
app.get('/api/c/:cid/stock-moves', ...C, wrap(req => req.co.db.prepare("SELECT doc_id, src_line, item_id, qty, unit_cost FROM stock_ledger WHERE doc_id=? AND kind IN ('sale','purchase')").all(+req.query.doc)));

/* ---------- company: periods ---------- */
app.post('/api/c/:cid/periods/:pid/:action', ...W, wrap(req => S.closePeriod(req.co, req.user, req.params.pid, req.params.action, req.body.reason)));
app.post('/api/c/:cid/years/:fid/close', ...W, wrap(req => S.yearEnd(req.co, req.user, req.params.fid, req.body.reason)));

/* ---------- company: reports ---------- */
const RP = (p, fn) => app.get('/api/c/:cid/r/' + p[0], ...C, perm(p[1]), wrap(req => fn(req.co, req.query, req)));
const F = q => q.from || U.fyOf(U.today()).start, T = q => q.to || U.today();
RP(['tb', 'reports.financial'], (co, q) => R.trialBalance(co, T(q), { postClosing: q.post === '1' }));
RP(['pl', 'reports.financial'], (co, q) => ({ cur: R.plFigures(co, F(q), T(q)), prior: q.cmp === '1' ? R.plFigures(co, shiftY(F(q)), shiftY(T(q))) : null }));
RP(['bs', 'reports.financial'], (co, q) => ({ cur: R.sofp(co, T(q)), prior: q.cmp === '1' ? R.sofp(co, shiftY(T(q))) : null }));
RP(['cf', 'reports.financial'], (co, q) => R.cashFlow(co, F(q), T(q)));
RP(['ledger', 'reports.financial'], (co, q) => R.ledger(co, +q.acc, F(q), T(q), q.party ? +q.party : null));
RP(['daybook', 'reports.financial'], (co, q) => R.daybook(co, F(q), T(q), q.type));
RP(['journal', 'reports.financial'], (co, q) => R.journalReport(co, F(q), T(q)));
RP(['aged', 'reports.parties'], (co, q) => R.aged(co, q.ctrl === 'AP' ? 'AP' : 'AR', T(q)));
RP(['statement', 'reports.parties'], (co, q) => R.partyStatement(co, +q.party, F(q), T(q)));
RP(['vat', 'reports.tax'], (co, q) => R.vatRegister(co, F(q), T(q)));
RP(['tds', 'reports.tax'], (co, q) => R.tdsRegister(co, F(q), T(q)));
RP(['stock', 'reports.stock'], (co, q) => R.stockSummary(co, T(q), q.wh ? +q.wh : null));
RP(['stockledger', 'reports.stock'], (co, q) => R.stockLedger(co, +q.item, F(q), T(q)));
RP(['assets', 'reports.financial'], (co, q) => R.assetRegister(co, T(q)));
RP(['ppe', 'reports.financial'], (co, q) => R.ppeSchedule(co, F(q), T(q)));
RP(['fs', 'reports.financial'], (co, q) => R.fsPack(co, F(q), T(q)));
RP(['dash', 'doc.view'], (co, q, req) => dashboard(co, req));
app.get('/api/c/:cid/integrity', ...C, perm('audit.view'), wrap(req => ({ at: U.now(), checks: INV.checks(req.co) })));
app.get('/api/c/:cid/audit', ...C, perm('audit.view'), wrap(req => { const q = req.query; const w = [], a = []; if (q.user) { w.push('user_name LIKE ?'); a.push('%' + q.user + '%'); } if (q.q) { w.push('(doc_no LIKE ? OR action LIKE ? OR entity LIKE ? OR reason LIKE ?)'); a.push(...Array(4).fill('%' + q.q + '%')); } if (q.from) { w.push('at >= ?'); a.push(q.from); } if (q.to) { w.push('at <= ?'); a.push(q.to + 'T23:59:59'); } return { rows: req.co.db.prepare('SELECT * FROM audit_log' + (w.length ? ' WHERE ' + w.join(' AND ') : '') + ' ORDER BY seq DESC LIMIT 1000').all(...a), verify: req.co.verifyAudit() }; }));
function shiftY(d) { return (+d.slice(0, 4) - 1) + d.slice(4).replace('02-29', '02-28'); }
function dashboard(co, req) {
  const db = co.db; const t = U.today(); const fy = U.fyOf(t); const b = R.balances(co, null, t); const B = id => (b[id] || {}).bal || 0;
  const cash = db.prepare("SELECT id FROM accounts WHERE cls='ca-cash'").all().reduce((s, a) => s + B(a.id), 0);
  const pl = R.plFigures(co, fy.start, t); const months = U.bsMonths(fy).map(m => { const p = R.plFigures(co, m.start, m.end < t ? m.end : t); return { name: m.name.split(' ')[0].slice(0, 3), inc: m.start > t ? 0 : p.rev + p.oi, exp: m.start > t ? 0 : p.cos + p.dist + p.adm + p.fin + p.tax }; });
  const over = db.prepare("SELECT o.id, o.due, o.amount, o.ref, p.name FROM open_items o JOIN parties p ON p.id=o.party_id WHERE o.ctrl='AR' AND o.amount>0 ORDER BY o.due LIMIT 50").all().map(o => Object.assign(o, { out: require('./engine/posting').outstanding(db, o.id) })).filter(o => o.out > 0).slice(0, 6);
  const bills = db.prepare("SELECT o.id, o.due, o.amount, o.ref, p.name FROM open_items o JOIN parties p ON p.id=o.party_id WHERE o.ctrl='AP' AND o.amount>0 ORDER BY o.due LIMIT 50").all().map(o => Object.assign(o, { out: require('./engine/posting').outstanding(db, o.id) })).filter(o => o.out > 0).slice(0, 6);
  const low = R.stockSummary(co, t).rows.filter(r => r.reorder && r.qty <= r.reorder).slice(0, 8);
  return { fy: fy.name, cash, ar: B(co.sys('AR')), ap: -B(co.sys('AP')), vat: -(B(co.sys('VATOUT')) + B(co.sys('VATIN'))), tdsPay: -B(co.sys('TDSPAY')), tdsRec: B(co.sys('TDSREC')), pl: { rev: pl.rev, gp: pl.gp, pat: pl.pat }, months, overdue: over, bills, low, drafts: db.prepare("SELECT COUNT(*) n FROM documents WHERE status='draft' AND closed_reason IS NOT 'discarded'").get().n, submitted: db.prepare("SELECT COUNT(*) n FROM documents WHERE status='submitted'").get().n, integrity: req.user.perms.has('audit.view') ? INV.checks(co, { fast: true }).filter(c => !c.pass).length : null };
}
/* rate limiter */
const hits = new Map(); function rate(k, max, ms) { const t = Date.now(); const a = (hits.get(k) || []).filter(x => t - x < ms); a.push(t); hits.set(k, a); return a.length <= max; }
function lanUrls() { const out = []; Object.values(os.networkInterfaces()).flat().forEach(i => { if (i && i.family === 'IPv4' && !i.internal) out.push('http://' + i.address + ':' + PORT); }); return out; }

/* ---------- static app ---------- */
app.use(express.static(path.join(__dirname, '..', 'public'), { index: 'index.html' }));
app.get(/^\/(?!api\/).*/, (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => { const bad = err.type === 'entity.parse.failed'; if (!bad && err.type !== 'entity.too.large') console.error(err); res.status(bad ? 400 : err.status || 500).json({ error: bad ? 'The request was not valid.' : err.type === 'entity.too.large' ? 'The file is too large.' : 'Something went wrong on the server.' }); });
/* licence check every 6 hours */
setInterval(() => LIC.refresh(sys).catch(() => { }), 6 * 36e5).unref(); setTimeout(() => LIC.refresh(sys).catch(() => { }), 5000).unref();
/* automatic daily backup of every company (kept 30 days) */
async function autoBackup() { const day = U.today(); for (const c of sys.db.prepare('SELECT * FROM companies WHERE archived=0').all()) { const f = path.join(DATA, 'backups', c.id + '-auto-' + day + '.lekha'); if (fs.existsSync(f)) continue; try { let co = sys.open.get(c.id); if (!co) { co = new Company(path.join(DATA, 'companies', c.file), c.id); sys.open.set(c.id, co); } await co.db.backup(f); } catch (e) { console.error('backup', c.name, e.message); } } fs.readdirSync(path.join(DATA, 'backups')).forEach(n => { const m = /-auto-(\d{4}-\d\d-\d\d)\.lekha$/.exec(n); if (m && U.daysBetween(m[1], day) > 30) fs.unlinkSync(path.join(DATA, 'backups', n)); }); }
setTimeout(autoBackup, 20000).unref(); setInterval(autoBackup, 6 * 36e5).unref();
if (require.main === module) app.listen(PORT, '0.0.0.0', () => { console.log('\n  Lekha is running.\n  On this computer:  http://localhost:' + PORT); lanUrls().forEach(u => console.log('  On office network: ' + u)); console.log('  Data folder:       ' + DATA + '\n  Keep this window open while people are working.\n'); });
module.exports = { app, sys };
