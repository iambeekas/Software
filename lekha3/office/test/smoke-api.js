'use strict';
/* End-to-end API smoke test against running servers: node test/smoke-api.js [officeUrl] [licenceLog] */
const fs = require('fs');
const B = process.argv[2] || 'http://localhost:8099'; const LOG = process.argv[3] || '/tmp/ls.log';
const jars = {};
async function call(who, method, url, body) {
  const h = { 'X-Lekha': '1' }; if (body !== undefined) h['Content-Type'] = 'application/json'; if (jars[who]) h.Cookie = jars[who];
  const r = await fetch(B + url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = r.headers.get('set-cookie'); if (sc) jars[who] = sc.split(';')[0];
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; } return { s: r.status, j };
}
const ok = (r, what) => { if (r.s >= 400) { console.error('FAIL', what, r.s, r.j); process.exit(1); } console.log('ok  ', what); return r.j; };
const bad = (r, what, st) => { if (r.s < 400 || (st && r.s !== st)) { console.error('FAIL (expected error)', what, r.s, r.j); process.exit(1); } console.log('ok  ', what, '→', r.s, (r.j.error || '').slice(0, 80)); return r.j; };
const code = () => { const m = [...fs.readFileSync(LOG, 'utf8').matchAll(/verification code is (\d{6})/g)]; return m[m.length - 1][1]; };
const T = new Date().toISOString().slice(0, 10); const d = n => { const x = new Date(T); x.setDate(x.getDate() - n); return x.toISOString().slice(0, 10); };

