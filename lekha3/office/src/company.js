'use strict';
/* A company file: one SQLite database per company, kept on the office PC */
const Database = require('better-sqlite3');
const { COMPANY, TRIGGERS } = require('./schema');
const D = require('./defaults');
const U = require('./util');

const DEFAULT_SETTINGS = {
  name: 'My Company Pvt. Ltd.', pan: '', vatReg: true, address: '', phone: '', email: '', website: '', currency: 'NPR', dateMode: 'BS',
  allowNegativeStock: false, allowSelfApproval: false, requireNarrationJNL: true, maxRounding: 100, futureDays: 0,
  approval: Object.fromEntries(Object.keys(D.DOC_TYPES).map(t => [t, { mode: 'none', amount: 0 }])),
  vat: { defaultSales: 'VAT13', defaultPurch: 'VAT13', inclusive: false, autoRound: false, period: 'monthly', claimOnlyRegistered: true },
  tpl: { title: 'TAX INVOICE', titleNonVat: 'INVOICE', paper: 'A4', color: '#2a0f35', logo: '', showDisc: true, showUnit: true, showCode: false, showWords: true, showBank: true, bank: '', terms: 'Goods once sold are not returnable.', footer: 'Thank you for your business.', sign: 'Authorised signatory', copies: 'Original – Buyer', dateBoth: true, fontSize: 13 },
  policies: { revenue: 'Revenue from the sale of goods is recognised when control passes to the customer, normally on delivery. Revenue from services is recognised as the service is performed. Revenue is measured net of VAT and discounts (IFRS 15).', inventory: 'Inventories are measured at the lower of cost and net realisable value. Cost is determined on the weighted average basis and includes purchase price, non-recoverable taxes, transport and other costs directly attributable to bringing inventories to their present location (IAS 2).', ppe: 'Property, plant and equipment are stated at cost less accumulated depreciation and impairment. Depreciation is charged from the date an asset is available for use, on the straight-line or reducing-balance method over its useful life (IAS 16).', financial: 'Trade receivables are measured at amortised cost less an allowance for expected credit losses using the simplified approach (IFRS 9). Borrowings are measured at amortised cost.' }
};
const deep = (a, b) => { const o = Array.isArray(a) ? a.slice() : Object.assign({}, a); for (const k in b) o[k] = (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && a && typeof a[k] === 'object') ? deep(a[k], b[k]) : b[k]; return o; };

