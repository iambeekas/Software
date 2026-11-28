'use strict';
/* Installation-level store: users, sessions, login history, companies list, licence, system audit */
const path = require('path'); const fs = require('fs'); const crypto = require('crypto');
const Database = require('better-sqlite3');
const { SYSTEM } = require('./schema');
const D = require('./defaults');
const U = require('./util');
const E = (m, s) => new U.AppError(m, s || 400);

class System {
  constructor(dir) {
    this.dir = dir; fs.mkdirSync(path.join(dir, 'companies'), { recursive: true }); fs.mkdirSync(path.join(dir, 'backups'), { recursive: true });
    this.db = new Database(path.join(dir, 'system.db')); this.db.pragma('journal_mode = WAL'); this.db.pragma('foreign_keys = ON'); this.db.exec(SYSTEM);
    if (!this.db.prepare('PRAGMA table_info(users)').all().some(c => c.name === 'expires')) this.db.exec('ALTER TABLE users ADD COLUMN expires TEXT');
    this.open = new Map();
  }
  get(k) { const r = this.db.prepare('SELECT value FROM settings WHERE key=?').get(k); return r ? JSON.parse(r.value) : null; }
  set(k, v) { this.db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, JSON.stringify(v)); }
  audit(user, action, entity, id, before, after, reason, source) {
    const last = this.db.prepare('SELECT hash FROM sys_audit ORDER BY seq DESC LIMIT 1').get(); const prev = last ? last.hash : 'GENESIS';
    const rec = [U.now(), user ? user.id : 'system', user ? user.name : 'System', action, entity, id == null ? null : String(id), before == null ? null : JSON.stringify(before), after == null ? null : JSON.stringify(after), reason || null, source || (user && user.source) || null];
    this.db.prepare('INSERT INTO sys_audit(at,user_id,user_name,action,entity,entity_id,before,after,reason,source,prev_hash,hash) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(...rec, prev, U.sha(prev + JSON.stringify(rec)));
  }
  verifyAudit() { let prev = 'GENESIS', n = 0; for (const r of this.db.prepare('SELECT * FROM sys_audit ORDER BY seq').iterate()) { const rec = [r.at, r.user_id, r.user_name, r.action, r.entity, r.entity_id, r.before, r.after, r.reason, r.source]; if (r.prev_hash !== prev || U.sha(prev + JSON.stringify(rec)) !== r.hash) return { ok: false, at: r.seq, n }; prev = r.hash; n++; } return { ok: true, n }; }
  /* ---------- passwords ---------- */
  static hash(p) { const salt = crypto.randomBytes(16).toString('hex'); return 'scrypt$' + salt + '$' + crypto.scryptSync(p, salt, 64).toString('hex'); }
  static check(p, stored) { const [, salt, h] = String(stored).split('$'); if (!salt) return false; const x = crypto.scryptSync(String(p), salt, 64); const y = Buffer.from(h, 'hex'); return x.length === y.length && crypto.timingSafeEqual(x, y); }
  static strong(p) { if (String(p).length < 8) throw E('Password must be at least 8 characters.'); if (!/[A-Za-z]/.test(p) || !/\d/.test(p)) throw E('Password must contain letters and numbers.'); }
  /* ---------- users ---------- */
  users() { return this.db.prepare('SELECT id, username, name, email, role, approval_limit, companies, warehouses, totp_on, active, must_change, expires, created_at, created_by FROM users ORDER BY created_at').all(); }
  user(id) { return this.db.prepare('SELECT * FROM users WHERE id=?').get(id); }
  createUser(actor, u, licence) {
    if (!/^[A-Za-z0-9._-]{3,40}$/.test(u.username || '')) throw E('Username: 3–40 letters, numbers, dot, dash or underscore.');
    if (!D.ROLES[u.role]) throw E('Choose a role.');
    if (u.role === 'owner' && actor && actor.role !== 'owner') throw E('Only an owner can create another owner.', 403);
    if (this.db.prepare('SELECT 1 FROM users WHERE username=?').get(u.username)) throw E('That username is taken.');
    if (licence && licence.maxUsers && this.db.prepare('SELECT COUNT(*) n FROM users WHERE active=1').get().n >= licence.maxUsers) throw E('Your licence allows ' + licence.maxUsers + ' active user(s). Ask your Lekha provider to increase it.', 402);
    System.strong(u.password);
    const id = 'u_' + U.rid(8);
    this.db.prepare('INSERT INTO users(id,username,name,email,pass_hash,role,approval_limit,companies,warehouses,must_change,expires,created_at,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id, u.username, String(u.name || u.username).slice(0, 80), String(u.email || '').slice(0, 120), System.hash(u.password), u.role, u.approval_limit === '' || u.approval_limit == null ? null : U.toP(u.approval_limit), u.companies || '*', u.warehouses || '*', u.must_change ? 1 : 0, U.isDate(u.expires) ? u.expires : null, U.now(), actor ? actor.name : 'setup');
    this.audit(actor, 'create user', 'user', id, null, { username: u.username, role: u.role, approval_limit: u.approval_limit, companies: u.companies || '*' });
    return this.user(id);
  }
  updateUser(actor, id, u) {
    const before = this.user(id); if (!before) throw E('User not found', 404);
    if ((before.role === 'owner' || u.role === 'owner') && actor.role !== 'owner') throw E('Only an owner can change an owner account.', 403);
    if (actor.id === id && u.active === 0) throw E('You cannot disable your own account.');
    if (before.role === 'owner' && u.role && u.role !== 'owner' && this.db.prepare("SELECT COUNT(*) n FROM users WHERE role='owner' AND active=1").get().n <= 1) throw E('There must always be at least one active owner.');
    const f = {}; if (u.name != null) f.name = String(u.name).slice(0, 80); if (u.email != null) f.email = String(u.email).slice(0, 120); if (u.role && D.ROLES[u.role]) f.role = u.role;
    if (u.approval_limit !== undefined) f.approval_limit = u.approval_limit === '' || u.approval_limit == null ? null : U.toP(u.approval_limit);
    if (u.companies != null) f.companies = u.companies || '*'; if (u.warehouses != null) f.warehouses = u.warehouses || '*'; if (u.active != null) f.active = u.active ? 1 : 0;
    if (u.password) { System.strong(u.password); f.pass_hash = System.hash(u.password); f.must_change = u.must_change ? 1 : 0; }
    if (u.reset2fa) { f.totp_on = 0; f.totp_secret = null; }
    if (u.expires !== undefined) { if (u.expires && !U.isDate(u.expires)) throw E('Enter a valid access end date.'); f.expires = u.expires || null; }
    const keys = Object.keys(f); if (keys.length) this.db.prepare('UPDATE users SET ' + keys.map(k => k + '=?').join(',') + ' WHERE id=?').run(...keys.map(k => f[k]), id);
    if (f.active === 0 || f.pass_hash || f.role) this.db.prepare('DELETE FROM sessions WHERE user_id=?' + (actor.id === id ? ' AND id != ?' : '')).run(...(actor.id === id ? [id, actor.sid] : [id]));
    const after = this.user(id); const was = {}, now = {}; ['name', 'email', 'role', 'approval_limit', 'companies', 'warehouses', 'active', 'totp_on', 'expires'].forEach(k => { if (before[k] !== after[k]) { was[k] = before[k]; now[k] = after[k]; } }); if (f.pass_hash) now.password = 'changed';
    this.audit(actor, 'edit user', 'user', id, was, now, u.reason);
    return after;
  }
  /* ---------- sessions & login ---------- */
  login(username, password, ip, agent) {
    const u = this.db.prepare('SELECT * FROM users WHERE username=?').get(String(username || ''));
    const hist = (ok, reason, uid) => this.db.prepare('INSERT INTO login_history(at,username,user_id,ok,reason,ip,agent) VALUES(?,?,?,?,?,?,?)').run(U.now(), String(username || '').slice(0, 60), uid || null, ok ? 1 : 0, reason, ip || '', String(agent || '').slice(0, 200));
    if (!u) { hist(0, 'unknown user'); throw E('Username or password is not correct.', 401); }
    if (!u.active) { hist(0, 'disabled', u.id); throw E('This account is disabled.', 403); }
    if (u.expires && u.expires < U.today()) { hist(0, 'access expired', u.id); throw E('Your access ended on ' + u.expires + '. Ask your administrator to renew it.', 403); }
    if (u.locked_until > Date.now()) { hist(0, 'locked', u.id); throw E('Too many failed attempts. Try again after ' + new Date(u.locked_until).toLocaleTimeString() + '.', 429); }
    if (!System.check(password, u.pass_hash)) { const f = u.failed + 1; this.db.prepare('UPDATE users SET failed=?, locked_until=? WHERE id=?').run(f >= 5 ? 0 : f, f >= 5 ? Date.now() + 15 * 6e4 : 0, u.id); hist(0, f >= 5 ? 'wrong password – locked 15 min' : 'wrong password', u.id); throw E('Username or password is not correct.', 401); }
    this.db.prepare('UPDATE users SET failed=0, locked_until=0 WHERE id=?').run(u.id);
    const tok = U.rid(32); const t = Date.now();
    this.db.prepare('INSERT INTO sessions(id,user_id,created_at,last_seen,expires_at,ip,agent,pending_2fa) VALUES(?,?,?,?,?,?,?,?)').run(U.sha(tok), u.id, t, t, t + 12 * 36e5, ip || '', String(agent || '').slice(0, 200), u.totp_on ? 1 : 0);
    if (!u.totp_on) hist(1, 'password', u.id);
    return { token: tok, need2fa: !!u.totp_on, mustChange: !!u.must_change };
  }
  verify2fa(tok, code, ip, agent) {
    const s = this.db.prepare('SELECT * FROM sessions WHERE id=?').get(U.sha(tok)); if (!s || !s.pending_2fa) throw E('Sign in again.', 401); const u = this.user(s.user_id);
    const ok = totpCheck(u.totp_secret, code);
    this.db.prepare('INSERT INTO login_history(at,username,user_id,ok,reason,ip,agent) VALUES(?,?,?,?,?,?,?)').run(U.now(), u.username, u.id, ok ? 1 : 0, ok ? 'password + 2FA' : 'wrong 2FA code', ip || '', String(agent || '').slice(0, 200));
    if (!ok) { const f = u.failed + 1; this.db.prepare('UPDATE users SET failed=?, locked_until=? WHERE id=?').run(f >= 5 ? 0 : f, f >= 5 ? Date.now() + 15 * 6e4 : 0, u.id); if (f >= 5) this.db.prepare('DELETE FROM sessions WHERE id=?').run(s.id); throw E('The code is not correct.', 401); }
    this.db.prepare('UPDATE sessions SET pending_2fa=0 WHERE id=?').run(s.id); this.db.prepare('UPDATE users SET failed=0 WHERE id=?').run(u.id);
  }
  session(tok) {
    if (!tok) return null; const s = this.db.prepare('SELECT * FROM sessions WHERE id=?').get(U.sha(tok)); if (!s) return null; const t = Date.now();
    if (s.expires_at < t || t - s.last_seen > 8 * 36e5) { this.db.prepare('DELETE FROM sessions WHERE id=?').run(s.id); return null; }
    if (t - s.last_seen > 6e4) this.db.prepare('UPDATE sessions SET last_seen=? WHERE id=?').run(t, s.id);
    const u = this.user(s.user_id); if (!u || !u.active || (u.expires && u.expires < U.today())) return null;
    return { s, u };
  }
  logout(tok) { if (tok) this.db.prepare('DELETE FROM sessions WHERE id=?').run(U.sha(tok)); }
}
/* ---------- TOTP (RFC 6238), works offline with any authenticator app ---------- */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function b32enc(buf) { let bits = '', out = ''; for (const b of buf) bits += b.toString(2).padStart(8, '0'); for (let i = 0; i < bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)]; return out; }
function b32dec(s) { let bits = ''; for (const c of String(s).replace(/=+$/, '').toUpperCase()) { const v = B32.indexOf(c); if (v < 0) continue; bits += v.toString(2).padStart(5, '0'); } const out = []; for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2)); return Buffer.from(out); }
function totp(secret, t) { const c = Buffer.alloc(8); c.writeBigUInt64BE(BigInt(Math.floor((t || Date.now()) / 30000))); const h = crypto.createHmac('sha1', b32dec(secret)).update(c).digest(); const o = h[h.length - 1] & 15; return String(((h.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, '0'); }
function totpCheck(secret, code) { if (!secret) return false; code = String(code || '').replace(/\s/g, ''); const t = Date.now(); return [-1, 0, 1].some(k => totp(secret, t + k * 30000) === code); }
function newTotpSecret() { return b32enc(crypto.randomBytes(20)); }
module.exports = { System, totp, totpCheck, newTotpSecret };