(async () => {
  bad(await call('o', 'POST', '/api/setup/owner', { username: 'x', password: 'Abcdef12!' }), 'owner before licence', 402);
  bad(await call('o', 'POST', '/api/login', '{bad'), 'malformed body rejected cleanly');
  ok(await call('o', 'POST', '/api/setup/activate', { email: 'tarun@ecg.com', name: 'Emerald Consulting' }), 'activate: code sent');
  bad(await call('o', 'POST', '/api/setup/verify', { code: '000000' }), 'wrong code rejected');
  const lic = ok(await call('o', 'POST', '/api/setup/verify', { code: code() }), 'activate: verified'); console.log('     licence', JSON.stringify(lic).slice(0, 160));
  bad(await call('o', 'POST', '/api/setup/owner', { username: 'tarun', name: 'Tarun', email: 'tarun@ecg.com', password: 'weak' }), 'weak password rejected');
  ok(await call('o', 'POST', '/api/setup/owner', { username: 'tarun', name: 'Tarun', email: 'tarun@ecg.com', password: 'Strong#Pass2083' }), 'owner created + signed in');
  const co = ok(await call('o', 'POST', '/api/companies', { name: 'Emerald Traders Pvt. Ltd.', pan: '609876543', vatReg: true }), 'company created');
  const C = '/api/c/' + co.id;
  bad(await call('o', 'POST', '/api/companies', { name: 'Second Co' }), 'trial company limit enforced', 402);
  const boot = ok(await call('o', 'GET', C + '/boot'), 'boot');
  const A = c => boot.accounts.find(a => a.code === c).id;
  const cust = ok(await call('o', 'POST', C + '/m/parties', { name: 'Butwal Hardware', kind: 'customer', pan: '301234567', vat_reg: 1, terms: 30 }), 'customer');
  const sup = ok(await call('o', 'POST', C + '/m/parties', { name: 'Kathmandu Steel', kind: 'supplier', pan: '500111222', vat_reg: 1 }), 'supplier');
  const rod = ok(await call('o', 'POST', C + '/m/items', { name: 'TMT Rod', type: 'stock', unit: 'kg', sales_price: 125, purchase_price: 98, sales_acc: A('4000') }), 'item');
  const pv = ok(await call('o', 'POST', C + '/preview', { type: 'BILL', date: d(10), party_id: sup.id, ref: 'KS-1', data: { lines: [{ item: rod.id, qty: 1000, rate: 100 }, { kind: 'charge', desc: 'Freight', rate: 5000, landed: true, tax: 'NOVAT' }] } }), 'preview bill');
  console.log('     preview totals', JSON.stringify(pv.totals || {}).slice(0, 140), 'errors', JSON.stringify(pv.errors || []).slice(0, 100));
  const bill = ok(await call('o', 'POST', C + '/docs', { type: 'BILL', date: d(10), party_id: sup.id, ref: 'KS-1', data: { lines: [{ item: rod.id, qty: 1000, rate: 100 }, { kind: 'charge', desc: 'Freight', rate: 5000, landed: true, tax: 'NOVAT' }] } }), 'bill draft');
  const pb = ok(await call('o', 'POST', C + '/docs/' + bill.id + '/submit', {}), 'bill posted'); console.log('     status', pb.status, pb.number, 'journal', pb.journal_id);
  bad(await call('o', 'POST', C + '/docs', { type: 'INV', date: d(9), party_id: cust.id, data: { lines: [{ item: rod.id, qty: 5000, rate: 125 }] } }).then(async r => r.s >= 400 ? r : call('o', 'POST', C + '/docs/' + r.j.id + '/submit', {})), 'negative stock blocked');
  const inv = ok(await call('o', 'POST', C + '/docs', { type: 'INV', date: d(9), party_id: cust.id, data: { lines: [{ item: rod.id, qty: 400, rate: 125 }] } }), 'invoice draft');
  const pi = ok(await call('o', 'POST', C + '/docs/' + inv.id + '/submit', {}), 'invoice posted'); console.log('     number', pi.number, 'total', pi.total);
  const oi = ok(await call('o', 'GET', C + '/open-items?party=' + cust.id + '&ctrl=AR'), 'open items');
  const rc = ok(await call('o', 'POST', C + '/docs', { type: 'RCPT', date: d(5), party_id: cust.id, data: { bank: A('1010'), amount: 56500, alloc: [{ item: oi[0].id, amt: 56500 }] } }), 'receipt draft');
  ok(await call('o', 'POST', C + '/docs/' + rc.id + '/submit', {}), 'receipt posted');
  for (const r of ['tb', 'pl', 'bs', 'cf', 'vat', 'tds', 'stock', 'aged', 'fs', 'dash', 'daybook']) ok(await call('o', 'GET', C + '/r/' + r), 'report ' + r);
  const ig = ok(await call('o', 'GET', C + '/integrity'), 'integrity'); const fails = (ig.checks || ig).filter(c => !c.pass); console.log('     checks', (ig.checks || ig).length, 'failing', fails.map(f => f.key));
  if (fails.length) process.exit(1);
  // users & segregation of duties
  ok(await call('o', 'POST', '/api/users', { username: 'ram', name: 'Ram AR', password: 'Clerk#Pass2083', role: 'ar_clerk' }), 'AR clerk created');
  ok(await call('o', 'POST', '/api/users', { username: 'sita', name: 'Sita FM', password: 'Manager#Pass2083', role: 'finance_manager' }), 'finance manager created');
  ok(await call('o', 'PUT', C + '/settings', { approval: { INV: { mode: 'always' } } }), 'policy: invoices need approval');
  ok(await call('r', 'POST', '/api/login', { username: 'ram', password: 'Clerk#Pass2083' }), 'clerk login');
  const me = await call('r', 'GET', '/api/me'); console.log('     clerk /me', me.s, me.j.user && me.j.user.must_change ? 'must change password' : '');
  if (me.j.user && me.j.user.must_change) ok(await call('r', 'POST', '/api/me/password', { current: 'Clerk#Pass2083', password: 'Clerk#New2083!' }), 'clerk changes password');
  bad(await call('r', 'POST', C + '/docs', { type: 'BILL', date: d(1), party_id: sup.id, ref: 'X', data: { lines: [{ item: rod.id, qty: 1, rate: 1 }] } }), 'AR clerk cannot enter bills', 403);
  bad(await call('r', 'GET', C + '/audit'), 'AR clerk cannot view audit', 403);
  const i2 = ok(await call('r', 'POST', C + '/docs', { type: 'INV', date: d(1), party_id: cust.id, data: { lines: [{ item: rod.id, qty: 10, rate: 125 }] } }), 'clerk invoice draft');
  const s2 = ok(await call('r', 'POST', C + '/docs/' + i2.id + '/submit', {}), 'clerk submits'); if (s2.status !== 'submitted') { console.error('expected submitted, got', s2.status); process.exit(1); }
  bad(await call('r', 'POST', C + '/docs/' + i2.id + '/approve', {}), 'maker cannot approve own');
  ok(await call('m', 'POST', '/api/login', { username: 'sita', password: 'Manager#Pass2083' }), 'manager login');
  const mm = await call('m', 'GET', '/api/me'); if (mm.j.user && mm.j.user.must_change) ok(await call('m', 'POST', '/api/me/password', { current: 'Manager#Pass2083', password: 'Manager#New2083!' }), 'manager changes password');
  const ap = ok(await call('m', 'POST', C + '/docs/' + i2.id + '/approve', { comment: 'checked' }), 'manager approves → posted'); console.log('     status', ap.status, ap.number);
  // reversal
  const rv = ok(await call('o', 'POST', C + '/docs/' + i2.id + '/reverse', { reason: 'Wrong customer', void: true }), 'void invoice (reversal journal)'); console.log('     status', rv.status || JSON.stringify(rv).slice(0, 80));
  bad(await call('o', 'POST', C + '/docs/' + i2.id + '/reverse', { reason: 'again' }), 'cannot reverse twice');
  const ig2 = ok(await call('o', 'GET', C + '/integrity'), 'integrity after SoD + void'); const f2 = (ig2.checks || ig2).filter(c => !c.pass); console.log('     failing', f2.map(f => f.key)); if (f2.length) process.exit(1);
  const au = ok(await call('o', 'GET', C + '/audit'), 'audit trail'); console.log('     audit rows', (au.rows || au).length, 'chain', JSON.stringify(au.verify || '').slice(0, 60));
  const hist = ok(await call('o', 'GET', '/api/login-history'), 'login history'); console.log('     logins', hist.length);
  const bk = await fetch(B + C + '/backup', { headers: { Cookie: jars.o } }); const buf = Buffer.from(await bk.arrayBuffer()); console.log(bk.status === 200 && buf.slice(0, 15).toString() === 'SQLite format 3' ? 'ok   backup download ' + buf.length + ' bytes' : 'FAIL backup ' + bk.status); fs.writeFileSync('/tmp/smoke.lekha', buf);
  ok(await call('o', 'POST', '/api/logout', {}), 'logout'); bad(await call('o', 'GET', '/api/me'), 'after logout no access', 401);
  console.log('\nALL SMOKE CHECKS PASSED');
})().catch(e => { console.error(e); process.exit(1); });
