'use strict';
const crypto = require('crypto');
const BS = require('./bs');
/* money: integers in paisa */
const toP = v => { if (v === '' || v == null) return 0; const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, '')); if (!isFinite(n)) throw new Error('Invalid amount: ' + v); return Math.round(n * 100); };
const fromP = p => (p || 0) / 100;
const roundP = x => Math.round(x);
const qty = v => { const n = Number(v || 0); if (!isFinite(n)) throw new Error('Invalid quantity'); return Math.round(n * 10000) / 10000; };
const now = () => new Date().toISOString();
const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const daysBetween = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 864e5);
const isDate = s => /^\d{4}-\d\d-\d\d$/.test(s || '') && !isNaN(new Date(s + 'T00:00:00Z'));
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const rid = (n = 12) => crypto.randomBytes(n).toString('base64url');
/* Nepali fiscal year: Shrawan 1 to end of Asar */
function fyOf(date) {
  const b = BS.adToBs(date); if (!b) throw new Error('Date outside supported calendar (2000–2090 BS): ' + date);
  const y = b.m >= 4 ? b.y : b.y - 1; const start = BS.bsToAd(y, 4, 1), next = BS.bsToAd(y + 1, 4, 1);
  return { y, start, end: addDays(next, -1), name: y + '/' + String((y + 1) % 100).padStart(2, '0') };
}
function bsMonths(fy) { const out = []; for (let i = 0; i < 12; i++) { let y = fy.y, m = 4 + i; if (m > 12) { m -= 12; y++; } const s = BS.bsToAd(y, m, 1); const ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1; out.push({ name: BS.MONTHS[m - 1] + ' ' + y, start: s, end: addDays(BS.bsToAd(ny, nm, 1), -1) }); } return out; }
class AppError extends Error { constructor(msg, status, extra) { super(msg); this.status = status || 400; this.extra = extra; } }
module.exports = { toP, fromP, roundP, qty, now, today, addDays, daysBetween, isDate, sha, rid, fyOf, bsMonths, BS, AppError };
