'use strict';
/* Lekha licence server: customers activate office installations with an email code; the provider controls licences. No accounting data is stored here. */
const path = require('path'); const fs = require('fs'); const crypto = require('crypto');
(() => { const f = path.join(__dirname, '.env'); if (fs.existsSync(f)) for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) { const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, ''); } })();
const express = require('express'); const Database = require('better-sqlite3'); const nodemailer = require('nodemailer');
const PORT = +(process.env.PORT || 4100); const DATA = process.env.DATA_DIR || path.join(__dirname, 'data'); fs.mkdirSync(DATA, { recursive: true });
const ADMINS = (process.env.ADMIN_EMAILS || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
const SECRET = process.env.SESSION_SECRET || crypto.createHash('sha256').update(DATA + 'lekha').digest('hex');
const PRIV = crypto.createPrivateKey(fs.readFileSync(path.join(__dirname, 'keys', 'private.pem')));
const mailOn = !!(process.env.SMTP_USER && process.env.SMTP_PASS);
const DEV = process.env.DEV_SHOW_OTP === '1' && !mailOn;
const tx = mailOn ? nodemailer.createTransport({ host: process.env.SMTP_HOST || 'smtp.gmail.com', port: +(process.env.SMTP_PORT || 465), secure: (process.env.SMTP_PORT || '465') === '465', auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } }) : null;
async function mail(to, subject, text) { if (!tx) { console.log('[mail:dev]', to, '|', subject, '|', text.split('\n')[0]); return; } await tx.sendMail({ from: process.env.MAIL_FROM || process.env.SMTP_USER, to, subject, text }); }

const db = new Database(path.join(DATA, 'licences.db')); db.pragma('journal_mode = WAL');
db.exec(`
CREATE TABLE IF NOT EXISTS customers (id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending', plan TEXT NOT NULL DEFAULT 'Standard',
  expires TEXT, max_companies INTEGER NOT NULL DEFAULT 1, max_users INTEGER NOT NULL DEFAULT 3, max_installs INTEGER NOT NULL DEFAULT 1, grace_days INTEGER NOT NULL DEFAULT 15, note TEXT NOT NULL DEFAULT '', created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS installs (iid TEXT PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers(id), device TEXT NOT NULL DEFAULT '', created TEXT NOT NULL, last_seen TEXT, revoked INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS otps (email TEXT NOT NULL, purpose TEXT NOT NULL, hash TEXT NOT NULL, exp INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0, sent INTEGER NOT NULL, PRIMARY KEY(email, purpose));
CREATE TABLE IF NOT EXISTS admin_sessions (id TEXT PRIMARY KEY, email TEXT NOT NULL, exp INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS log (id INTEGER PRIMARY KEY, at TEXT NOT NULL, who TEXT NOT NULL, action TEXT NOT NULL, detail TEXT);
`);
const now = () => new Date().toISOString(); const today = () => now().slice(0, 10);
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const set = (k, v) => db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, JSON.stringify(v));
const getS = () => Object.assign({ signupMode: 'trial', trialDays: 15, maxCompanies: 1, maxUsers: 3, maxInstalls: 1, graceDays: 15 }, ...db.prepare('SELECT key, value FROM settings').all().map(r => ({ [r.key]: JSON.parse(r.value) })));
const log = (who, action, detail) => db.prepare('INSERT INTO log(at,who,action,detail) VALUES(?,?,?,?)').run(now(), who, action, detail ? JSON.stringify(detail) : null);
const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

function sign(c, iid) { const payload = JSON.stringify({ iid, email: c.email, name: c.name, plan: c.plan, status: c.status, expires: c.expires, maxCompanies: c.max_companies, maxUsers: c.max_users, graceDays: c.grace_days, issued: now() }); return { payload, sig: crypto.sign(null, Buffer.from(payload), PRIV).toString('base64') }; }
async function sendOtp(email, purpose) {
  const r = db.prepare('SELECT sent FROM otps WHERE email=? AND purpose=?').get(email, purpose); if (r && Date.now() - r.sent < 55e3) throw Object.assign(new Error('Wait a minute before asking for another code.'), { status: 429 });
  const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
  db.prepare('INSERT INTO otps(email,purpose,hash,exp,tries,sent) VALUES(?,?,?,?,0,?) ON CONFLICT(email,purpose) DO UPDATE SET hash=excluded.hash, exp=excluded.exp, tries=0, sent=excluded.sent').run(email, purpose, sha(code + email + SECRET), Date.now() + 6e5, Date.now());
  await mail(email, code + ' is your Lekha code', 'Your Lekha verification code is ' + code + '. It expires in 10 minutes.');
  return DEV ? code : undefined;
}
function checkOtp(email, purpose, code) { const r = db.prepare('SELECT * FROM otps WHERE email=? AND purpose=?').get(email, purpose); if (!r || r.exp < Date.now()) throw Object.assign(new Error('The code has expired. Ask for a new one.'), { status: 400 }); if (r.tries >= 5) throw Object.assign(new Error('Too many wrong attempts. Ask for a new code.'), { status: 400 }); if (sha(String(code || '').trim() + email + SECRET) !== r.hash) { db.prepare('UPDATE otps SET tries=tries+1 WHERE email=? AND purpose=?').run(email, purpose); throw Object.assign(new Error('That code is not correct.'), { status: 400 }); } db.prepare('DELETE FROM otps WHERE email=? AND purpose=?').run(email, purpose); }

