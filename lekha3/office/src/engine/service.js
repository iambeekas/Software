'use strict';
/* Document lifecycle: draft → submitted → approved → posted → reversed / voided */
const U = require('../util');
const D = require('../defaults');
const { validate } = require('./validate');
const P = require('./posting');
const INV = require('./invariants');
const { Ctx, computeDoc } = require('./calc');
const E = (m, s, x) => new U.AppError(m, s || 400, x);

const can = (user, perm) => user.perms.has(perm);
const need = (user, perm) => { if (!can(user, perm)) throw E('You do not have permission: ' + (D.PERMS[perm] || perm) + '.', 403); };
function load(co, id) { const d = co.db.prepare('SELECT * FROM documents WHERE id=?').get(+id); if (!d) throw E('Document not found', 404); d.data = JSON.parse(d.data); return d; }
function pub(co, d) { if (!d) return d; const o = Object.assign({}, d); if (typeof o.data === 'string') o.data = JSON.parse(o.data); o.approvals = co.db.prepare('SELECT action, user_name, comment, amount, at FROM approvals WHERE doc_id=? ORDER BY id').all(d.id); if (d.journal_id) o.journal = co.db.prepare('SELECT jno, date FROM journals WHERE id=?').get(d.journal_id); if (d.reversal_jid) o.reversal = co.db.prepare('SELECT jno, date FROM journals WHERE id=?').get(d.reversal_jid); return o; }
function clean(payload) {
  const t = payload.type; if (!D.DOC_TYPES[t]) throw E('Unknown document type');
  const data = Object.assign({}, payload.data || {}); if (Array.isArray(data.lines)) data.lines = data.lines.filter(l => l && (l.item || l.acc || +l.rate || +l.dr || +l.cr || l.desc || +l.qty || +l.nrv));
  return { type: t, date: payload.date, party_id: payload.party_id ? +payload.party_id : null, ref: String(payload.ref || '').slice(0, 80), narration: String(payload.narration || '').slice(0, 1000), data };
}
function whAllowed(user, doc) { if (!user.warehouses || user.warehouses === '*') return; const ok = user.warehouses.split(',').map(Number); const used = []; (doc.data.lines || []).forEach(l => l.wh && used.push(+l.wh)); ['from', 'to', 'wh'].forEach(k => doc.data[k] && ['STR'].includes(doc.type) && used.push(+doc.data[k])); if (used.some(w => !ok.includes(w))) throw E('You are not allowed to use one of these warehouses.', 403); }
function approvalNeeded(co, doc, total) { const pol = (co.settings().approval || {})[doc.type] || { mode: 'none' }; if (pol.mode === 'always') return true; if (pol.mode === 'above') return total > U.toP(pol.amount || 0); return false; }

