'use strict';
/*
 * Licence client. The licence is a small JSON document signed (Ed25519) by the provider's
 * licence server. It is verified offline with the public key built into this program.
 * The office checks in whenever it is online; it keeps working for `graceDays` without contact.
 * Accounting data is never sent to the licence server.
 */
const crypto = require('crypto'); const os = require('os');
const U = require('./util');
const PUB = require('./licence-key');
const DEFAULT_SERVER = process.env.LICENCE_SERVER || 'http://localhost:4100';

function verify(lic) {
  if (!lic || !lic.payload || !lic.sig) return null;
  try { if (!crypto.verify(null, Buffer.from(lic.payload), crypto.createPublicKey(PUB), Buffer.from(lic.sig, 'base64'))) return null; return JSON.parse(lic.payload); } catch (e) { return null; }
}
function iid(sys) { let id = sys.get('iid'); if (!id) { id = 'ins_' + U.rid(12); sys.set('iid', id); } return id; }
function state(sys) {
  if (process.env.LEKHA_DEV_LICENCE === '1') return { mode: 'ok', dev: true, maxCompanies: 99, maxUsers: 99, holder: 'Development', expires: null, msg: 'Development licence' };
  const lic = sys.get('licence'); const p = verify(lic);
  if (!p) return { mode: 'none', msg: 'This installation is not activated.' };
  if (p.iid !== iid(sys)) return { mode: 'none', msg: 'The licence belongs to another installation. Activate again.' };
  const t = U.today(); const grace = p.graceDays || 15; const last = (lic.lastCheck || p.issued || '').slice(0, 10);
  const base = { holder: p.name, email: p.email, plan: p.plan, expires: p.expires, maxCompanies: p.maxCompanies, maxUsers: p.maxUsers, lastCheck: lic.lastCheck, server: lic.server, graceDays: grace, lastError: lic.lastError || null };
  if (lic.revoked) return Object.assign(base, { mode: 'readonly', reason: 'revoked', msg: lic.revoked + ' Data can be viewed and exported but not changed.' });
  if (p.status === 'blocked') return Object.assign(base, { mode: 'readonly', reason: 'blocked', msg: 'This licence has been suspended by your provider. Data can be viewed and exported but not changed.' });
  if (p.status === 'pending') return Object.assign(base, { mode: 'readonly', reason: 'pending', msg: 'Your licence is waiting for approval by your provider.' });
  if (p.expires && p.expires < t) return Object.assign(base, { mode: 'readonly', reason: 'expired', msg: 'Your licence expired on ' + p.expires + '. Renew it to continue entering transactions. All data can still be viewed and exported.' });
  if (last && U.daysBetween(last, t) > grace) return Object.assign(base, { mode: 'readonly', reason: 'offline', msg: 'Lekha has not reached the licence server for more than ' + grace + ' days. Connect to the internet and press "Check licence now".' });
  const left = last ? grace - U.daysBetween(last, t) : grace; const soon = p.expires ? U.daysBetween(t, p.expires) : null;
  return Object.assign(base, { mode: 'ok', graceLeft: left, expiresIn: soon, msg: soon != null && soon <= 15 ? 'Licence expires in ' + soon + ' day(s).' : '' });
}
async function call(server, path, body) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 15000);
  try { const r = await fetch(server.replace(/\/$/, '') + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new U.AppError(j.error || ('Licence server error ' + r.status), r.status === 401 || r.status === 403 ? 403 : 502); return j; }
  catch (e) { if (e instanceof U.AppError) throw e; throw new U.AppError('Cannot reach the licence server at ' + server + '. Check the internet connection.', 503); }
  finally { clearTimeout(t); }
}
function device() { return os.hostname() + ' (' + os.platform() + ')'; }
async function activateStart(sys, server, email, name) { server = server || DEFAULT_SERVER; sys.set('licence_pending', { server, email }); return call(server, '/api/activate/start', { email, name, iid: iid(sys), device: device() }); }
async function activateVerify(sys, code) {
  const p = sys.get('licence_pending'); if (!p) throw new U.AppError('Start activation first.');
  const r = await call(p.server, '/api/activate/verify', { email: p.email, code, iid: iid(sys), device: device() });
  store(sys, p.server, r.licence); return state(sys);
}
function store(sys, server, lic) { if (!verify(lic)) throw new U.AppError('The licence server sent an invalid licence. Check that this program matches your provider.', 502); sys.set('licence', { payload: lic.payload, sig: lic.sig, server, lastCheck: U.now(), lastError: null }); }
async function refresh(sys) {
  const lic = sys.get('licence'); if (!lic || !lic.server || process.env.LEKHA_DEV_LICENCE === '1') return state(sys);
  try { const r = await call(lic.server, '/api/licence/refresh', { iid: iid(sys), payload: lic.payload, sig: lic.sig, device: device() }); store(sys, lic.server, r.licence); }
  catch (e) { const cur = sys.get('licence'); cur.lastError = e.message + ' (' + U.now().slice(0, 16).replace('T', ' ') + ')'; sys.set('licence', cur); if (e.status === 403) { cur.revoked = e.message; sys.set('licence', cur); } }
  return state(sys);
}
module.exports = { state, activateStart, activateVerify, refresh, verify, iid, DEFAULT_SERVER };