const app = express(); app.disable('x-powered-by'); app.use(express.json({ limit: '100kb' }));
app.use((req, res, next) => { res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'" }); next(); });
const W = fn => async (req, res) => { try { res.json(await fn(req, res) || { ok: true }); } catch (e) { res.status(e.status || 500).json({ error: e.message }); } };
const E = (m, s) => Object.assign(new Error(m), { status: s || 400 });
const hits = new Map(); const limit = (k, n, ms) => { const t = Date.now(); const a = (hits.get(k) || []).filter(x => t - x < ms); a.push(t); hits.set(k, a); if (a.length > n) throw E('Too many requests. Try again later.', 429); };

/* ---------- office installations ---------- */
app.post('/api/activate/start', W(async req => {
  const email = String(req.body.email || '').trim().toLowerCase(); limit('a:' + req.ip, 20, 36e5);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw E('Enter a valid email address.'); if (!/^ins_[\w-]{8,}$/.test(req.body.iid || '')) throw E('Invalid installation.');
  return { ok: true, devCode: await sendOtp(email, 'activate') };
}));
app.post('/api/activate/verify', W(async req => {
  const email = String(req.body.email || '').trim().toLowerCase(); const iid = String(req.body.iid || ''); limit('v:' + req.ip, 30, 36e5);
  checkOtp(email, 'activate', req.body.code); const S = getS();
  let c = db.prepare('SELECT * FROM customers WHERE email=?').get(email);
  if (!c) { const admin = ADMINS.includes(email); const id = db.prepare('INSERT INTO customers(email,name,status,expires,max_companies,max_users,max_installs,grace_days,created) VALUES(?,?,?,?,?,?,?,?,?)').run(email, String(req.body.name || email).slice(0, 100), admin || S.signupMode === 'trial' ? 'active' : 'pending', admin ? null : addDays(today(), +S.trialDays || 15), admin ? 99 : S.maxCompanies, admin ? 99 : S.maxUsers, admin ? 99 : S.maxInstalls, S.graceDays, now()).lastInsertRowid; c = db.prepare('SELECT * FROM customers WHERE id=?').get(id); log(email, 'new customer', { status: c.status }); }
  const inst = db.prepare('SELECT * FROM installs WHERE iid=?').get(iid);
  if (!inst) { const n = db.prepare('SELECT COUNT(*) n FROM installs WHERE customer_id=? AND revoked=0').get(c.id).n; if (n >= c.max_installs) throw E('Your licence allows ' + c.max_installs + ' installation(s). Contact your provider to move or add one.', 403); db.prepare('INSERT INTO installs(iid,customer_id,device,created,last_seen) VALUES(?,?,?,?,?)').run(iid, c.id, String(req.body.device || '').slice(0, 120), now(), now()); log(email, 'activate installation', { iid, device: req.body.device }); }
  else if (inst.customer_id !== c.id) throw E('This installation is registered to another customer.', 403);
  else if (inst.revoked) throw E('This installation has been deactivated by your provider.', 403);
  return { licence: sign(c, iid), status: c.status };
}));
app.post('/api/licence/refresh', W(async req => {
  const iid = String(req.body.iid || ''); limit('r:' + iid, 60, 36e5); const inst = db.prepare('SELECT * FROM installs WHERE iid=?').get(iid); if (!inst) throw E('Unknown installation. Activate again.', 403);
  if (inst.revoked) throw E('This installation has been deactivated by your provider.', 403);
  db.prepare('UPDATE installs SET last_seen=?, device=? WHERE iid=?').run(now(), String(req.body.device || inst.device).slice(0, 120), iid);
  return { licence: sign(db.prepare('SELECT * FROM customers WHERE id=?').get(inst.customer_id), iid) };
}));

/* ---------- provider admin ---------- */
const ck = req => { const m = /(?:^|;\s*)la=([^;]+)/.exec(req.headers.cookie || ''); return m ? m[1] : null; };
function admin(req, res, next) { const s = db.prepare('SELECT * FROM admin_sessions WHERE id=?').get(sha(ck(req) || '')); if (!s || s.exp < Date.now()) return res.status(401).json({ error: 'Sign in' }); req.admin = s.email; next(); }
app.use('/api/admin', (req, res, next) => { if (req.method !== 'GET' && req.get('X-Lekha') !== '1') return res.status(403).json({ error: 'Bad origin' }); next(); });
app.post('/api/admin/login', W(async req => { const email = String(req.body.email || '').trim().toLowerCase(); limit('al:' + req.ip, 10, 36e5); if (!ADMINS.includes(email)) throw E('Not an administrator email.', 403); return { devCode: await sendOtp(email, 'admin') }; }));
app.post('/api/admin/verify', W(async (req, res) => { const email = String(req.body.email || '').trim().toLowerCase(); if (!ADMINS.includes(email)) throw E('Not allowed', 403); checkOtp(email, 'admin', req.body.code); const t = crypto.randomBytes(32).toString('base64url'); db.prepare('INSERT INTO admin_sessions(id,email,exp) VALUES(?,?,?)').run(sha(t), email, Date.now() + 12 * 36e5); res.cookie('la', t, { httpOnly: true, sameSite: 'strict', secure: (process.env.APP_URL || '').startsWith('https'), maxAge: 12 * 36e5 }); log(email, 'admin sign in'); }));
app.post('/api/admin/logout', W((req, res) => { db.prepare('DELETE FROM admin_sessions WHERE id=?').run(sha(ck(req) || '')); res.clearCookie('la'); }));
app.get('/api/admin/data', admin, W(() => ({ me: null, settings: getS(), mail: mailOn, customers: db.prepare('SELECT c.*, (SELECT COUNT(*) FROM installs i WHERE i.customer_id=c.id AND i.revoked=0) installs, (SELECT MAX(last_seen) FROM installs i WHERE i.customer_id=c.id) last_seen FROM customers c ORDER BY c.created DESC').all(), installs: db.prepare('SELECT i.*, c.email FROM installs i JOIN customers c ON c.id=i.customer_id ORDER BY i.last_seen DESC').all(), log: db.prepare('SELECT * FROM log ORDER BY id DESC LIMIT 200').all() })));
app.post('/api/admin/customers/:id', admin, W(async req => {
  const c = db.prepare('SELECT * FROM customers WHERE id=?').get(+req.params.id); if (!c) throw E('Not found', 404); const b = req.body; const f = {};
  if (['active', 'blocked', 'pending'].includes(b.status)) f.status = b.status; if (b.expires === null || b.expires === '') f.expires = null; else if (/^\d{4}-\d\d-\d\d$/.test(b.expires || '')) f.expires = b.expires;
  ['max_companies', 'max_users', 'max_installs', 'grace_days'].forEach(k => { if (b[k] != null && b[k] !== '') f[k] = Math.max(0, Math.min(999, +b[k] | 0)); }); if (b.plan != null) f.plan = String(b.plan).slice(0, 40); if (b.note != null) f.note = String(b.note).slice(0, 500); if (b.name != null) f.name = String(b.name).slice(0, 100);
  const k = Object.keys(f); if (k.length) db.prepare('UPDATE customers SET ' + k.map(x => x + '=?').join(',') + ' WHERE id=?').run(...k.map(x => f[x]), c.id);
  log(req.admin, 'update customer', { email: c.email, changes: f }); if (b.notify && f.status === 'active') mail(c.email, 'Your Lekha licence is active', 'Your Lekha licence is active' + ((f.expires || c.expires) ? ' until ' + (f.expires || c.expires) : '') + '. Open Lekha and press "Check licence now" if it does not update within a few hours.').catch(() => { });
}));
app.post('/api/admin/installs/:iid', admin, W(req => { db.prepare('UPDATE installs SET revoked=? WHERE iid=?').run(req.body.revoked ? 1 : 0, req.params.iid); log(req.admin, req.body.revoked ? 'deactivate installation' : 'reactivate installation', { iid: req.params.iid }); }));
app.post('/api/admin/settings', admin, W(req => { ['signupMode', 'trialDays', 'maxCompanies', 'maxUsers', 'maxInstalls', 'graceDays'].forEach(k => { if (req.body[k] != null) set(k, k === 'signupMode' ? (req.body[k] === 'approval' ? 'approval' : 'trial') : +req.body[k]); }); log(req.admin, 'change settings', req.body); }));
app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));
app.use(express.static(path.join(__dirname, 'public')));
app.get('/', (req, res) => res.redirect('/admin'));
app.use((err, req, res, next) => res.status(err.type === 'entity.parse.failed' ? 400 : 500).json({ error: 'The request was not valid.' })); // eslint-disable-line no-unused-vars
if (!ADMINS.length) console.warn('[warn] ADMIN_EMAILS is not set — nobody can open the admin page.');
app.listen(PORT, () => console.log('Lekha licence server on http://localhost:' + PORT + '  (admin page: /admin)' + (mailOn ? '' : '  [email not configured: codes printed here]')));