class Company {
  constructor(file, id) {
    this.id = id; this.file = file;
    this.db = new Database(file); this.db.pragma('journal_mode = WAL'); this.db.pragma('foreign_keys = ON'); this.db.pragma('synchronous = FULL');
    this.db.exec(COMPANY); this.db.exec(TRIGGERS);
    this._sys = null;
  }
  close() { this.db.close(); }
  /* ---------- settings ---------- */
  meta(k, v) { if (v === undefined) { const r = this.db.prepare('SELECT value FROM meta WHERE key=?').get(k); return r ? JSON.parse(r.value) : null; } this.db.prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, JSON.stringify(v)); }
  settings() { return deep(DEFAULT_SETTINGS, this.meta('settings') || {}); }
  saveSettings(s) { this.meta('settings', s); }
  /* ---------- seed a new company ---------- */
  seed(opts, user) {
    const t = U.now(); const db = this.db;
    db.transaction(() => {
      this.saveSettings(deep(DEFAULT_SETTINGS, opts || {}));
      const ia = db.prepare('INSERT INTO accounts(code,name,cls,sys,control,bank,created_at) VALUES(?,?,?,?,?,?,?)');
      D.COA.forEach(([code, name, cls, sys, ctrl, bank]) => ia.run(code, name, cls, sys || null, ctrl || '', bank ? 1 : 0, t));
      D.TAX_CODES.forEach(([c, n, k, r]) => { db.prepare('INSERT INTO tax_codes(code,name,kind) VALUES(?,?,?)').run(c, n, k); db.prepare('INSERT INTO tax_rates(code,rate,eff_from) VALUES(?,?,?)').run(c, r, '2000-01-01'); });
      D.TDS_CODES.forEach(([c, n, s, nat, r, th]) => { db.prepare('INSERT INTO tds_codes(code,name,section,nature,threshold) VALUES(?,?,?,?,?)').run(c, n, s, nat, th); db.prepare('INSERT INTO tds_rates(code,rate,eff_from) VALUES(?,?,?)').run(c, r, '2000-01-01'); });
      db.prepare('INSERT INTO warehouses(name) VALUES(?)').run('Main Store');
      Object.entries(D.DOC_TYPES).forEach(([k, v]) => db.prepare('INSERT INTO numbering(type,prefix,next,pad,freeze) VALUES(?,?,1,4,?)').run(k, v.pre, v.freeze ? 1 : 0));
      this.ensureFY(U.today());
      this.audit(user, 'create', 'company', this.id, null, null, { name: (opts || {}).name }, 'Company created');
    })();
  }
  /* ---------- lookups ---------- */
  sys(role) { if (!this._sys) { this._sys = {}; this.db.prepare('SELECT id, sys FROM accounts WHERE sys IS NOT NULL').all().forEach(r => this._sys[r.sys] = r.id); } const id = this._sys[role]; if (!id) throw new U.AppError('System account ' + role + ' is missing.'); return id; }
  resetCache() { this._sys = null; }
  account(id) { return this.db.prepare('SELECT * FROM accounts WHERE id=?').get(id); }
  /* ---------- fiscal years and periods ---------- */
  ensureFY(date) {
    const fy = U.fyOf(date); let row = this.db.prepare('SELECT * FROM fiscal_years WHERE name=?').get(fy.name);
    if (!row) {
      const id = this.db.prepare('INSERT INTO fiscal_years(name,start,end) VALUES(?,?,?)').run(fy.name, fy.start, fy.end).lastInsertRowid;
      U.bsMonths(fy).forEach(m => this.db.prepare('INSERT INTO periods(fy_id,name,start,end) VALUES(?,?,?,?)').run(id, m.name, m.start, m.end));
      row = this.db.prepare('SELECT * FROM fiscal_years WHERE id=?').get(id);
    }
    return row;
  }
  periodFor(date, create = true) {
    let p = this.db.prepare('SELECT * FROM periods WHERE ? BETWEEN start AND end').get(date);
    if (!p && create) { this.ensureFY(date); p = this.db.prepare('SELECT * FROM periods WHERE ? BETWEEN start AND end').get(date); }
    return p;
  }
  /* ---------- numbering ---------- */
  peekNumber(type) { const n = this.db.prepare('SELECT * FROM numbering WHERE type=?').get(type); let k = n.next; let no; do { no = n.prefix + String(k).padStart(n.pad, '0'); k++; } while (this.db.prepare('SELECT 1 FROM documents WHERE type=? AND number=?').get(type, no)); return no; }
  takeNumber(type) { const no = this.peekNumber(type); const n = this.db.prepare('SELECT * FROM numbering WHERE type=?').get(type); const k = +no.slice(n.prefix.length); this.db.prepare('UPDATE numbering SET next=? WHERE type=?').run(Math.max(n.next, k + 1), type); return no; }
  /* ---------- audit trail (append-only, hash-chained) ---------- */
  audit(user, action, entity, entityId, docNo, before, after, reason, approval, source) {
    const last = this.db.prepare('SELECT hash FROM audit_log ORDER BY seq DESC LIMIT 1').get();
    const prev = last ? last.hash : 'GENESIS';
    const rec = [U.now(), user ? user.id : 'system', user ? user.name : 'System', action, entity, entityId == null ? null : String(entityId), docNo || null, before == null ? null : JSON.stringify(before), after == null ? null : JSON.stringify(after), reason || null, approval || null, source || (user && user.source) || null];
    const hash = U.sha(prev + JSON.stringify(rec));
    this.db.prepare('INSERT INTO audit_log(at,user_id,user_name,action,entity,entity_id,doc_no,before,after,reason,approval,source,prev_hash,hash) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(...rec, prev, hash);
  }
  verifyAudit() {
    let prev = 'GENESIS', n = 0;
    for (const r of this.db.prepare('SELECT * FROM audit_log ORDER BY seq').iterate()) {
      const rec = [r.at, r.user_id, r.user_name, r.action, r.entity, r.entity_id, r.doc_no, r.before, r.after, r.reason, r.approval, r.source];
      if (r.prev_hash !== prev || U.sha(prev + JSON.stringify(rec)) !== r.hash) return { ok: false, at: r.seq, n };
      prev = r.hash; n++;
    }
    return { ok: true, n };
  }
}
module.exports = { Company, DEFAULT_SETTINGS, deep };