/* ---------- preview (dry run) ---------- */
function preview(co, user, payload) {
  const doc = Object.assign({ id: payload.id || 0, number: payload.number || '(new)', status: 'draft' }, clean(payload));
  const v = validate(co, doc); let built = { lines: [], stock: [], errors: [] };
  if (!v.errors.length) { try { built = P.build(co, doc); } catch (e) { built.errors = [e.message]; } }
  const names = {}; co.db.prepare('SELECT id, code, name FROM accounts').all().forEach(a => names[a.id] = a.code + ' · ' + a.name);
  const ctx = new Ctx(co); const T = computeDoc(ctx, doc);
  return { totals: T, errors: v.errors.concat((built.errors || []).map(m => ({ code: 'POST', msg: m }))), warnings: v.warnings, lines: built.lines.map(l => ({ account: names[l.acc] || '?', dr: l.dr, cr: l.cr, memo: l.memo })), stock: built.stock.map(s => ({ item: (ctx.item(s.item) || {}).name, qty: s.qty, value: s.value, kind: s.kind })), approval: approvalNeeded(co, doc, T.total) };
}
/* ---------- save draft ---------- */
function save(co, user, payload) {
  const db = co.db; const c = clean(payload); need(user, 'doc.create.' + c.type);
  if (!U.isDate(c.date)) throw E('Enter a valid date.');
  const T = computeDoc(new Ctx(co), c);
  return db.transaction(() => {
    if (payload.id) {
      const d = load(co, payload.id); if (!['draft'].includes(d.status)) throw E('Only drafts can be edited. This document is ' + d.status + '.');
      if (payload.version && +payload.version !== d.version) throw E('Someone else changed this draft. Reopen it to see the latest version.', 409);
      whAllowed(user, Object.assign({}, d, c));
      db.prepare('UPDATE documents SET date=?, party_id=?, ref=?, narration=?, data=?, total=?, link_doc=?, updated_by=?, updated_at=?, version=version+1 WHERE id=?').run(c.date, c.party_id, c.ref, c.narration, JSON.stringify(c.data), T.total, c.data.against ? +c.data.against : null, user.name, U.now(), d.id);
      co.audit(user, 'edit draft', 'document', d.id, d.number, { date: d.date, total: d.total, party: d.party_id }, { date: c.date, total: T.total, party: c.party_id }, payload.reason || null);
      return pub(co, load(co, d.id));
    }
    const frozen = db.prepare('SELECT freeze FROM numbering WHERE type=?').get(c.type).freeze;
    const number = frozen ? null : (payload.number && !db.prepare('SELECT 1 FROM documents WHERE type=? AND number=?').get(c.type, payload.number) ? payload.number : co.takeNumber(c.type));
    const id = db.prepare('INSERT INTO documents(type,number,date,status,party_id,ref,narration,data,total,link_doc,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(c.type, number, c.date, 'draft', c.party_id, c.ref, c.narration, JSON.stringify(c.data), T.total, c.data.against ? +c.data.against : null, user.name, U.now()).lastInsertRowid;
    whAllowed(user, Object.assign({ id }, c));
    co.audit(user, 'create draft', 'document', id, number, null, { type: c.type, date: c.date, total: T.total, party: c.party_id });
    return pub(co, load(co, id));
  })();
}
function deleteDraft(co, user, id, reason) {
  const d = load(co, id); need(user, 'doc.create.' + d.type); if (!['draft', 'submitted'].includes(d.status)) throw E('Only drafts can be deleted. Posted documents are reversed or voided.');
  return co.db.transaction(() => {
    co.audit(user, 'discard draft', 'document', d.id, d.number, { type: d.type, date: d.date, total: d.total, status: d.status }, null, reason || null);
    const hist = co.db.prepare('SELECT COUNT(*) n FROM approvals WHERE doc_id=?').get(d.id).n;
    if (hist) { co.db.prepare("UPDATE documents SET status='draft', closed_reason='discarded' WHERE id=?").run(d.id); return { discarded: true }; }
    co.db.prepare('DELETE FROM documents WHERE id=?').run(d.id); return { deleted: true };
  })();
}
/* ---------- submit / approve / reject / post ---------- */
function submit(co, user, id, comment) {
  const d = load(co, id); need(user, 'doc.create.' + d.type); if (d.status !== 'draft') throw E('Only drafts can be submitted.');
  const v = validate(co, d); if (v.errors.length) throw E(v.errors.map(e => e.msg).join(' '), 422, { errors: v.errors, warnings: v.warnings });
  const built = P.build(co, d); if (built.errors.length) throw E(built.errors.join(' '), 422);
  const needs = approvalNeeded(co, d, d.total);
  if (!needs && (can(user, 'doc.post') || can(user, 'doc.create.' + d.type))) return postNow(co, user, d, null, comment);
  co.db.transaction(() => { co.db.prepare("UPDATE documents SET status='submitted', submitted_by=?, submitted_at=? WHERE id=?").run(user.name, U.now(), d.id); co.db.prepare('INSERT INTO approvals(doc_id,action,user_id,user_name,comment,amount,at) VALUES(?,?,?,?,?,?,?)').run(d.id, 'submitted', user.id, user.name, comment || '', d.total, U.now()); co.audit(user, 'submit for approval', 'document', d.id, d.number, { status: 'draft' }, { status: 'submitted', total: d.total }, comment); })();
  return pub(co, load(co, d.id));
}
function approve(co, user, id, comment) {
  const d = load(co, id); need(user, 'doc.approve'); if (d.status !== 'submitted') throw E('Only submitted documents can be approved.');
  const maker = d.submitted_by || d.created_by; const s = co.settings();
  if (!s.allowSelfApproval && (maker === user.name || d.created_by === user.name)) throw E('Segregation of duties: you cannot approve a document you prepared or submitted.', 403);
  if (user.approval_limit != null && d.total > user.approval_limit) throw E('This document (' + (d.total / 100).toFixed(2) + ') is above your approval limit of ' + (user.approval_limit / 100).toFixed(2) + '.', 403);
  return postNow(co, user, d, user, comment);
}
function reject(co, user, id, comment) {
  const d = load(co, id); need(user, 'doc.approve'); if (d.status !== 'submitted') throw E('Only submitted documents can be rejected.');
  if (!comment) throw E('Give a reason for rejecting.');
  co.db.transaction(() => { co.db.prepare("UPDATE documents SET status='draft' WHERE id=?").run(d.id); co.db.prepare('INSERT INTO approvals(doc_id,action,user_id,user_name,comment,amount,at) VALUES(?,?,?,?,?,?,?)').run(d.id, 'rejected', user.id, user.name, comment, d.total, U.now()); co.audit(user, 'reject', 'document', d.id, d.number, { status: 'submitted' }, { status: 'draft' }, comment); })();
  return pub(co, load(co, d.id));
}
function postNow(co, user, d, approver, comment) {
  const db = co.db;
  return db.transaction(() => {
    const fresh = load(co, d.id); if (!['draft', 'submitted'].includes(fresh.status)) throw E('This document is already ' + fresh.status + '.');
    const v = validate(co, fresh); if (v.errors.length) throw E(v.errors.map(e => e.msg).join(' '), 422, { errors: v.errors });
    if (!fresh.number) fresh.number = co.takeNumber(fresh.type);
    const built = P.build(co, fresh); if (built.errors.length) throw E(built.errors.join(' '), 422);
    if (!built.lines.length && fresh.type !== 'STR') throw E('Nothing to post.');
    const j = P.writeJournal(co, fresh, built, user, fresh.type === 'OPEN' ? 'opening' : 'normal', { approvedBy: approver ? approver.name : null, assetKind: fresh.type === 'DEP' ? 'depreciation' : fresh.type === 'DISP' ? 'disposal' : null });
    db.prepare("UPDATE documents SET status='posted', number=?, journal_id=?, total=?, posted_by=?, posted_at=?, approved_by=?, approved_at=? WHERE id=?").run(fresh.number, j.jid, built.totals.total || fresh.total, user.name, U.now(), approver ? approver.name : null, approver ? U.now() : null, fresh.id);
    if (approver) db.prepare('INSERT INTO approvals(doc_id,action,user_id,user_name,comment,amount,at) VALUES(?,?,?,?,?,?,?)').run(fresh.id, 'approved', approver.id, approver.name, comment || '', fresh.total, U.now());
    db.prepare('INSERT INTO approvals(doc_id,action,user_id,user_name,comment,amount,at) VALUES(?,?,?,?,?,?,?)').run(fresh.id, 'posted', user.id, user.name, '', fresh.total, U.now());
    if (fresh.type === 'DISP') db.prepare("UPDATE fixed_assets SET status='disposed', disposed_on=? WHERE id=?").run(fresh.date, +fresh.data.asset);
    co.audit(user, 'post', 'document', fresh.id, fresh.number, { status: fresh.status }, { status: 'posted', journal: j.jno, total: built.totals.total || fresh.total }, comment, approver ? approver.name : null);
    INV.assertAll(co);
    return pub(co, load(co, fresh.id));
  })();
}
/* ---------- reverse / void ---------- */
function reverse(co, user, id, opts) {
  opts = opts || {}; const d = load(co, id); const isVoid = !!opts.void; need(user, isVoid ? 'doc.void' : 'doc.reverse');
  if (d.status !== 'posted') throw E('Only posted documents can be ' + (isVoid ? 'voided' : 'reversed') + '.');
  if (!opts.reason) throw E('Give a reason.');
  const date = isVoid ? d.date : (opts.date || U.today()); if (!U.isDate(date)) throw E('Enter a valid date.'); if (date < d.date) throw E('A reversal cannot be dated before the original entry.');
  const p = co.periodFor(date); if (p.status !== 'open') throw E(isVoid ? 'The original period is ' + p.status + '. Reverse the document with a date in an open period instead.' : 'The period for ' + date + ' is ' + p.status + '.');
  if (d.type === 'DEP' || d.type === 'DISP') { const later = co.db.prepare("SELECT COUNT(*) n FROM asset_ledger al JOIN journals j ON j.id=al.jid WHERE al.asset_id IN (SELECT asset_id FROM asset_ledger WHERE jid=?) AND j.seq > (SELECT seq FROM journals WHERE id=?)").get(d.journal_id, d.journal_id).n; if (later) throw E('Later asset entries exist. Reverse those first.'); }
  return co.db.transaction(() => {
    const built = P.buildReversal(co, d.journal_id, date); if (built.errors.length) throw E(built.errors.join(' '), 422);
    const j = P.writeJournal(co, d, built, user, 'reversal', { date, reverses: d.journal_id, narration: (isVoid ? 'Void of ' : 'Reversal of ') + d.number + ': ' + opts.reason, reverseItems: built.items, assetKind: 'reversal' });
    co.db.prepare('INSERT INTO journal_links(jid, reversed_by, at) VALUES(?,?,?)').run(d.journal_id, j.jid, U.now());
    co.db.prepare('UPDATE documents SET status=?, reversal_jid=?, closed_reason=? WHERE id=?').run(isVoid ? 'voided' : 'reversed', j.jid, opts.reason, d.id);
    if (d.type === 'DISP') co.db.prepare("UPDATE fixed_assets SET status='active', disposed_on=NULL WHERE id=?").run(+d.data.asset);
    co.db.prepare('INSERT INTO approvals(doc_id,action,user_id,user_name,comment,amount,at) VALUES(?,?,?,?,?,?,?)').run(d.id, isVoid ? 'voided' : 'reversed', user.id, user.name, opts.reason, d.total, U.now());
    co.audit(user, isVoid ? 'void' : 'reverse', 'document', d.id, d.number, { status: 'posted', total: d.total }, { status: isVoid ? 'voided' : 'reversed', journal: j.jno, date }, opts.reason);
    INV.assertAll(co);
    let copy = null; if (opts.copy) copy = save(co, user, { type: d.type, date: opts.copyDate || d.date, party_id: d.party_id, ref: d.ref, narration: d.narration, data: d.data });
    return { doc: pub(co, load(co, d.id)), copy };
  })();
}
/* ---------- periods ---------- */
function closePeriod(co, user, pid, action, reason) {
  need(user, 'periods.manage'); const db = co.db; const p = db.prepare('SELECT * FROM periods WHERE id=?').get(+pid); if (!p) throw E('Period not found', 404);
  return db.transaction(() => {
    if (action === 'close' || action === 'lock') {
      if (action === 'close' && p.status !== 'open') throw E('Period is already ' + p.status + '.');
      if (action === 'lock' && p.status === 'locked') throw E('Already locked.');
      const pend = db.prepare("SELECT COUNT(*) n FROM documents WHERE date BETWEEN ? AND ? AND status IN ('draft','submitted')").get(p.start, p.end).n;
      if (pend && action === 'close') throw E(pend + ' draft or submitted document(s) are dated in ' + p.name + '. Post or delete them first.', 422);
      const earlier = db.prepare("SELECT name FROM periods WHERE end < ? AND status = 'open' ORDER BY start LIMIT 1").get(p.start);
      if (earlier) throw E('Close earlier periods first (' + earlier.name + ' is still open).', 422);
      const snap = INV.periodSnapshot(db, p);
      db.prepare('UPDATE periods SET status=? WHERE id=?').run(action === 'lock' ? 'locked' : 'closed', p.id);
      db.prepare('INSERT INTO period_closures(period_id,action,snapshot,journals,at,by_user) VALUES(?,?,?,?,?,?)').run(p.id, action, snap.hash, snap.n, U.now(), user.name);
      co.audit(user, action + ' period', 'period', p.id, p.name, { status: p.status }, { status: action === 'lock' ? 'locked' : 'closed', fingerprint: snap.hash.slice(0, 16) }, reason);
    } else if (action === 'reopen') {
      if (p.status !== 'closed') throw E(p.status === 'locked' ? 'A locked period can never be reopened.' : 'Period is already open.');
      if (!reason) throw E('Give a reason for reopening.');
      const later = db.prepare("SELECT name FROM periods WHERE start > ? AND status != 'open' ORDER BY start LIMIT 1").get(p.end); if (later) throw E('Reopen later periods first (' + later.name + ').');
      const fy = db.prepare('SELECT * FROM fiscal_years WHERE id=?').get(p.fy_id); if (fy.status === 'closed') throw E('The financial year is closed.');
      db.prepare("UPDATE periods SET status='open' WHERE id=?").run(p.id);
      db.prepare('INSERT INTO period_closures(period_id,action,snapshot,journals,at,by_user) VALUES(?,?,?,?,?,?)').run(p.id, 'reopen', null, null, U.now(), user.name);
      co.audit(user, 'reopen period', 'period', p.id, p.name, { status: 'closed' }, { status: 'open' }, reason);
    } else throw E('Unknown action');
    return db.prepare('SELECT * FROM periods WHERE id=?').get(p.id);
  })();
}
function yearEnd(co, user, fyId, reason) {
  need(user, 'periods.manage'); const db = co.db; const fy = db.prepare('SELECT * FROM fiscal_years WHERE id=?').get(+fyId); if (!fy) throw E('Year not found', 404); if (fy.status === 'closed') throw E('Already closed.');
  return db.transaction(() => {
    const prev = db.prepare("SELECT name FROM fiscal_years WHERE end < ? AND status='open'").get(fy.start); if (prev) throw E('Close ' + prev.name + ' first.');
    const pend = db.prepare("SELECT COUNT(*) n FROM documents WHERE date BETWEEN ? AND ? AND status IN ('draft','submitted')").get(fy.start, fy.end).n; if (pend) throw E(pend + ' unposted document(s) are dated in this year. Post or delete them first.', 422);
    const lastP = db.prepare('SELECT * FROM periods WHERE fy_id=? ORDER BY start DESC LIMIT 1').get(fy.id); if (lastP.status !== 'open') throw E('The last period of the year must be open to post the closing entry.');
    const b = require('./reports').balances(co, fy.start, fy.end, { noClosing: true }); const lines = []; let net = 0;
    db.prepare('SELECT * FROM accounts ORDER BY code').all().forEach(a => { if (!D.isPL(a.cls)) return; const v = (b[a.id] || {}).bal || 0; if (!v) return; lines.push({ acc: a.id, dr: v < 0 ? -v : 0, cr: v > 0 ? v : 0, memo: 'Close ' + a.name }); net += v; });
    if (net) lines.push({ acc: co.sys('RE'), dr: net > 0 ? net : 0, cr: net < 0 ? -net : 0, memo: 'Profit/(loss) for ' + fy.name + ' transferred' });
    let jno = null;
    if (lines.length) { const j = P.writeJournal(co, null, { lines, stock: [], alloc: [] }, user, 'closing', { date: fy.end, narration: 'Year-end closing entry ' + fy.name }); jno = j.jno; db.prepare('UPDATE fiscal_years SET closing_jid=? WHERE id=?').run(j.jid, fy.id); }
    db.prepare('SELECT * FROM periods WHERE fy_id=? ORDER BY start').all(fy.id).forEach(p => { if (p.status === 'open') { const snap = INV.periodSnapshot(db, p); db.prepare("UPDATE periods SET status='closed' WHERE id=?").run(p.id); db.prepare('INSERT INTO period_closures(period_id,action,snapshot,journals,at,by_user) VALUES(?,?,?,?,?,?)').run(p.id, 'close', snap.hash, snap.n, U.now(), user.name); } });
    db.prepare("UPDATE fiscal_years SET status='closed' WHERE id=?").run(fy.id);
    co.ensureFY(U.addDays(fy.end, 1));
    co.audit(user, 'year-end close', 'fiscal_year', fy.id, fy.name, { status: 'open' }, { status: 'closed', closing: jno, profit: -net }, reason);
    INV.assertAll(co);
    return { fy: fy.name, closingJournal: jno, profit: -net };
  })();
}
module.exports = { preview, save, deleteDraft, submit, approve, reject, reverse, closePeriod, yearEnd, load, pub, need, can };
