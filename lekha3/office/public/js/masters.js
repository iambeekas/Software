/* Master data: parties, items, warehouses, chart of accounts, fixed assets, tax & TDS rates */
(function () {
'use strict';
const A = window.A; const { $, $$, esc } = A;
const editable = p => A.can(p) && !A.ro();
async function refresh(kind) { const k = { parties: 'parties', items: 'items', warehouses: 'warehouses', accounts: 'accounts', fixed_assets: 'assets' }[kind]; A.boot[k] = await A.get(A.c('/m/' + kind)); }
async function saveMaster(kind, rec, m, cb) {
  try { const r = await A.post(A.c('/m/' + kind), rec); await refresh(kind); m.close(); A.toast('Saved.'); cb && cb(r); }
  catch (x) { m.querySelector('.errs').textContent = x.message; }
}
const rup = p => p ? (p / 100) : '';

/* ---------- parties ---------- */
A.partyForm = function (rec, kind, cb) {
  rec = rec || { kind: kind || 'customer', vat_reg: 1, terms: 30 };
  const m = A.modal(rec.id ? 'Edit ' + rec.name : 'New ' + (rec.kind === 'supplier' ? 'supplier' : 'customer'),
    '<div class="grid w2">' + A.field('Name', A.inp('name', rec.name, ' required')) + A.field('Type', '<select data-k="kind">' + A.opts([['customer', 'Customer'], ['supplier', 'Supplier'], ['both', 'Customer and supplier']], rec.kind) + '</select>') +
    A.field('PAN', A.inp('pan', rec.pan, ' inputmode="numeric" maxlength="9"'), '9 digits') + '<label class="ck"><input type="checkbox" data-k="vat_reg"' + (rec.vat_reg ? ' checked' : '') + '> Registered for VAT</label>' +
    A.field('Address', A.inp('address', rec.address)) + A.field('Phone', A.inp('phone', rec.phone)) + A.field('Email', A.inp('email', rec.email, ' type="email"')) + A.field('Code (optional)', A.inp('code', rec.code)) +
    A.field('Credit days', A.inp('terms', rec.terms, ' type="number" min="0"')) + A.field('Credit limit (Rs)', A.inp('credit_limit', rup(rec.credit_limit), ' inputmode="decimal"'), '0 = no limit') +
    A.field('Default TDS on bills', '<select data-k="tds_code">' + A.opts(A.boot.tdsCodes.map(t => [t.code, t.code + ' · ' + t.name]), rec.tds_code, 'None') + '</select>') +
    '<label class="ck"><input type="checkbox" data-k="related"' + (rec.related ? ' checked' : '') + '> Related party (IAS 24 disclosure)</label>' + (rec.id ? '<label class="ck"><input type="checkbox" data-k="active"' + (rec.active ? ' checked' : '') + '> Active</label>' : '') + '</div>' +
    (rec.id ? A.field('Reason for change (kept in audit trail)', A.inp('_reason', '')) : '') + '<div class="errs"></div>',
    { foot: '<button class="btn" data-close>Cancel</button><button class="btn pri" id="ok">Save</button>' });
  m.querySelector('#ok').onclick = e => A.busy(e.target, () => saveMaster('parties', Object.assign({ id: rec.id }, A.vals(m)), m, cb));
};
A.routes.parties = async (v, kind) => {
  const list = A.boot.parties.filter(p => p.kind === kind || p.kind === 'both');
  let bal = {}; try { if (A.can('reports.parties')) (await A.get(A.c('/r/aged?ctrl=' + (kind === 'supplier' ? 'AP' : 'AR')))).forEach(r => bal[r.party_id] = r); } catch (x) { }
  const ed = editable('masters.parties');
  v.innerHTML = A.head(kind === 'supplier' ? 'Suppliers' : 'Customers', '', (ed ? '<button class="btn pri" id="newBtn">+ New ' + kind + '</button>' : '') + '<button class="btn" id="csv">Export</button>') +
    '<div class="filters"><label class="f">Search<input id="fq" placeholder="Name, PAN or phone"></label><label class="ck"><input type="checkbox" id="fi"> Show inactive</label></div>' +
    '<div class="card scroll"><table class="stack" id="tbl"><thead><tr><th>Name</th><th>PAN</th><th>Phone</th><th>Credit days</th><th class="r">Balance</th><th class="r">Overdue</th></tr></thead><tbody></tbody></table></div>';
  const draw = () => { const q = $('#fq').value.toLowerCase(); const ina = $('#fi').checked;
    $('#tbl tbody').innerHTML = list.filter(p => (ina || p.active) && (!q || (p.name + ' ' + p.pan + ' ' + p.phone).toLowerCase().includes(q))).map(p => { const b = bal[p.id]; return '<tr class="click' + (p.active ? '' : ' cancelled') + '" data-h="/party/' + p.id + '"><td data-l="Name"><b>' + esc(p.name) + '</b>' + (p.related ? ' <span class="pill">related</span>' : '') + '</td><td data-l="PAN">' + esc(p.pan) + '</td><td data-l="Phone">' + esc(p.phone) + '</td><td data-l="Credit days">' + p.terms + '</td><td class="r" data-l="Balance">' + (b ? A.m(b.total) : '') + '</td><td class="r neg" data-l="Overdue">' + (b ? A.mz(b.b.slice(1).reduce((s, x) => s + x, 0)) : '') + '</td></tr>'; }).join('') || '<tr><td colspan="6">' + A.empty('None yet', '') + '</td></tr>'; };
  $('#fq').oninput = draw; $('#fi').onchange = draw; draw();
  const nb = $('#newBtn'); if (nb) nb.onclick = () => A.partyForm(null, kind, () => A.route());
  $('#csv').onclick = () => A.csv(kind + 's', $('#tbl'));
};
A.routes.party = async (v, id) => {
  const p = A.boot.parties.find(x => x.id === +id); if (!p) return A.go('/dash');
  const ctrl = p.kind === 'supplier' ? 'AP' : 'AR'; const open = A.can('doc.view') ? await A.get(A.c('/open-items?party=' + p.id + '&ctrl=' + ctrl)) : [];
  const ed = editable('masters.parties'); const acts = [];
  if (ed) acts.push('<button class="btn" id="edp">Edit</button>');
  if (!A.ro() && (p.kind !== 'supplier') && A.can('doc.create.INV')) acts.push('<a class="btn" href="#/new/INV?party=' + p.id + '">New invoice</a>');
  if (!A.ro() && (p.kind !== 'supplier') && A.can('doc.create.RCPT')) acts.push('<a class="btn" href="#/new/RCPT?party=' + p.id + '">Receive money</a>');
  if (!A.ro() && (p.kind !== 'customer') && A.can('doc.create.BILL')) acts.push('<a class="btn" href="#/new/BILL?party=' + p.id + '">New bill</a>');
  if (!A.ro() && (p.kind !== 'customer') && A.can('doc.create.PAY')) acts.push('<a class="btn" href="#/new/PAY?party=' + p.id + '">Pay</a>');
  if (A.can('reports.parties')) acts.push('<a class="btn" href="#/r/statement?party=' + p.id + '">Statement</a>');
  v.innerHTML = A.head(p.name, [p.kind, p.pan ? 'PAN ' + p.pan : '', p.vat_reg ? 'VAT registered' : 'Not VAT registered', p.phone, p.email, p.address].filter(Boolean).map(esc).join(' · '), acts.join('')) +
    '<h3 class="sub3">Outstanding ' + (ctrl === 'AR' ? 'invoices' : 'bills') + '</h3>' +
    (open.length ? '<div class="card scroll"><table class="stack"><thead><tr><th>Document</th><th>Date</th><th>Due</th><th class="r">Amount</th><th class="r">Outstanding</th></tr></thead><tbody>' + open.map(o => '<tr class="click" data-h="/doc/' + o.doc_id + '"><td data-l="Document">' + esc(o.number || o.ref || '') + '</td><td data-l="Date">' + A.fd(o.date) + '</td><td data-l="Due" class="' + (o.due < A.boot.today ? 'neg' : '') + '">' + A.fd(o.due) + '</td><td class="r" data-l="Amount">' + A.m(o.amount) + '</td><td class="r" data-l="Outstanding"><b>' + A.m(o.outstanding) + '</b></td></tr>').join('') + '<tr class="tot"><td colspan="4">Total</td><td class="r">' + A.m(open.reduce((s, o) => s + o.outstanding, 0)) + '</td></tr></tbody></table></div>' : '<div class="card">' + A.empty('Nothing outstanding', '') + '</div>');
  const e = $('#edp'); if (e) e.onclick = () => A.partyForm(p, p.kind, () => A.route());
};

/* ---------- items ---------- */
A.itemForm = function (rec, cb) {
  rec = rec || { type: 'stock', unit: 'pcs', grp: 'General' };
  const revs = a => a.cls.startsWith('inc'); const exps = a => a.cls.startsWith('exp') || a.cls === 'ca-inventory';
  const m = A.modal(rec.id ? 'Edit ' + rec.name : 'New item',
    '<div class="grid w2">' + A.field('Name', A.inp('name', rec.name, ' required')) + A.field('Type', '<select data-k="type">' + A.opts([['stock', 'Stock item (kept in inventory)'], ['service', 'Service / non-stock']], rec.type) + '</select>') +
    A.field('Code / SKU', A.inp('code', rec.code)) + A.field('Barcode', A.inp('barcode', rec.barcode)) + A.field('Group', A.inp('grp', rec.grp, ' list="grps"') + '<datalist id="grps">' + [...new Set(A.boot.items.map(i => i.grp))].map(g => '<option value="' + esc(g) + '">').join('') + '</datalist>') + A.field('HS code', A.inp('hs', rec.hs)) +
    A.field('Main unit', A.inp('unit', rec.unit)) + A.field('Alternate unit (optional)', A.inp('alt_unit', rec.alt_unit), 'e.g. box, bundle') + A.field('Main units in one alternate', A.inp('conv', rec.conv || '', ' inputmode="decimal"')) + A.field('Re-order level', A.inp('reorder', rec.reorder || '', ' inputmode="decimal"')) +
    A.field('Selling price (Rs)', A.inp('sales_price', rup(rec.sales_price), ' inputmode="decimal"')) + A.field('Purchase price (Rs)', A.inp('purchase_price', rup(rec.purchase_price), ' inputmode="decimal"')) +
    A.field('VAT', '<select data-k="tax_code">' + A.opts(A.boot.taxCodes.map(t => [t.code, t.name]), rec.tax_code, 'Company default') + '</select>') +
    A.field('Sales account', '<select data-k="sales_acc">' + A.accOpts(rec.sales_acc, revs, 'Default sales account') + '</select>') + A.field('Purchase / expense account (services)', '<select data-k="purchase_acc">' + A.accOpts(rec.purchase_acc, exps, 'Default') + '</select>') +
    (rec.id ? '<label class="ck"><input type="checkbox" data-k="active"' + (rec.active ? ' checked' : '') + '> Active</label>' : '') + '</div>' +
    '<p class="note">Stock items are measured at the lower of cost and net realisable value. Cost is moving weighted average, including freight and other costs to bring goods to their present location (IAS 2).</p>' + (rec.id ? A.field('Reason for change', A.inp('_reason', '')) : '') + '<div class="errs"></div>',
    { size: 'wide', foot: '<button class="btn" data-close>Cancel</button><button class="btn pri" id="ok">Save</button>' });
  m.querySelector('#ok').onclick = e => A.busy(e.target, () => saveMaster('items', Object.assign({ id: rec.id }, A.vals(m)), m, cb));
};
A.routes.items = async v => {
  let st = {}; try { if (A.can('reports.stock')) (await A.get(A.c('/r/stock'))).rows.forEach(r => st[r.id] = r); } catch (x) { }
  const ed = editable('masters.items');
  v.innerHTML = A.head('Items', 'Goods you stock and services you sell or buy.', (ed ? '<button class="btn pri" id="newBtn">+ New item</button>' : '') + '<button class="btn" id="csv">Export</button>') +
    '<div class="filters"><label class="f">Search<input id="fq" placeholder="Name, code or barcode"></label><label class="f">Group<select id="fg">' + A.opts([...new Set(A.boot.items.map(i => i.grp))].sort(), '', 'All groups') + '</select></label></div>' +
    '<div class="card scroll"><table class="stack" id="tbl"><thead><tr><th>Item</th><th>Group</th><th>Type</th><th class="r">In stock</th><th class="r">Avg cost</th><th class="r">Value</th><th class="r">Selling price</th></tr></thead><tbody></tbody></table></div>';
  const draw = () => { const q = $('#fq').value.toLowerCase(), g = $('#fg').value;
    $('#tbl tbody').innerHTML = A.boot.items.filter(i => (!g || i.grp === g) && (!q || (i.name + ' ' + (i.code || '') + ' ' + (i.barcode || '')).toLowerCase().includes(q))).map(i => { const s = st[i.id]; const low = s && i.reorder && s.qty <= i.reorder; return '<tr class="click' + (i.active ? '' : ' cancelled') + '" data-h="/item/' + i.id + '"><td data-l="Item"><b>' + esc(i.name) + '</b>' + (i.code ? ' <span class="mute small">' + esc(i.code) + '</span>' : '') + '</td><td data-l="Group">' + esc(i.grp) + '</td><td data-l="Type">' + (i.type === 'stock' ? 'Stock' : 'Service') + '</td><td class="r' + (low ? ' neg' : '') + '" data-l="In stock">' + (s && i.type === 'stock' ? A.q(s.qty) + ' ' + esc(i.unit) : '') + '</td><td class="r" data-l="Avg cost">' + (s ? A.mz(s.avg) : '') + '</td><td class="r" data-l="Value">' + (s ? A.mz(s.value) : '') + '</td><td class="r" data-l="Price">' + A.mz(i.sales_price) + '</td></tr>'; }).join('') || '<tr><td colspan="7">' + A.empty('No items', '') + '</td></tr>'; };
  $('#fq').oninput = draw; $('#fg').onchange = draw; draw();
  const nb = $('#newBtn'); if (nb) nb.onclick = () => A.itemForm(null, () => A.route()); $('#csv').onclick = () => A.csv('items', $('#tbl'));
};
A.routes.item = async (v, id) => {
  const it = A.boot.items.find(x => x.id === +id); if (!it) return A.go('/items');
  const sl = it.type === 'stock' && A.can('reports.stock') ? await A.get(A.c('/r/stockledger?item=' + it.id + '&from=2000-01-01')) : null;
  v.innerHTML = A.head(it.name, [it.code, it.grp, it.type === 'stock' ? 'Stock item' : 'Service', 'Unit ' + it.unit + (it.alt_unit ? ' (1 ' + it.alt_unit + ' = ' + it.conv + ' ' + it.unit + ')' : ''), 'Price Rs ' + A.m(it.sales_price)].filter(Boolean).map(esc).join(' · '), editable('masters.items') ? '<button class="btn" id="ed">Edit</button>' : '') +
    (sl ? '<div class="kpis"><div class="card kpi"><span>Quantity</span><b>' + A.q(sl.closing.q) + ' ' + esc(it.unit) + '</b></div><div class="card kpi"><span>Carrying value</span><b>' + A.m(sl.closing.v) + '</b></div><div class="card kpi"><span>Average cost</span><b>' + A.m(sl.closing.q ? sl.closing.v / sl.closing.q : 0) + '</b></div></div>' +
      '<h3 class="sub3">Stock ledger</h3><div class="card scroll"><table><thead><tr><th>Date</th><th>Document</th><th>Warehouse</th><th>Movement</th><th class="r">Qty</th><th class="r">Value</th><th class="r">Balance qty</th><th class="r">Balance value</th></tr></thead><tbody>' +
      sl.rows.map(r => '<tr class="click" data-h="/doc/' + r.doc_id + '"><td>' + A.fd(r.date) + '</td><td>' + esc(r.doc_no || '') + '</td><td>' + esc(r.wh) + '</td><td>' + esc(r.kind) + '</td><td class="r">' + A.q(r.qty) + '</td><td class="r">' + A.m(r.value) + '</td><td class="r">' + A.q(r.bq) + '</td><td class="r">' + A.m(r.bv) + '</td></tr>').join('') + '</tbody></table></div>' : '');
  const e = $('#ed'); if (e) e.onclick = () => A.itemForm(it, () => A.route());
};

/* ---------- warehouses ---------- */
A.routes.warehouses = async v => {
  let st = null; try { st = await A.get(A.c('/r/stock')); } catch (x) { }
  const val = id => st ? st.rows.reduce((s, r) => s + (r.wh[id] ? r.wh[id] * r.avg : 0), 0) : 0;
  v.innerHTML = A.head('Warehouses', 'Places where stock is kept. Moving stock between them uses a stock transfer.', editable('masters.items') ? '<button class="btn pri" id="newBtn">+ New warehouse</button>' : '') +
    '<div class="card scroll"><table><thead><tr><th>Name</th><th class="r">Approx. value</th><th>Status</th><th></th></tr></thead><tbody>' + A.boot.warehouses.map(w => '<tr><td><b>' + esc(w.name) + '</b></td><td class="r">' + A.m(val(w.id)) + '</td><td>' + (w.active ? 'Active' : 'Inactive') + '</td><td>' + (editable('masters.items') ? '<button class="btn sm" data-w="' + w.id + '">Edit</button>' : '') + '</td></tr>').join('') + '</tbody></table></div>';
  const form = w => { w = w || { active: 1 }; const m = A.modal(w.id ? 'Edit warehouse' : 'New warehouse', A.field('Name', A.inp('name', w.name)) + (w.id ? '<label class="ck"><input type="checkbox" data-k="active"' + (w.active ? ' checked' : '') + '> Active</label>' : '') + '<div class="errs"></div>', { size: 'small', foot: '<button class="btn" data-close>Cancel</button><button class="btn pri" id="ok">Save</button>' }); m.querySelector('#ok').onclick = e => A.busy(e.target, () => saveMaster('warehouses', Object.assign({ id: w.id }, A.vals(m)), m, () => A.route())); };
  const nb = $('#newBtn'); if (nb) nb.onclick = () => form(); $$('[data-w]').forEach(b => b.onclick = () => form(A.boot.warehouses.find(w => w.id === +b.dataset.w)));
};

/* ---------- chart of accounts ---------- */
A.routes.accounts = async v => {
  const tb = A.can('reports.financial') ? await A.get(A.c('/r/tb')) : []; const bal = {}; tb.forEach(r => bal[r.id] = r.dr - r.cr);
  const ed = editable('masters.accounts'); const C = A.boot.classes;
  const groups = {}; A.boot.accounts.forEach(a => { const g = (C[a.cls] || [])[2] || 'Other'; const l = (C[a.cls] || [])[1] || a.cls; (groups[g] = groups[g] || {}); (groups[g][l] = groups[g][l] || []).push(a); });
  const order = ['Non-current assets', 'Current assets', 'Equity', 'Non-current liabilities', 'Current liabilities', 'Income', 'Expenses'];
  v.innerHTML = A.head('Chart of accounts', 'Every account sits on one line of the IFRS financial statements (IAS 1). System accounts are used automatically by documents and cannot be removed.', (ed ? '<button class="btn pri" id="newBtn">+ New account</button>' : '') + '<button class="btn" id="csv">Export</button>') +
    '<div class="card scroll"><table id="tbl"><thead><tr><th>Code</th><th>Account</th><th>Notes</th><th class="r">Balance (Dr / (Cr))</th><th></th></tr></thead><tbody>' +
    order.filter(g => groups[g]).map(g => '<tr class="h"><td colspan="5">' + esc(g) + '</td></tr>' + Object.entries(groups[g]).map(([l, accs]) => '<tr class="sub"><td></td><td colspan="4">' + esc(l) + '</td></tr>' + accs.map(a => '<tr class="' + (a.active ? '' : 'cancelled') + '"><td>' + esc(a.code) + '</td><td class="ind">' + (A.can('reports.financial') ? '<a href="#/r/ledger?acc=' + a.id + '">' + esc(a.name) + '</a>' : esc(a.name)) + '</td><td class="small mute">' + [a.sys ? 'system' : '', a.control ? 'control: ' + a.control : '', a.bank ? 'bank/cash' : '', a.bank_no].filter(Boolean).map(esc).join(' · ') + '</td><td class="r">' + A.mb(bal[a.id] || 0) + '</td><td>' + (ed ? '<button class="btn sm" data-a="' + a.id + '">Edit</button>' : '') + '</td></tr>').join('')).join('')).join('') + '</tbody></table></div>';
  const form = a => { a = a || { cls: 'exp-admin', active: 1 }; const sys = !!a.sys;
    const m = A.modal(a.id ? 'Edit account' : 'New account', '<div class="grid w2">' + A.field('Code', A.inp('code', a.code)) + A.field('Name', A.inp('name', a.name)) +
      A.field('Statement line (IAS 1)', '<select data-k="cls"' + (sys ? ' disabled' : '') + '>' + A.opts(Object.entries(C).map(([k, c]) => [k, c[2] + ' › ' + c[1] + (k === 'exp-employee' ? ' (employee costs)' : k === 'exp-depr' ? ' (depreciation)' : '')]), a.cls) + '</select>') +
      A.field('Sub-group (optional)', A.inp('grp', a.grp)) + '<label class="ck"><input type="checkbox" data-k="bank"' + (a.bank ? ' checked' : '') + (sys ? ' disabled' : '') + '> Bank or cash account</label>' + A.field('Bank account number', A.inp('bank_no', a.bank_no)) +
      (a.id ? '<label class="ck"><input type="checkbox" data-k="active"' + (a.active ? ' checked' : '') + (sys ? ' disabled' : '') + '> Active</label>' : '') + '</div>' + (a.id ? A.field('Reason for change', A.inp('_reason', '')) : '') + '<div class="errs"></div>',
      { foot: (a.id && !sys ? '<button class="btn dan" id="del">Delete</button>' : '<span></span>') + '<span><button class="btn" data-close>Cancel</button> <button class="btn pri" id="ok">Save</button></span>' });
    m.querySelector('#ok').onclick = e => A.busy(e.target, () => { const vv = A.vals(m); if (sys) { vv.cls = a.cls; vv.bank = a.bank; vv.active = a.active; } return saveMaster('accounts', Object.assign({ id: a.id }, vv), m, () => A.route()); });
    const d = m.querySelector('#del'); if (d) d.onclick = e => A.busy(e.target, async () => { try { await A.del(A.c('/m/accounts/' + a.id)); await refresh('accounts'); m.close(); A.route(); } catch (x) { m.querySelector('.errs').textContent = x.message; } });
  };
  const nb = $('#newBtn'); if (nb) nb.onclick = () => form(); $$('[data-a]').forEach(b => b.onclick = () => form(A.boot.accounts.find(a => a.id === +b.dataset.a)));
  $('#csv').onclick = () => A.csv('chart-of-accounts', $('#tbl'));
};
A.routes.banks = async v => {
  const tb = await A.get(A.c('/r/tb')); const bal = {}; tb.forEach(r => bal[r.id] = r.dr - r.cr);
  const banks = A.boot.accounts.filter(a => a.bank);
  v.innerHTML = A.head('Bank & cash accounts', 'Balances as recorded in the books. Open an account to see its ledger and tick it off against the bank statement.', (!A.ro() && A.can('doc.create.TRF') ? '<a class="btn" href="#/new/TRF">Transfer</a>' : '') + (!A.ro() && A.can('doc.create.MIN') ? '<a class="btn" href="#/new/MIN">Money in</a>' : '') + (!A.ro() && A.can('doc.create.MOUT') ? '<a class="btn pri" href="#/new/MOUT">Money out</a>' : '')) +
    '<div class="kpis">' + banks.map(a => '<a class="card kpi pick" href="#/r/ledger?acc=' + a.id + '"><span>' + esc(a.name) + (a.bank_no ? ' · ' + esc(a.bank_no) : '') + '</span><b class="' + ((bal[a.id] || 0) < 0 ? 'neg' : '') + '">' + A.m(bal[a.id] || 0) + '</b><small>Open ledger</small></a>').join('') + '</div>' +
    '<p class="note">Add another bank account from Accounting › Chart of accounts: choose the line “Cash and cash equivalents” and tick “Bank or cash account”.</p>';
};

/* ---------- fixed assets ---------- */
A.assetForm = function (rec, cb) {
  rec = rec || { method: 'SLM', in_use: A.boot.today };
  const m = A.modal(rec.id ? 'Edit ' + rec.name : 'New fixed asset',
    '<div class="grid w2">' + A.field('Asset name', A.inp('name', rec.name)) + A.field('Tag / number', A.inp('tag', rec.tag)) +
    A.field('Class (cost account)', '<select data-k="cost_acc">' + A.accOpts(rec.cost_acc, a => a.control === 'FA') + '</select>') + A.field('Available for use from', A.di('data-k="in_use"', rec.in_use)) +
    A.field('Depreciation method', '<select data-k="method">' + A.opts([['SLM', 'Straight line'], ['WDV', 'Reducing balance (WDV)']], rec.method) + '</select>') +
    A.field('Useful life (years) — straight line', A.inp('life', rec.life || '', ' inputmode="decimal"')) + A.field('Rate % a year — reducing balance', A.inp('rate', rec.rate || '', ' inputmode="decimal"')) + A.field('Residual value (Rs)', A.inp('residual', rup(rec.residual), ' inputmode="decimal"')) +
    A.field('Location', A.inp('location', rec.location)) + A.field('Notes', A.inp('notes', rec.notes)) + '</div>' +
    '<p class="note">The register holds the details. Cost comes from the purchase bill or Money Out line that uses this asset, so the register always agrees with the ledger (IAS 16).</p>' + (rec.id ? A.field('Reason for change', A.inp('_reason', '')) : '') + '<div class="errs"></div>',
    { size: 'wide', foot: '<button class="btn" data-close>Cancel</button><button class="btn pri" id="ok">Save</button>' });
  m.querySelector('#ok').onclick = e => A.busy(e.target, () => saveMaster('fixed_assets', Object.assign({ id: rec.id }, A.vals(m)), m, cb));
};
A.routes.assets = async v => {
  const reg = A.can('reports.financial') ? await A.get(A.c('/r/assets')) : A.boot.assets;
  const ed = editable('masters.assets'); const pend = reg.reduce((s, a) => s + (a.pending || 0), 0);
  v.innerHTML = A.head('Asset register', 'Property, plant and equipment with cost, accumulated depreciation and carrying amount.', (ed ? '<button class="btn pri" id="newBtn">+ New asset</button>' : '') + (!A.ro() && A.can('doc.create.DEP') ? '<a class="btn" href="#/new/DEP">Run depreciation</a>' : '') + '<button class="btn" id="csv">Export</button>') +
    (pend ? '<div class="banner warn">Depreciation of Rs ' + A.m(pend) + ' is due up to today but not yet posted.</div>' : '') +
    '<div class="card scroll"><table class="stack" id="tbl"><thead><tr><th>Tag</th><th>Asset</th><th>Class</th><th>In use from</th><th>Method</th><th class="r">Cost</th><th class="r">Acc. depreciation</th><th class="r">Carrying amount</th><th>Status</th><th></th></tr></thead><tbody>' +
    reg.map(a => '<tr class="' + (a.status === 'disposed' ? 'cancelled' : '') + '"><td data-l="Tag">' + esc(a.tag || '') + '</td><td data-l="Asset"><b>' + esc(a.name) + '</b></td><td data-l="Class">' + esc(a.cls || '') + '</td><td data-l="In use">' + A.fd(a.in_use) + '</td><td data-l="Method">' + (a.method === 'SLM' ? 'SL ' + a.life + ' yrs' : 'WDV ' + a.rate + '%') + '</td><td class="r" data-l="Cost">' + A.m(a.cost || 0) + '</td><td class="r" data-l="Acc. dep.">' + A.m(a.accdep || 0) + '</td><td class="r" data-l="Carrying"><b>' + A.m(a.nbv || 0) + '</b></td><td data-l="Status">' + esc(a.status) + '</td><td>' + (ed ? '<button class="btn sm" data-a="' + a.id + '">Edit</button>' : '') + '</td></tr>').join('') +
    (reg.length ? '<tr class="tot"><td colspan="5">Total</td><td class="r">' + A.m(reg.reduce((s, a) => s + (a.cost || 0), 0)) + '</td><td class="r">' + A.m(reg.reduce((s, a) => s + (a.accdep || 0), 0)) + '</td><td class="r">' + A.m(reg.reduce((s, a) => s + (a.nbv || 0), 0)) + '</td><td colspan="2"></td></tr>' : '<tr><td colspan="10">' + A.empty('No assets yet', 'Create the asset here, then record its purchase on a purchase bill (line type “Fixed asset”).') + '</td></tr>') + '</tbody></table></div>';
  const nb = $('#newBtn'); if (nb) nb.onclick = () => A.assetForm(null, () => A.route()); $$('[data-a]').forEach(b => b.onclick = () => A.assetForm(A.boot.assets.find(a => a.id === +b.dataset.a), () => A.route()));
  $('#csv').onclick = () => A.csv('asset-register', $('#tbl'));
};

/* ---------- tax & TDS rates ---------- */
A.routes.rates = async v => {
  const r = await A.get(A.c('/rates')); const ed = editable('masters.accounts');
  const hist = (rows, code) => rows.filter(x => x.code === code).map(x => x.rate + '% from ' + A.fd(x.eff_from)).join(' → ');
  v.innerHTML = A.head('Tax & TDS rates', 'Rates are effective-dated. A change applies only to documents dated on or after its start, so posted documents keep the rate they were calculated with.', '') +
    '<h3 class="sub3">VAT codes</h3><div class="card scroll"><table><thead><tr><th>Code</th><th>Name</th><th>Kind</th><th>Rate history</th><th></th></tr></thead><tbody>' + A.boot.taxCodes.map(t => '<tr><td><b>' + esc(t.code) + '</b></td><td>' + esc(t.name) + '</td><td>' + esc({ standard: 'Standard rated', zero: 'Zero rated (export)', exempt: 'Exempt', none: 'Outside VAT', reverse: 'Reverse charge (import of services)' }[t.kind] || t.kind) + '</td><td class="small">' + esc(hist(r.tax, t.code)) + '</td><td>' + (ed && (t.kind === 'standard' || t.kind === 'reverse') ? '<button class="btn sm" data-tx="' + esc(t.code) + '">Change rate</button>' : '') + '</td></tr>').join('') + '</tbody></table></div>' +
    '<h3 class="sub3">TDS codes (Income Tax Act 2058)</h3><div class="card scroll"><table><thead><tr><th>Code</th><th>Payment</th><th>Section</th><th>Nature</th><th class="r">Threshold</th><th>Rate history</th><th></th></tr></thead><tbody>' + A.boot.tdsCodes.map(t => '<tr><td><b>' + esc(t.code) + '</b></td><td>' + esc(t.name) + '</td><td>' + esc(t.section) + '</td><td>' + esc(t.nature) + '</td><td class="r">' + A.mz(t.threshold) + '</td><td class="small">' + esc(hist(r.tds, t.code)) + '</td><td>' + (ed ? '<button class="btn sm" data-td="' + esc(t.code) + '">Change</button>' : '') + '</td></tr>').join('') + '</tbody></table></div>' +
    (ed ? '<div class="acts mt"><button class="btn" id="newTds">+ New TDS code</button></div>' : '') +
    '<p class="note">Check rates against the current Finance Act before relying on them. Lekha ships with commonly used rates; your tax adviser should confirm them for your business.</p>';
  const form = (kind, t) => { t = t || {}; const m = A.modal((t.code ? 'Change ' : 'New ') + (kind === 'tds' ? 'TDS code' : 'VAT rate'), '<div class="grid w2">' + A.field('Code', A.inp('code', t.code, t.code ? ' readonly' : '')) + A.field('Name', A.inp('name', t.name)) +
    (kind === 'tds' ? A.field('Section', A.inp('section', t.section)) + A.field('Nature', '<select data-k="nature">' + A.opts(['Adjustable', 'Final'], t.nature) + '</select>') + A.field('Threshold per payment (Rs)', A.inp('threshold', rup(t.threshold), ' inputmode="decimal"')) : '') +
    A.field('New rate %', A.inp('rate', t.rate, ' inputmode="decimal"')) + A.field('Effective from', A.di('data-k="eff_from"', A.boot.today)) + '</div><div class="errs"></div>', { foot: '<button class="btn" data-close>Cancel</button><button class="btn pri" id="ok">Save</button>' });
    m.querySelector('#ok').onclick = e => A.busy(e.target, async () => { const x = A.vals(m); try { await A.post(A.c('/rates/' + kind), { code: x.code, name: x.name, rate: x.rate, eff_from: x.eff_from, extra: kind === 'tds' ? { section: x.section, nature: x.nature, threshold: x.threshold } : undefined }); m.close(); await A.reboot(); A.route(); A.toast('Saved.'); } catch (y) { m.querySelector('.errs').textContent = y.message; } }); };
  $$('[data-tx]').forEach(b => b.onclick = () => form('tax', A.boot.taxCodes.find(t => t.code === b.dataset.tx)));
  $$('[data-td]').forEach(b => b.onclick = () => form('tds', A.boot.tdsCodes.find(t => t.code === b.dataset.td)));
  const n = $('#newTds'); if (n) n.onclick = () => form('tds');
};
})();
