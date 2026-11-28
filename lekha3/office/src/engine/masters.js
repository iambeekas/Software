'use strict';
/* Master data with validation and before/after audit */
const U = require('../util');
const D = require('../defaults');
const { need } = require('./service');
const E = (m, s) => new U.AppError(m, s || 400);
const P = v => U.toP(v);
const S = (v, n) => String(v == null ? '' : v).trim().slice(0, n || 200);
const B = v => v === true || v === 1 || v === '1' || v === 'true' ? 1 : 0;

const DEF = {
  parties: { perm: 'masters.parties', label: 'party', fields: r => ({ code: S(r.code, 30) || null, name: S(r.name, 150), kind: ['customer', 'supplier', 'both'].includes(r.kind) ? r.kind : 'customer', pan: S(r.pan, 9), vat_reg: B(r.vat_reg), address: S(r.address), phone: S(r.phone, 40), email: S(r.email, 120), terms: Math.max(0, +r.terms || 0), credit_limit: P(r.credit_limit), tds_code: S(r.tds_code, 20), related: B(r.related), active: r.active === undefined ? 1 : B(r.active) }),
    check: (co, f, id) => { if (!f.name) throw E('Enter the name.'); if (f.pan && !/^\d{9}$/.test(f.pan)) throw E('PAN must be 9 digits.'); if (f.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email)) throw E('Enter a valid email.'); if (f.tds_code && !co.db.prepare('SELECT 1 FROM tds_codes WHERE code=?').get(f.tds_code)) throw E('Unknown TDS code.'); if (co.db.prepare('SELECT 1 FROM parties WHERE name=? COLLATE NOCASE AND id != ?').get(f.name, id || 0)) throw E('A party with this name already exists.'); } },
  items: { perm: 'masters.items', label: 'item', fields: r => ({ code: S(r.code, 40) || null, name: S(r.name, 150), type: r.type === 'service' ? 'service' : 'stock', grp: S(r.grp, 60) || 'General', unit: S(r.unit, 20) || 'pcs', alt_unit: S(r.alt_unit, 20), conv: Math.max(0, +r.conv || 0), sales_price: P(r.sales_price), purchase_price: P(r.purchase_price), sales_acc: r.sales_acc ? +r.sales_acc : null, purchase_acc: r.purchase_acc ? +r.purchase_acc : null, tax_code: S(r.tax_code, 20), barcode: S(r.barcode, 60) || null, reorder: Math.max(0, +r.reorder || 0), hs: S(r.hs, 20), active: r.active === undefined ? 1 : B(r.active) }),
    check: (co, f, id) => { if (!f.name) throw E('Enter the item name.'); if (f.alt_unit && !(f.conv > 0)) throw E('Enter how many main units are in one alternate unit.'); if (id) { const o = co.db.prepare('SELECT type FROM items WHERE id=?').get(id); if (o && o.type !== f.type && co.db.prepare('SELECT 1 FROM journal_lines WHERE item_id=? LIMIT 1').get(id)) throw E('The item has transactions, so stock/service cannot be changed.'); } if (f.code && co.db.prepare('SELECT 1 FROM items WHERE code=? AND id != ?').get(f.code, id || 0)) throw E('Item code already used.'); if (f.barcode && co.db.prepare('SELECT 1 FROM items WHERE barcode=? AND id != ?').get(f.barcode, id || 0)) throw E('Barcode already used.'); } },
  warehouses: { perm: 'masters.items', label: 'warehouse', fields: r => ({ name: S(r.name, 80), active: r.active === undefined ? 1 : B(r.active) }), check: (co, f, id) => { if (!f.name) throw E('Enter the warehouse name.'); if (id && !f.active && co.db.prepare('SELECT ABS(SUM(qty)) q FROM stock_ledger WHERE wh_id=?').get(id).q > 1e-9) throw E('This warehouse still holds stock.'); } },
  accounts: { perm: 'masters.accounts', label: 'account', fields: r => ({ code: S(r.code, 20), name: S(r.name, 150), cls: D.CLASSES[r.cls] ? r.cls : 'exp-admin', grp: S(r.grp, 60), bank: B(r.bank), bank_no: S(r.bank_no, 40), active: r.active === undefined ? 1 : B(r.active), control: r.cls === 'nca-ppe' || r.cls === 'nca-intangible' ? 'FA' : '' }),
    check: (co, f, id) => { if (!f.code || !f.name) throw E('Code and name are required.'); if (f.bank && f.cls !== 'ca-cash') throw E('Bank and cash accounts must be on the "Cash and cash equivalents" line.'); if (co.db.prepare('SELECT 1 FROM accounts WHERE code=? AND id != ?').get(f.code, id || 0)) throw E('Account code already used.');
      if (id) { const o = co.db.prepare('SELECT * FROM accounts WHERE id=?').get(id); if (o.sys) { f.cls = o.cls; f.control = o.control; f.bank = o.bank; } if (o.control === 'FADEP') f.control = 'FADEP'; if (o.cls !== f.cls && co.db.prepare('SELECT 1 FROM journal_lines WHERE account_id=? LIMIT 1').get(id)) throw E('This account has postings, so its statement line cannot be changed. Create a new account and transfer the balance with a journal.'); } } },
  fixed_assets: { perm: 'masters.assets', label: 'fixed asset', fields: r => ({ tag: S(r.tag, 30) || null, name: S(r.name, 150), cost_acc: +r.cost_acc, in_use: r.in_use, method: r.method === 'WDV' ? 'WDV' : 'SLM', life: Math.max(0, +r.life || 0), rate: Math.max(0, +r.rate || 0), residual: P(r.residual), location: S(r.location, 80), notes: S(r.notes, 500) }),
    check: (co, f) => { if (!f.name) throw E('Enter the asset name.'); const a = co.db.prepare('SELECT * FROM accounts WHERE id=?').get(f.cost_acc); if (!a || a.control !== 'FA') throw E('Choose a property, plant and equipment account.'); if (!U.isDate(f.in_use)) throw E('Enter the date the asset is ready for use.'); if (f.method === 'SLM' && !(f.life > 0)) throw E('Enter the useful life in years.'); if (f.method === 'WDV' && !(f.rate > 0 && f.rate < 100)) throw E('Enter the depreciation rate.'); } }
};
function list(co, kind) { const d = DEF[kind]; if (!d) throw E('Unknown list'); return co.db.prepare('SELECT * FROM ' + kind + ' ORDER BY ' + (kind === 'accounts' ? 'code' : kind === 'warehouses' ? 'id' : 'name')).all(); }
function upsert(co, user, kind, rec, reason) {
  const d = DEF[kind]; if (!d) throw E('Unknown list'); need(user, d.perm);
  const f = d.fields(rec); const id = rec.id ? +rec.id : null; d.check(co, f, id);
  return co.db.transaction(() => {
    if (id) {
      const before = co.db.prepare('SELECT * FROM ' + kind + ' WHERE id=?').get(id); if (!before) throw E('Not found', 404);
      const keys = Object.keys(f); co.db.prepare('UPDATE ' + kind + ' SET ' + keys.map(k => k + '=?').join(',') + ' WHERE id=?').run(...keys.map(k => f[k]), id);
      const after = co.db.prepare('SELECT * FROM ' + kind + ' WHERE id=?').get(id); const diff = {}, was = {}; keys.forEach(k => { if (before[k] !== after[k]) { was[k] = before[k]; diff[k] = after[k]; } });
      if (Object.keys(diff).length) co.audit(user, 'edit ' + d.label, kind, id, after.name || after.code, was, diff, reason);
      if (kind === 'accounts') co.resetCache(); return after;
    }
    const keys = Object.keys(f); if (kind !== 'warehouses' && kind !== 'fixed_assets' && kind !== 'accounts') { keys.push('created_at'); f.created_at = U.now(); } if (kind === 'accounts' || kind === 'fixed_assets') { keys.push('created_at'); f.created_at = U.now(); }
    const nid = co.db.prepare('INSERT INTO ' + kind + '(' + keys.join(',') + ') VALUES(' + keys.map(() => '?').join(',') + ')').run(...keys.map(k => f[k])).lastInsertRowid;
    co.audit(user, 'create ' + d.label, kind, nid, f.name || f.code, null, f, reason); if (kind === 'accounts') co.resetCache();
    return co.db.prepare('SELECT * FROM ' + kind + ' WHERE id=?').get(nid);
  })();
}
function remove(co, user, kind, id) {
  const d = DEF[kind]; need(user, d.perm); const db = co.db;
  const used = { parties: ['SELECT 1 FROM documents WHERE party_id=? LIMIT 1', 'SELECT 1 FROM journal_lines WHERE party_id=? LIMIT 1'], items: ['SELECT 1 FROM journal_lines WHERE item_id=? LIMIT 1', 'SELECT 1 FROM stock_ledger WHERE item_id=? LIMIT 1'], accounts: ['SELECT 1 FROM journal_lines WHERE account_id=? LIMIT 1', 'SELECT 1 FROM items WHERE sales_acc=? OR purchase_acc=? LIMIT 1'], warehouses: ['SELECT 1 FROM stock_ledger WHERE wh_id=? LIMIT 1'], fixed_assets: ['SELECT 1 FROM asset_ledger WHERE asset_id=? LIMIT 1'] }[kind];
  if (used.some(q => db.prepare(q).get(...Array((q.match(/\?/g) || []).length).fill(+id)))) throw E('This ' + d.label + ' is used in transactions. Mark it inactive instead.');
  const before = db.prepare('SELECT * FROM ' + kind + ' WHERE id=?').get(+id); if (!before) throw E('Not found', 404); if (kind === 'accounts' && before.sys) throw E('System accounts cannot be deleted.');
  db.transaction(() => { db.prepare('DELETE FROM ' + kind + ' WHERE id=?').run(+id); co.audit(user, 'delete ' + d.label, kind, id, before.name || before.code, before, null); })();
  if (kind === 'accounts') co.resetCache(); return { ok: true };
}
/* tax codes and TDS codes with effective-dated rates */
function setTaxRate(co, user, kind, code, rate, effFrom, name, extra) {
  need(user, 'masters.accounts'); const db = co.db; if (!U.isDate(effFrom)) throw E('Enter the date the rate takes effect.'); if (!(+rate >= 0 && +rate <= 100)) throw E('Rate must be between 0 and 100.');
  const T = kind === 'tds' ? 'tds' : 'tax';
  const lastPosted = db.prepare('SELECT MAX(date) d FROM journals').get().d;
  if (lastPosted && effFrom <= lastPosted && db.prepare('SELECT 1 FROM ' + T + '_codes WHERE code=?').get(code)) throw E('A new rate can only start after the last posted entry (' + lastPosted + '), so that posted documents keep the rate they were calculated with.');
  return db.transaction(() => {
    const ex = db.prepare('SELECT * FROM ' + T + '_codes WHERE code=?').get(code);
    if (!ex) { if (T === 'tax') db.prepare('INSERT INTO tax_codes(code,name,kind) VALUES(?,?,?)').run(code, name || code, (extra && extra.kind) || 'standard'); else db.prepare('INSERT INTO tds_codes(code,name,section,nature,threshold) VALUES(?,?,?,?,?)').run(code, name || code, (extra && extra.section) || '', (extra && extra.nature) || 'Adjustable', U.toP((extra && extra.threshold) || 0)); }
    else if (name || extra) { if (T === 'tax') db.prepare('UPDATE tax_codes SET name=COALESCE(?,name) WHERE code=?').run(name || null, code); else db.prepare('UPDATE tds_codes SET name=COALESCE(?,name), section=COALESCE(?,section), nature=COALESCE(?,nature), threshold=COALESCE(?,threshold) WHERE code=?').run(name || null, extra && extra.section != null ? extra.section : null, extra && extra.nature || null, extra && extra.threshold != null ? U.toP(extra.threshold) : null, code); }
    const cur = db.prepare('SELECT rate FROM ' + T + '_rates WHERE code=? AND eff_from<=? ORDER BY eff_from DESC LIMIT 1').get(code, effFrom);
    if (!cur || cur.rate !== +rate) db.prepare('INSERT INTO ' + T + '_rates(code,rate,eff_from) VALUES(?,?,?) ON CONFLICT(code,eff_from) DO UPDATE SET rate=excluded.rate').run(code, +rate, effFrom);
    co.audit(user, 'set ' + (T === 'tds' ? 'TDS' : 'VAT') + ' rate', T + '_code', code, code, cur ? { rate: cur.rate } : null, { rate: +rate, from: effFrom, name, extra });
    return { ok: true };
  })();
}
module.exports = { list, upsert, remove, setTaxRate, DEF };
