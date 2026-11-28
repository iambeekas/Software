/* Documents: lists, editor with live double-entry preview, viewer with lifecycle actions, printing */
(function () {
'use strict';
const A = window.A; const { $, $$, esc } = A;
const T = t => A.boot.docTypes[t];
const SALES = ['INV', 'CN'], PURCH = ['BILL', 'DN'], LINE = ['INV', 'CN', 'BILL', 'DN', 'MIN', 'MOUT'];
const HELP = {
  INV: 'Bill a customer. Posting records the sale, output VAT, the receivable and the cost of goods sold at moving average cost.',
  CN: 'Goods or charges returned by a customer. Choose the original invoice so returned stock goes back at the cost it left at.',
  BILL: 'Record a supplier invoice: stock, expenses or fixed assets, with input VAT and TDS. Freight and other charges can be added to stock cost (landed cost).',
  DN: 'Goods returned to a supplier. Choose the original bill so stock leaves at its original purchase cost.',
  RCPT: 'Money received from a customer, matched against their invoices. TDS deducted by the customer is recorded as TDS receivable.',
  PAY: 'Money paid to a supplier, matched against their bills.',
  MIN: 'Other money received into a bank or cash account — interest, commission, sale of scrap, capital introduced.',
  MOUT: 'Other money paid out — expenses paid directly, asset purchases paid immediately, drawings.',
  TRF: 'Move money between your own bank and cash accounts (contra).',
  JNL: 'A manual double entry for adjustments, accruals and corrections. Debits must equal credits.',
  OPEN: 'Balances brought forward when you start using Lekha. Receivables and payables need a party; the difference goes to retained earnings only if you choose it.',
  ADJ: 'Increase or decrease stock for counts, damage, samples or opening stock. Decreases leave at average cost.',
  STR: 'Move stock between warehouses. Value moves at average cost; profit is not affected.',
  NRV: 'Write inventory down to net realisable value when it is below cost (IAS 2).',
  DEP: 'Charge depreciation on fixed assets up to a date, using each asset\'s method and life (IAS 16).',
  DISP: 'Sell or scrap a fixed asset. Depreciation is charged to the disposal date and the gain or loss is recognised.',
  VATPAY: 'Settle VAT with IRD: output VAT less input VAT, paid from a bank account.'
};
A.helpFor = () => { const r = A.cur || {}; return r.name === 'docs' || r.name === 'new' ? 'doc-' + (r.arg || '') : r.name; };

/* ============ LIST ============ */
A.routes.docs = async (v, type, q) => {
  if (!T(type)) return A.go('/dash'); A.curDocType = type;
  const f = Object.assign({ status: '', from: '', to: '', q: '' }, q);
  const r = await A.get(A.c('/docs?type=' + type + '&limit=300' + ['status', 'from', 'to', 'q'].map(k => f[k] ? '&' + k + '=' + encodeURIComponent(f[k]) : '').join('')));
  const canNew = A.can('doc.create.' + type) && !A.ro(); const hasParty = !!T(type).party; const due = type === 'INV' || type === 'BILL';
  v.innerHTML = A.head(T(type).name + 's', esc(HELP[type] || ''), (canNew ? '<button class="btn pri" id="newBtn">+ New ' + esc(T(type).name.toLowerCase()) + '</button>' : '') + '<button class="btn" id="csv">Export</button>') +
    '<div class="filters noprint"><label class="f">Search<input id="fq" value="' + esc(f.q) + '" placeholder="Number, party, reference"></label><label class="f">From' + A.di('id="ff"', f.from) + '</label><label class="f">To' + A.di('id="ft"', f.to) + '</label>' +
    '<label class="f">Status<select id="fs">' + A.opts([['', 'All'], ['draft', 'Drafts'], ['submitted', 'Awaiting approval'], ['posted', 'Posted'], ['reversed', 'Reversed'], ['voided', 'Void']], f.status) + '</select></label><button class="btn" id="fgo">Apply</button></div>' +
    (r.rows.length ? '<div class="card scroll"><table class="stack" id="tbl"><thead><tr><th>Number</th><th>Date</th>' + (hasParty ? '<th>Party</th>' : '<th>Narration</th>') + '<th>Reference</th><th class="r">Amount</th>' + (due ? '<th class="r">Outstanding</th>' : '') + '<th>Status</th><th>By</th></tr></thead><tbody>' +
      r.rows.map(d => '<tr class="click' + (d.status === 'voided' ? ' cancelled' : '') + '" data-h="/doc/' + d.id + '"><td data-l="Number"><b>' + esc(d.number || '—') + '</b></td><td data-l="Date">' + A.fd(d.date) + '</td><td data-l="' + (hasParty ? 'Party' : 'Narration') + '">' + esc(hasParty ? d.party || '' : (d.narration || '').slice(0, 60)) + '</td><td data-l="Reference">' + esc(d.ref || '') + '</td><td class="r" data-l="Amount">' + A.m(d.total) + '</td>' +
        (due ? '<td class="r" data-l="Outstanding">' + (d.status === 'posted' && d.outstanding != null ? (d.outstanding > 0 ? '<span class="' + (d.overdue ? 'neg' : '') + '">' + A.m(d.outstanding) + '</span>' : '<span class="pill paid">Settled</span>') : '') + '</td>' : '') +
        '<td data-l="Status">' + A.pill(d.status) + '</td><td data-l="By" class="small mute">' + esc(d.posted_by || d.created_by || '') + '</td></tr>').join('') + '</tbody></table></div>' + (r.more ? '<p class="note">Showing the latest 300. Narrow the dates to see older ones.</p>' : '')
      : '<div class="card">' + A.empty('No ' + T(type).name.toLowerCase() + 's yet', canNew ? 'Press “New” to create the first one.' : '') + '</div>');
  const go = () => A.go('/docs/' + type + A.qs({ q: $('#fq').value.trim(), from: A.dv($('#ff')), to: A.dv($('#ft')), status: $('#fs').value }));
  $('#fgo').onclick = go; $('#fq').onkeydown = e => { if (e.key === 'Enter') go(); };
  const nb = $('#newBtn'); if (nb) nb.onclick = () => A.go('/new/' + type);
  $('#csv').onclick = () => $('#tbl') && A.csv(T(type).name + 's', $('#tbl'));
};

/* ============ EDITOR ============ */
let S = null; // { doc, prev, dirty }
A.routes.new = async (v, type, q) => { if (!T(type)) return A.go('/dash'); A.curDocType = type; const doc = { type, date: A.boot.today, party_id: q.party ? +q.party : null, ref: '', narration: '', data: blankData(type) }; if (q.against) await loadAgainst(doc, +q.against); if (q.alloc) doc.data.alloc = [{ item: +q.alloc, amt: '' }]; editor(v, doc); };
A.routes.edit = async (v, id) => { const d = await A.get(A.c('/docs/' + id)); A.curDocType = d.type; if (d.status !== 'draft') return A.go('/doc/' + id); editor(v, { id: d.id, version: d.version, number: d.number, type: d.type, date: d.date, party_id: d.party_id, ref: d.ref, narration: d.narration, data: d.data }); };
A.routes.copy = async (v, id) => { const d = await A.get(A.c('/docs/' + id)); A.curDocType = d.type; const data = JSON.parse(JSON.stringify(d.data)); editor(v, { type: d.type, date: A.boot.today, party_id: d.party_id, ref: '', narration: d.narration, data }); };

function blankData(t) {
  const s = A.boot.settings; const bank = (A.boot.accounts.find(a => a.bank && a.sys === 'BANK') || A.boot.accounts.find(a => a.bank) || {}).id || '';
  if (LINE.includes(t)) { const d = { lines: [{}, {}] }; if (SALES.includes(t) || PURCH.includes(t)) d.inclusive = !!s.vat.inclusive; if (t === 'MIN' || t === 'MOUT') d.bank = bank; return d; }
  if (t === 'RCPT' || t === 'PAY') return { bank, amount: '', tds: '', disc: '', alloc: [] };
  if (t === 'TRF') return { from: '', to: '', amount: '' };
  if (t === 'JNL' || t === 'OPEN') return { lines: [{}, {}, {}] };
  if (t === 'ADJ') return { reason: 'count', lines: [{}, {}] };
  if (t === 'STR') return { from: (A.boot.warehouses[0] || {}).id, to: '', lines: [{}, {}] };
  if (t === 'NRV') return { lines: [{}] };
  if (t === 'DEP') return { to: A.boot.today, assets: null };
  if (t === 'DISP') return { asset: '', proceeds: '', bank };
  if (t === 'VATPAY') return { output: '', input: '', bank };
  return {};
}
async function loadAgainst(doc, id) {
  const o = await A.get(A.c('/docs/' + id)); doc.party_id = o.party_id; doc.data.against = o.id; doc.data.inclusive = !!o.data.inclusive;
  doc.data.lines = o.data.lines.map((l, i) => l.kind === 'charge' ? null : { item: l.item, acc: l.acc, asset: l.asset, desc: l.desc, wh: l.wh, unit: l.unit, qty: l.qty, rate: l.rate, disc: l.disc, tax: l.tax, ref: i, _max: l.qty }).filter(Boolean);
  doc.narration = 'Return against ' + (o.number || '');
}

/* line columns for each type: [key, label, kind, css] */
function cols(t) {
  const it = ['item', 'Item', 'item', 'w-item'], ds = ['desc', 'Description', 'text', 'w-desc'], wh = ['wh', 'Warehouse', 'wh', 'w-wh'], qty = ['qty', 'Qty', 'num', 'w-n'], un = ['unit', 'Unit', 'unit', 'w-u'], rt = ['rate', 'Rate', 'num', 'w-n'], dc = ['disc', 'Disc %', 'num', 'w-s'], tx = ['tax', 'VAT', 'tax', 'w-u'], am = ['_amt', 'Amount', 'amt', 'w-amt r'];
  const multiWh = A.boot.warehouses.filter(w => w.active).length > 1;
  switch (t) {
    case 'INV': case 'CN': return [it, ds].concat(multiWh ? [wh] : []).concat([qty, un, rt].concat(A.boot.settings.tpl.showDisc ? [dc] : []).concat([tx, am]));
    case 'BILL': return [['_kind', 'Type', 'kind', 'w-u'], ['_what', 'Item / account', 'what', 'w-item'], ds].concat(multiWh ? [wh] : []).concat([qty, un, rt, dc, tx, ['tds', 'TDS', 'tds', 'w-u'], am]);
    case 'DN': return [it, ds].concat(multiWh ? [wh] : []).concat([qty, un, rt, tx, am]);
    case 'MIN': return [['acc', 'Income / account', 'acc', 'w-acc'], ds, ['rate', 'Amount', 'num', 'w-n'], tx, am];
    case 'MOUT': return [['_what', 'Expense / account / asset', 'whatx', 'w-acc'], ds, ['rate', 'Amount', 'num', 'w-n'], tx, ['tds', 'TDS', 'tds', 'w-u'], am];
    case 'JNL': case 'OPEN': return [['acc', 'Account', 'acc', 'w-acc'], ['party', 'Party / asset', 'jparty', 'w-item'], ds, ['dr', 'Debit', 'num', 'w-n'], ['cr', 'Credit', 'num', 'w-n']];
    case 'ADJ': return [it, wh, ['qty', 'Qty (+ in / − out)', 'num', 'w-n'], un, ['rate', 'Unit cost (for +)', 'num', 'w-n'], ds];
    case 'STR': return [it, qty, un, ds];
    case 'NRV': return [it, ['_cost', 'Current cost / unit', 'cost', 'w-n'], ['nrv', 'NRV / unit', 'num', 'w-n'], ds];
  }
  return [];
}
const item = id => A.boot.items.find(i => i.id === +id);
const party = id => A.boot.parties.find(p => p.id === +id);
const lineKind = l => l.kind === 'charge' ? 'charge' : l.asset ? 'asset' : l.acc && !l.item ? 'exp' : 'item';

function editor(v, doc) {
  S = { doc, prev: null, dirty: false, stock: {} }; const t = doc.type; const s = A.boot.settings;
  const pk = T(t).party; const needsParty = !!pk;
  v.innerHTML = A.head((doc.id ? 'Edit ' : 'New ') + T(t).name.toLowerCase() + (doc.number ? ' ' + doc.number : ''), esc(HELP[t] || ''), '<button class="btn" id="cancel">Cancel</button>') +
    '<div class="card pad ed"><div class="grid" id="hdr"></div><div id="body"></div>' +
    '<div class="edfoot"><label class="f grow">Narration' + '<textarea data-h="narration" rows="2" placeholder="' + (t === 'JNL' ? 'Required: explain why this journal is needed' : 'Optional note') + '">' + esc(doc.narration || '') + '</textarea></label></div></div>' +
    '<div class="two edprev"><div class="card pad"><h3>Accounting entry</h3><p class="note">What will be posted. Nothing is saved until you press a button below.</p><div id="pv"></div></div><div class="card pad"><h3>Totals</h3><div id="tot"></div><div class="errs" id="errs"></div><div id="warns"></div></div></div>' +
    '<div class="card pad stickybar"><div class="acts"><button class="btn" id="sd">Save draft</button><button class="btn pri" id="sp">Save and post</button><span class="mute small" id="pmsg"></span></div></div>';
  drawHdr(); drawBody(); preview();
  $('#cancel').onclick = () => { if (!S.dirty || confirm('Discard your changes?')) history.back(); };
  $('#sd').onclick = e => A.busy(e.target, () => save(false));
  $('#sp').onclick = e => A.busy(e.target, () => save(true));
  const ed = $('.ed');
  ed.addEventListener('input', onEdit); ed.addEventListener('change', onEdit);
  ed.addEventListener('click', onClick);
  window.onbeforeunload = () => S && S.dirty ? true : undefined;
  if (!pk || doc.party_id) { const f = $('[data-l="0.item"],[data-l="0._what"],[data-l="0.acc"]'); f && f.focus(); }
}
function drawHdr() {
  const d = S.doc, t = d.type, D = d.data; const pk = T(t).party; const h = [];
  h.push(A.field('Date', A.di('data-h="date"', d.date)));
  if (pk) h.push(A.field(pk === 'customer' ? 'Customer' : 'Supplier', '<span class="withadd"><select data-h="party_id">' + A.partyOpts(pk, d.party_id) + '</select>' + (A.can('masters.parties') && !A.ro() ? '<button type="button" class="btn sm" data-act="newparty" title="Create on the spot">+</button>' : '') + '</span>'));
  if (['MIN', 'MOUT'].includes(t)) h.push(A.field('Party (optional)', '<select data-h="party_id">' + A.partyOpts('', d.party_id) + '</select>'));
  if (['MIN', 'MOUT', 'RCPT', 'PAY', 'DISP', 'VATPAY'].includes(t)) h.push(A.field(t === 'MIN' || t === 'RCPT' || t === 'DISP' ? 'Received into' : 'Paid from', '<select data-d="bank">' + A.bankOpts(D.bank) + '</select>'));
  if (t === 'BILL' || t === 'DN') h.push(A.field(t === 'BILL' ? "Supplier's bill number" : 'Supplier credit note no.', '<input data-h="ref" value="' + esc(d.ref || '') + '">'));
  else if (!['DEP'].includes(t)) h.push(A.field('Reference', '<input data-h="ref" value="' + esc(d.ref || '') + '" placeholder="Optional">'));
  if (t === 'INV' || t === 'BILL') h.push(A.field('Due date', A.di('data-d="due"', D.due || ''), 'Blank = from party credit terms'));
  if (t === 'CN' || t === 'DN') h.push(A.field('Against ' + (t === 'CN' ? 'invoice' : 'bill'), '<select data-d="against" id="agst"><option value="">Choose the original…</option>' + (D.against ? '<option value="' + D.against + '" selected>Loaded</option>' : '') + '</select>', 'Returned stock uses the original cost'));
  if (SALES.includes(t) || PURCH.includes(t)) h.push('<label class="ck"><input type="checkbox" data-d="inclusive"' + (D.inclusive ? ' checked' : '') + '> Rates include VAT</label>');
  if (t === 'MIN') h.push(A.field('TDS deducted by payer', '<input class="num" data-d="tdsIn" value="' + esc(D.tdsIn || '') + '" inputmode="decimal">'));
  if (t === 'TRF') { h.push(A.field('From', '<select data-d="from">' + A.bankOpts(D.from) + '</select>'), A.field('To', '<select data-d="to">' + A.bankOpts(D.to) + '</select>'), A.field('Amount', '<input class="num" data-d="amount" value="' + esc(D.amount) + '" inputmode="decimal">')); }
  if (t === 'ADJ') { h.push(A.field('Reason', '<select data-d="reason">' + A.opts(Object.entries(A.boot.adjReasons), D.reason) + '</select>'), A.field('Other account (optional)', '<select data-d="acc">' + A.accOpts(D.acc, a => !a.control, 'Default for the reason') + '</select>')); }
  if (t === 'STR') { h.push(A.field('From warehouse', '<select data-d="from">' + A.whOpts(D.from) + '</select>'), A.field('To warehouse', '<select data-d="to"><option value="">Choose</option>' + A.whOpts(D.to) + '</select>')); }
  if (t === 'DEP') h.push(A.field('Depreciate up to', A.di('data-d="to"', D.to)));
  if (t === 'DISP') { h.push(A.field('Asset', '<select data-d="asset">' + A.opts(A.boot.assets.filter(a => a.status === 'active').map(a => [a.id, (a.tag ? a.tag + ' · ' : '') + a.name]), D.asset, 'Choose asset') + '</select>'), A.field('Sale proceeds (0 if scrapped)', '<input class="num" data-d="proceeds" value="' + esc(D.proceeds) + '" inputmode="decimal">')); }
  if (t === 'VATPAY') { h.push(A.field('Output VAT', '<input class="num" data-d="output" value="' + esc(D.output) + '" inputmode="decimal">'), A.field('Input VAT', '<input class="num" data-d="input" value="' + esc(D.input) + '" inputmode="decimal">'), '<button type="button" class="btn" data-act="vatfill">Fill from VAT register</button>'); }
  if (t === 'RCPT' || t === 'PAY') { h.push(A.field('Amount ' + (t === 'RCPT' ? 'received' : 'paid'), '<input class="num" data-d="amount" value="' + esc(D.amount) + '" inputmode="decimal">')); if (t === 'RCPT') h.push(A.field('TDS deducted by customer', '<input class="num" data-d="tds" value="' + esc(D.tds) + '" inputmode="decimal">')); h.push(A.field('Discount ' + (t === 'RCPT' ? 'allowed' : 'received'), '<input class="num" data-d="disc" value="' + esc(D.disc) + '" inputmode="decimal">')); }
  $('#hdr').innerHTML = h.join('');
  if (t === 'CN' || t === 'DN') fillAgainst();
}
async function fillAgainst() {
  const d = S.doc; const sel = $('#agst'); if (!sel || !d.party_id) return;
  const r = await A.get(A.c('/docs?type=' + (d.type === 'CN' ? 'INV' : 'BILL') + '&status=posted&party=' + d.party_id + '&limit=100'));
  if (!document.body.contains(sel)) return;
  sel.innerHTML = '<option value="">Choose the original…</option>' + r.rows.map(x => A.opt(x.id, (x.number || '') + ' · ' + A.fd(x.date) + ' · Rs ' + A.m(x.total) + (x.ref ? ' · ' + x.ref : ''), d.data.against)).join('');
}
function drawBody() {
  const d = S.doc, t = d.type, D = d.data;
  if (t === 'RCPT' || t === 'PAY') { $('#body').innerHTML = '<h3 class="sub3">Match against ' + (t === 'RCPT' ? 'invoices' : 'bills') + '</h3><div id="alloc">' + (d.party_id ? '<p class="mute">Loading…</p>' : '<p class="mute">Choose the ' + T(t).party + ' first.</p>') + '</div>'; if (d.party_id) loadOpen(); return; }
  if (t === 'DEP') { const act = A.boot.assets.filter(a => a.status === 'active'); $('#body').innerHTML = '<h3 class="sub3">Assets</h3>' + (act.length ? '<label class="ck"><input type="checkbox" id="allA"' + (!D.assets ? ' checked' : '') + '> All active assets (' + act.length + ')</label><div class="checks" id="aList"' + (!D.assets ? ' hidden' : '') + '>' + act.map(a => '<label class="ck"><input type="checkbox" data-asset="' + a.id + '"' + (D.assets && D.assets.includes(a.id) ? ' checked' : '') + '> ' + esc(a.name) + '</label>').join('') + '</div>' : '<p class="mute">There are no active assets. Add them in Fixed assets › Asset register.</p>'); return; }
  if (!D.lines) { $('#body').innerHTML = ''; return; }
  const C = cols(t);
  $('#body').innerHTML = '<div class="scroll"><table class="lines"><thead><tr><th>#</th>' + C.map(c => '<th class="' + c[3] + '">' + esc(c[1]) + '</th>').join('') + '<th></th></tr></thead><tbody>' +
    D.lines.map((l, i) => '<tr data-i="' + i + '"><td class="mute">' + (i + 1) + '</td>' + C.map(c => '<td class="' + c[3] + '" data-c="' + esc(c[1]) + '">' + cell(c, l, i) + '</td>').join('') + '<td class="dc"><button type="button" class="del" data-act="del" data-i="' + i + '" aria-label="Remove line">×</button></td></tr>' + (t === 'BILL' && l.kind === 'charge' ? '<tr class="sub2"><td></td><td colspan="' + (C.length + 1) + '"><label class="ck"><input type="checkbox" data-l="' + i + '.landed"' + (l.landed ? ' checked' : '') + '> Add this charge to stock cost (landed cost, IAS 2)</label> <select data-l="' + i + '.landedFor" class="inl"' + (l.landed ? '' : ' hidden') + '><option value="">Spread over stock lines on this bill</option>' + (S.bills || []).map(b => A.opt(b.id, 'Earlier bill ' + (b.number || '') + ' · ' + A.fd(b.date), l.landedFor)).join('') + '</select></td></tr>' : '')).join('') +
    '</tbody></table></div><div class="acts"><button type="button" class="btn sm" data-act="add">+ Add line</button>' + (t === 'BILL' ? '<button type="button" class="btn sm" data-act="addcharge">+ Freight / other charge</button>' : '') + (A.can('masters.items') && !A.ro() && ['INV', 'CN', 'BILL', 'DN', 'ADJ', 'STR'].includes(t) ? '<button type="button" class="btn sm" data-act="newitem">+ New item</button>' : '') + '</div>';
  if (t === 'BILL' && D.lines.some(l => l.kind === 'charge') && !S.bills && S.doc.party_id) A.get(A.c('/docs?type=BILL&status=posted&party=' + S.doc.party_id + '&limit=50')).then(r => { S.bills = r.rows; drawBody(); }).catch(() => { });
  amounts();
}
function cell(c, l, i) {
  const k = c[0], kind = c[2], name = 'data-l="' + i + '.' + k + '"'; const t = S.doc.type; const sales = SALES.includes(t);
  const it = item(l.item);
  switch (kind) {
    case 'item': return '<select ' + name + '>' + A.itemOpts(l.item, t === 'ADJ' || t === 'STR' || t === 'NRV' || t === 'DN' ? (x => x.type === 'stock') : null) + '</select>';
    case 'text': return '<input ' + name + ' value="' + esc(l[k] || '') + '">';
    case 'num': return '<input class="num" inputmode="decimal" ' + name + ' value="' + esc(l[k] == null ? '' : l[k]) + '"' + (k === 'qty' && l._max ? ' title="Originally ' + l._max + '"' : '') + '>';
    case 'wh': return it && it.type !== 'stock' ? '' : '<select ' + name + '>' + A.whOpts(l.wh || (A.boot.warehouses[0] || {}).id) + '</select>';
    case 'unit': return !it ? '' : it.alt_unit ? '<select ' + name + '>' + A.opts([['', it.unit], ['alt', it.alt_unit + ' (' + it.conv + ' ' + it.unit + ')']], l.unit) + '</select>' : '<span class="mute">' + esc(it.unit) + '</span>';
    case 'tax': return '<select ' + name + '>' + A.opts(A.boot.taxCodes.filter(x => x.active && (!sales || x.kind !== 'reverse')).map(x => [x.code, x.code]), l.tax || (sales ? A.boot.settings.vat.defaultSales : (t === 'MIN' ? 'NOVAT' : A.boot.settings.vat.defaultPurch))) + '</select>';
    case 'tds': return l.kind === 'charge' && l.landed ? '' : '<select ' + name + '>' + A.opts(A.boot.tdsCodes.filter(x => x.active).map(x => [x.code, x.code + ' ' + x.rate + '%']), l.tds, '—') + '</select>';
    case 'amt': return '<b class="amt" id="amt' + i + '"></b>';
    case 'acc': return '<select ' + name + '>' + A.accOpts(l.acc, t === 'MIN' ? (a => !a.control && !a.bank) : (a => !a.bank || t === 'JNL' || t === 'OPEN')) + '</select>';
    case 'jparty': { const a = A.boot.accounts.find(x => x.id === +l.acc) || {}; if (a.control === 'AR' || a.control === 'AP') return '<select data-l="' + i + '.party">' + A.partyOpts(a.control === 'AR' ? 'customer' : 'supplier', l.party) + '</select>' + (t === 'OPEN' ? A.di('data-l="' + i + '.due" title="Due date"', l.due || '') : ''); if (a.control === 'FA' || a.control === 'FADEP') return '<select data-l="' + i + '.asset">' + A.opts(A.boot.assets.map(x => [x.id, x.name]), l.asset, 'Choose asset') + '</select>'; return '<span class="mute small">—</span>'; }
    case 'kind': return '<select ' + name + '>' + A.opts([['item', 'Stock / item'], ['exp', 'Expense'], ['asset', 'Fixed asset'], ['charge', 'Charge']], lineKind(l)) + '</select>';
    case 'what': { const lk = lineKind(l); if (lk === 'item') return '<select data-l="' + i + '.item">' + A.itemOpts(l.item) + '</select>'; if (lk === 'asset') return '<select data-l="' + i + '.asset">' + A.opts(A.boot.assets.filter(a => a.status === 'active').map(a => [a.id, a.name]), l.asset, 'Choose asset') + '</select>' + (A.can('masters.assets') ? '<button type="button" class="btn sm" data-act="newasset" data-i="' + i + '">+</button>' : ''); if (lk === 'charge') return '<select data-l="' + i + '.acc">' + A.accOpts(l.acc || (A.boot.accounts.find(a => a.code === '5100') || {}).id, a => !a.control && !a.bank && (a.cls.startsWith('exp') || a.cls === 'ca-inventory')) + '</select>'; return '<select data-l="' + i + '.acc">' + A.accOpts(l.acc, a => !a.control && !a.bank) + '</select>'; }
    case 'whatx': return l.asset ? '<select data-l="' + i + '.asset">' + A.opts(A.boot.assets.filter(a => a.status === 'active').map(a => [a.id, a.name]), l.asset, 'Choose asset') + '</select>' : '<select data-l="' + i + '.acc">' + A.accOpts(l.acc, a => !a.control && !a.bank) + '</select>';
    case 'cost': { const st = S.stock[l.item]; return '<span class="mute" data-cost="' + i + '">' + (st ? A.m(st.avg) : '') + '</span>'; }
  }
  return '';
}
function onEdit(e) {
  const el = e.target; const d = S.doc;
  const val = el.type === 'checkbox' ? el.checked : (el.classList.contains('bsd') || el.type === 'date') ? A.dv(el) : el.value;
  if (el.id === 'allA') { d.data.assets = el.checked ? null : []; $('#aList').hidden = el.checked; S.dirty = true; return preview(); }
  if (el.dataset.asset) { d.data.assets = $$('[data-asset]').filter(x => x.checked).map(x => +x.dataset.asset); S.dirty = true; return preview(); }
  if (el.dataset.alloc != null) { const i = +el.dataset.alloc; d.data.alloc = d.data.alloc || []; const ex = d.data.alloc.find(a => a.item === i); if (ex) ex.amt = val; else d.data.alloc.push({ item: i, amt: val }); d.data.alloc = d.data.alloc.filter(a => A.num(a.amt)); S.dirty = true; allocSum(); return preview(); }
  if (el.dataset.h) { const k = el.dataset.h; d[k] = k === 'party_id' ? (val ? +val : null) : val; S.dirty = true;
    if (k === 'party_id' && e.type === 'change') { if (d.type === 'RCPT' || d.type === 'PAY') { d.data.alloc = []; drawBody(); } if (d.type === 'CN' || d.type === 'DN') fillAgainst(); if (PURCH.includes(d.type) || d.type === 'MOUT') applyPartyTds(); S.bills = null; } return preview(); }
  if (el.dataset.d) { const k = el.dataset.d; d.data[k] = val; S.dirty = true;
    if (k === 'against' && e.type === 'change' && val) { loadAgainst(d, +val).then(() => { drawBody(); const n = $('[data-h="narration"]'); if (n && !n.value) n.value = d.narration; preview(); }); return; }
    if (k === 'inclusive') return preview(); return preview(); }
  if (el.dataset.l) { const [i, k] = el.dataset.l.split('.'); const l = d.data.lines[+i]; S.dirty = true;
    if (k === '_kind') { const keep = { desc: l.desc, qty: l.qty, rate: l.rate, tax: l.tax, wh: l.wh }; d.data.lines[+i] = Object.assign(keep, val === 'charge' ? { kind: 'charge', qty: 1, tax: 'NOVAT' } : {}); if (val === 'exp' || val === 'charge') d.data.lines[+i].acc = ''; if (val === 'asset') d.data.lines[+i].asset = ''; if (val === 'exp' || val === 'asset') applyPartyTds(+i); if (val === 'asset') d.data.lines[+i].asset = ''; if (val === 'exp') d.data.lines[+i].acc = ''; drawBody(); return preview(); }
    l[k] = el.type === 'checkbox' ? val : val; if (k === 'party' || k === 'asset' || k === 'item' || k === 'acc' || k === 'wh') l[k] = val ? +val : '';
    if (k === 'item' && e.type === 'change') { const it = item(val); if (it) { const sales = SALES.includes(d.type); if (!l.rate || l._auto) { l.rate = (sales ? it.sales_price : it.purchase_price) / 100 || ''; l._auto = true; } if (it.tax_code) l.tax = it.tax_code; if (!l.qty) l.qty = 1; if (d.type === 'NRV') loadCost(it.id); } drawBody(); const nx = $('[data-l="' + i + '.qty"]'); nx && nx.focus(); }
    else if (k === 'acc' && e.type === 'change' && (d.type === 'JNL' || d.type === 'OPEN')) drawBody();
    else if (k === 'landed' && e.type === 'change') drawBody();
    if (k === 'rate') delete l._auto;
    if (e.type === 'change' && +i === d.data.lines.length - 1 && (l.item || l.acc || l.asset)) { d.data.lines.push({}); drawBody(); }
    return preview(); }
}
function applyPartyTds(only) { const p = party(S.doc.party_id); if (!p || !p.tds_code) return; S.doc.data.lines.forEach((l, i) => { if (only != null && i !== only) return; if (!l.tds && (lineKind(l) === 'exp' || S.doc.type === 'MOUT')) l.tds = p.tds_code; }); drawBody(); }
async function loadCost(id) { try { const r = await A.get(A.c('/r/stock')); r.rows.forEach(x => S.stock[x.id] = x); $$('[data-cost]').forEach(el => { const l = S.doc.data.lines[+el.dataset.cost]; const st = l && S.stock[l.item]; el.textContent = st ? A.m(st.avg) + ' × ' + A.q(st.qty) : ''; }); } catch (x) { } }
async function onClick(e) {
  const b = e.target.closest('[data-act]'); if (!b) return; const d = S.doc; const a = b.dataset.act;
  if (a === 'add') { d.data.lines.push({}); drawBody(); }
  if (a === 'addcharge') { d.data.lines.push({ kind: 'charge', desc: 'Freight', qty: 1, tax: 'NOVAT', landed: true }); drawBody(); preview(); }
  if (a === 'del') { d.data.lines.splice(+b.dataset.i, 1); if (!d.data.lines.length) d.data.lines.push({}); drawBody(); preview(); }
  if (a === 'newparty') A.partyForm(null, T(d.type).party, p => { d.party_id = p.id; drawHdr(); applyPartyTds(); preview(); });
  if (a === 'newitem') A.itemForm(null, it => { const i = d.data.lines.findIndex(l => !l.item && !l.acc && !l.asset); const idx = i < 0 ? d.data.lines.push({}) - 1 : i; Object.assign(d.data.lines[idx], { item: it.id, qty: 1, rate: (SALES.includes(d.type) ? it.sales_price : it.purchase_price) / 100 || '', _auto: true }); drawBody(); preview(); });
  if (a === 'newasset') A.assetForm(null, as => { d.data.lines[+b.dataset.i].asset = as.id; drawBody(); preview(); });
  if (a === 'auto') { let left = A.num(d.data.amount) + A.num(d.data.tds) + A.num(d.data.disc); d.data.alloc = []; (S.open || []).forEach(o => { const x = Math.min(left, o.outstanding / 100); if (x > 0.004) { d.data.alloc.push({ item: o.id, amt: +x.toFixed(2) }); left -= x; } }); drawBody(); preview(); }
  if (a === 'vatfill') { try { const f = A.boot.periods.filter(p => p.start <= d.date).slice(-1)[0]; const prev = A.boot.periods.filter(p => p.end < (f ? f.start : d.date)).slice(-1)[0] || f; const r = await A.get(A.c('/r/vat?from=' + prev.start + '&to=' + prev.end)); d.data.output = (r.ledger.out / 100).toFixed(2); d.data.input = (r.ledger.inp / 100).toFixed(2); drawHdr(); preview(); A.toast('Filled from ' + prev.name + '.'); } catch (x) { A.fail(x); } }
}
async function loadOpen() {
  const d = S.doc; if (!d.party_id) return; const ctrl = d.type === 'RCPT' ? 'AR' : 'AP';
  try { S.open = await A.get(A.c('/open-items?party=' + d.party_id + '&ctrl=' + ctrl)); } catch (x) { S.open = []; }
  if (!$('#alloc') || S.doc !== d) return;
  const al = d.data.alloc || [];
  $('#alloc').innerHTML = S.open.length ? '<div class="scroll"><table class="lines"><thead><tr><th>Document</th><th>Date</th><th>Due</th><th class="r">Outstanding</th><th class="w-n r">Apply</th></tr></thead><tbody>' + S.open.map(o => { const a = al.find(x => +x.item === o.id); return '<tr><td>' + esc(o.number || o.ref || ('Item ' + o.id)) + '</td><td>' + A.fd(o.date) + '</td><td class="' + (o.due < A.boot.today ? 'neg' : '') + '">' + A.fd(o.due) + '</td><td class="r">' + A.m(o.outstanding) + '</td><td class="w-n"><input class="num" inputmode="decimal" data-alloc="' + o.id + '" value="' + esc(a ? a.amt : '') + '"></td></tr>'; }).join('') + '</tbody></table></div><div class="acts"><button type="button" class="btn sm" data-act="auto">Apply oldest first</button><span class="mute small" id="alsum"></span></div>'
    : '<p class="mute">Nothing outstanding for this party. The whole amount will be recorded as an advance.</p>';
  allocSum();
}
function allocSum() { const el = $('#alsum'); if (!el) return; const d = S.doc; const tot = A.num(d.data.amount) + A.num(d.data.tds) + A.num(d.data.disc); const ap = (d.data.alloc || []).reduce((s, a) => s + A.num(a.amt), 0); el.textContent = 'Applied ' + A.m(ap * 100) + ' of ' + A.m(tot * 100) + (tot - ap > 0.004 ? ' · ' + A.m((tot - ap) * 100) + ' kept as advance' : ''); }

let pt;
function preview() { clearTimeout(pt); pt = setTimeout(async () => {
  const d = S.doc; const body = Object.assign({}, d, { data: clean(d.data) });
  let p; try { p = await A.post(A.c('/preview'), body); } catch (x) { if ($('#errs')) $('#errs').textContent = x.message; return; }
  if (!$('#pv') || S.doc !== d) return; S.prev = p; const tt = p.totals || {};
  $('#pv').innerHTML = p.lines.length ? '<table class="jtable"><thead><tr><th>Account</th><th class="r">Debit</th><th class="r">Credit</th></tr></thead><tbody>' + p.lines.map(l => '<tr><td>' + esc(l.account) + (l.memo ? '<small class="hint">' + esc(l.memo) + '</small>' : '') + '</td><td class="r">' + A.mz(l.dr) + '</td><td class="r">' + A.mz(l.cr) + '</td></tr>').join('') +
    '<tr class="tot"><td>Total</td><td class="r">' + A.m(p.lines.reduce((s, l) => s + l.dr, 0)) + '</td><td class="r">' + A.m(p.lines.reduce((s, l) => s + l.cr, 0)) + '</td></tr></tbody></table>' +
    (p.stock && p.stock.length ? '<h4>Stock movement</h4><table class="jtable"><tbody>' + p.stock.map(s => '<tr><td>' + esc(s.item) + '</td><td class="r">' + (s.qty > 0 ? '+' : '') + A.q(s.qty) + '</td><td class="r">' + A.m(s.value) + '</td></tr>').join('') + '</tbody></table>' : '')
    : '<p class="mute">Fill in the document to see the entry.</p>';
  const rows = [];
  if (LINE.includes(d.type)) { rows.push(['Amount before VAT', tt.net]); if (tt.vat) rows.push(['VAT', tt.vat]); if (tt.rcm) rows.push(['Reverse-charge VAT (self-assessed)', tt.rcm]); if (tt.round) rows.push(['Rounding', tt.round]); rows.push(['Total', tt.total, 'g']); if (tt.tds) { rows.push(['TDS withheld', -tt.tds]); rows.push(['Payable to supplier', tt.due, 'g']); } }
  else if (d.type === 'JNL' || d.type === 'OPEN') { rows.push(['Debits', tt.total], ['Credits', tt.cr || 0]); if ((tt.total || 0) !== (tt.cr || 0)) rows.push(['Difference', (tt.total || 0) - (tt.cr || 0), 'g neg']); }
  else if (tt.total != null) rows.push(['Total', tt.total, 'g']);
  $('#tot').innerHTML = '<div class="totbox">' + rows.map(r => '<div class="' + (r[2] || '') + '"><span>' + esc(r[0]) + '</span><span>' + A.m(r[1]) + '</span></div>').join('') + (LINE.includes(d.type) && tt.total && SALES.includes(d.type) ? '<div class="words mute">' + esc(A.words(tt.total)) + '</div>' : '') + '</div>' +
    (tt.lines && tt.lines.some(l => l.trace && l.trace.length) ? '<details class="trace"><summary>How tax was worked out</summary><ul>' + tt.lines.map((l, i) => l.trace.length ? '<li>Line ' + (i + 1) + ': ' + esc(l.trace.join('; ')) + '</li>' : '').join('') + '</ul></details>' : '');
  $('#errs').innerHTML = p.errors.map(e => '<div>' + esc(e.msg) + '</div>').join('');
  $('#warns').innerHTML = p.warnings.map(w => '<div class="banner warn">' + esc(w.msg) + '</div>').join('');
  amounts();
  const need = approvalFor(d, tt.total); $('#sp').textContent = need ? 'Save and submit for approval' : 'Save and post'; $('#pmsg').textContent = need ? 'This needs approval by another user before it is posted.' : '';
}, 250); }
function amounts() { const tt = S.prev && S.prev.totals; if (!tt || !tt.lines) return; const real = S.doc.data.lines ? S.doc.data.lines.map((l, i) => i).filter(i => keepLine(S.doc.data.lines[i])) : []; real.forEach((li, k) => { const el = $('#amt' + li); const c = tt.lines[k]; if (el && c) el.innerHTML = A.m(c.net + c.vat) + (c.tds ? '<small class="mute">TDS ' + A.m(c.tds) + '</small>' : ''); }); }
const keepLine = l => l && (l.item || l.acc || +l.rate || +l.dr || +l.cr || l.desc || +l.qty || +l.nrv);
function clean(D) { const o = JSON.parse(JSON.stringify(D)); if (o.lines) o.lines = o.lines.filter(keepLine).map(l => { const c = {}; Object.keys(l).forEach(k => { if (k[0] !== '_') c[k] = l[k]; }); if (c.kind === 'charge' && !c.landed) delete c.landedFor; return c; }); return o; }
function approvalFor(d, total) { const p = (A.boot.settings.approval || {})[d.type] || { mode: 'none' }; if (p.mode === 'always') return true; if (p.mode === 'above') return (total || 0) > Math.round(+p.amount * 100); return false; }
async function save(post) {
  const d = S.doc; if (!d.date) return A.toast('Enter a valid date.', true);
  if (post && S.prev && S.prev.errors.length) return A.toast(S.prev.errors[0].msg, true);
  const body = Object.assign({}, d, { data: clean(d.data) });
  const r = await A.post(A.c('/docs'), body); S.dirty = false; window.onbeforeunload = null;
  if (!post) { A.toast('Draft saved.'); return A.go('/doc/' + r.id); }
  try { const p = await A.post(A.c('/docs/' + r.id + '/submit'), {}); A.toast(p.status === 'posted' ? 'Posted ' + (p.number || '') + '.' : 'Submitted for approval.'); A.go('/doc/' + r.id); if (p.status === 'submitted') A.reboot(); }
  catch (x) { A.go('/doc/' + r.id); A.toast('Saved as draft, but not posted: ' + x.message, true); }
}

/* ============ VIEW ============ */
A.routes.doc = async (v, id) => {
  const d = await A.get(A.c('/docs/' + id)); A.curDocType = d.type; const t = d.type; const p = party(d.party_id); const D = d.data;
  const acts = []; const ro = A.ro(); const mine = d.created_by === A.me.user.name || d.submitted_by === A.me.user.name;
  if (d.status === 'draft' && !d.closed_reason && A.can('doc.create.' + t) && !ro) acts.push('<button class="btn" data-a="edit">Edit</button>', '<button class="btn pri" data-a="submit">' + (approvalFor(d, d.total) ? 'Submit for approval' : 'Post') + '</button>', '<button class="btn dan" data-a="delete">Delete draft</button>');
  if (d.status === 'submitted' && A.can('doc.approve') && !ro) acts.push('<button class="btn pri" data-a="approve"' + (mine && !A.boot.settings.allowSelfApproval ? ' disabled title="You cannot approve your own document"' : '') + '>Approve and post</button>', '<button class="btn" data-a="reject">Return to maker</button>');
  if (d.status === 'submitted' && A.can('doc.create.' + t) && !ro && mine) acts.push('<button class="btn dan" data-a="delete">Withdraw</button>');
  if (d.status === 'posted' && !ro) { if (t === 'INV' && A.can('doc.create.RCPT')) acts.push('<button class="btn" data-a="receive">Receive payment</button>'); if (t === 'BILL' && A.can('doc.create.PAY')) acts.push('<button class="btn" data-a="pay">Pay</button>'); if (t === 'INV' && A.can('doc.create.CN')) acts.push('<button class="btn" data-a="return">Sales return</button>'); if (t === 'BILL' && A.can('doc.create.DN')) acts.push('<button class="btn" data-a="return">Purchase return</button>'); if (A.can('doc.reverse')) acts.push('<button class="btn" data-a="reverse">Reverse…</button>'); if (A.can('doc.void')) acts.push('<button class="btn dan" data-a="void">Void…</button>'); }
  if (A.can('doc.create.' + t) && !ro && !['DEP', 'DISP'].includes(t)) acts.push('<button class="btn" data-a="copy">Copy</button>');
  acts.push('<button class="btn" data-a="print">Print</button>');
  const C = LINE.includes(t) || ['JNL', 'OPEN', 'ADJ', 'STR', 'NRV'].includes(t) ? cols(t).filter(c => c[2] !== 'amt' && c[2] !== 'cost') : [];
  const show = (c, l) => { const k = c[0]; const it = item(l.item); switch (c[2]) { case 'item': return esc(it ? it.name : ''); case 'wh': return esc((A.boot.warehouses.find(w => w.id === +l.wh) || {}).name || ''); case 'unit': return esc(it ? (l.unit === 'alt' ? it.alt_unit : it.unit) : ''); case 'acc': return esc(A.accName(l.acc)); case 'num': return k === 'qty' ? A.q(l[k]) : l[k] ? A.m(A.num(l[k]) * 100) : ''; case 'jparty': return esc(l.party ? (party(l.party) || {}).name : l.asset ? (A.boot.assets.find(a => a.id === +l.asset) || {}).name : ''); case 'tax': return esc(l.tax || (SALES.includes(t) ? A.boot.settings.vat.defaultSales : t === 'MIN' ? 'NOVAT' : A.boot.settings.vat.defaultPurch)); case 'tds': return esc(l.tds || ''); case 'kind': return { item: 'Item', exp: 'Expense', asset: 'Asset', charge: 'Charge' }[lineKind(l)] + (l.landed ? ' (landed)' : ''); case 'what': case 'whatx': return esc(it ? it.name : l.asset ? (A.boot.assets.find(a => a.id === +l.asset) || {}).name : A.accName(l.acc)); default: return esc(l[k] == null ? '' : l[k]); } };
  const info = [['Date', A.fdl(d.date)], ['Status', A.pill(d.status) + (d.closed_reason && d.closed_reason !== 'discarded' ? ' <span class="small mute">' + esc(d.closed_reason) + '</span>' : '')]];
  if (p) info.push([T(t).party === 'supplier' ? 'Supplier' : 'Party', '<a href="#/party/' + p.id + '">' + esc(p.name) + '</a>' + (p.pan ? ' <span class="mute small">PAN ' + esc(p.pan) + '</span>' : '')]);
  if (d.ref) info.push(['Reference', esc(d.ref)]); if (D.due) info.push(['Due', A.fd(D.due)]); if (D.bank) info.push(['Bank / cash', esc(A.accName(D.bank))]);
  if (D.against) info.push(['Against', '<a href="#/doc/' + D.against + '">original document</a>']); if (D.from && t === 'TRF') info.push(['From', esc(A.accName(D.from))]); if (D.to && t === 'TRF') info.push(['To', esc(A.accName(D.to))]);
  if (t === 'STR') info.push(['From', esc((A.boot.warehouses.find(w => w.id === +D.from) || {}).name)], ['To', esc((A.boot.warehouses.find(w => w.id === +D.to) || {}).name)]);
  if (t === 'ADJ') info.push(['Reason', esc(A.boot.adjReasons[D.reason] || D.reason)]);
  if (t === 'DISP') info.push(['Asset', esc((A.boot.assets.find(a => a.id === +D.asset) || {}).name)], ['Proceeds', A.m(A.num(D.proceeds) * 100)]);
  if (t === 'RCPT' || t === 'PAY') { info.push(['Amount', A.m(A.num(D.amount) * 100)]); if (+D.tds) info.push(['TDS', A.m(A.num(D.tds) * 100)]); if (+D.disc) info.push(['Discount', A.m(A.num(D.disc) * 100)]); }
  if (D.inclusive) info.push(['Rates', 'include VAT']);
  info.push(['Entered by', esc(d.created_by) + ' · ' + A.fdt(d.created_at)]); if (d.approved_by) info.push(['Approved by', esc(d.approved_by) + ' · ' + A.fdt(d.approved_at)]); if (d.posted_by) info.push(['Posted by', esc(d.posted_by) + ' · ' + A.fdt(d.posted_at)]);
  v.innerHTML = A.head(T(t).name + ' ' + (d.number || '(draft)'), d.narration ? esc(d.narration) : '', acts.join('')) +
    (d.closed_reason === 'discarded' ? '<div class="banner">This draft was discarded. It is kept because it has approval history.</div>' : '') +
    (d.status === 'submitted' ? '<div class="banner warn">Waiting for approval by a finance manager or owner' + (d.submitted_by ? ' · submitted by ' + esc(d.submitted_by) : '') + '.</div>' : '') +
    '<div class="two"><div class="card pad"><dl class="kv">' + info.map(i => '<dt>' + esc(i[0]) + '</dt><dd>' + i[1] + '</dd>').join('') + '</dl></div><div class="card pad"><div class="totbox big"><div class="g"><span>Total</span><span>Rs ' + A.m(d.total) + '</span></div></div>' + (SALES.includes(t) ? '<p class="small mute">' + esc(A.words(d.total)) + '</p>' : '') + '</div></div>' +
    (C.length && D.lines ? '<div class="card scroll mt"><table><thead><tr><th>#</th>' + C.map(c => '<th class="' + (c[2] === 'num' ? 'r' : '') + '">' + esc(c[1]) + '</th>').join('') + '</tr></thead><tbody>' + D.lines.map((l, i) => '<tr><td class="mute">' + (i + 1) + '</td>' + C.map(c => '<td class="' + (c[2] === 'num' ? 'r' : '') + '">' + show(c, l) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>' : '') +
    (t === 'DEP' ? '<div class="card pad mt">Assets: ' + (D.assets ? esc(D.assets.map(x => (A.boot.assets.find(a => a.id === x) || {}).name).join(', ')) : 'all active assets') + ' · up to ' + A.fd(D.to || d.date) + '</div>' : '') +
    (d.journalLines && d.journalLines.length ? '<h3 class="sub3">Journal ' + esc(d.journal ? d.journal.jno : '') + '</h3><div class="card scroll"><table><thead><tr><th>Account</th><th>Detail</th><th class="r">Debit</th><th class="r">Credit</th></tr></thead><tbody>' + d.journalLines.map(l => '<tr><td>' + esc(l.code + ' · ' + l.acc) + '</td><td class="small mute">' + esc(l.memo || '') + (l.tax_code ? ' · ' + esc(l.tax_code) : '') + (l.tds_code ? ' · TDS ' + esc(l.tds_code) : '') + '</td><td class="r">' + A.mz(l.dr) + '</td><td class="r">' + A.mz(l.cr) + '</td></tr>').join('') + '</tbody></table></div>' : '') +
    (d.approvals && d.approvals.length ? '<h3 class="sub3">Approval history</h3><div class="card scroll"><table><tbody>' + d.approvals.map(a => '<tr><td>' + A.fdt(a.at) + '</td><td><b>' + esc(a.action) + '</b></td><td>' + esc(a.user_name) + '</td><td class="mute">' + esc(a.comment || '') + '</td></tr>').join('') + '</tbody></table></div>' : '') +
    (d.audit && d.audit.length ? '<details class="mt"><summary>Change history (' + d.audit.length + ')</summary><div class="card scroll"><table><tbody>' + d.audit.map(a => '<tr><td class="nowrap">' + A.fdt(a.at) + '</td><td>' + esc(a.user_name) + '</td><td>' + esc(a.action) + '</td><td class="small mute">' + esc(a.reason || '') + '</td></tr>').join('') + '</tbody></table></div></details>' : '');
  v.querySelector('.acts').addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b) A.busy(b, () => act(b.dataset.a, d)); });
};
async function act(a, d) {
  const u = A.c('/docs/' + d.id);
  if (a === 'edit') return A.go('/edit/' + d.id);
  if (a === 'copy') return A.go('/copy/' + d.id);
  if (a === 'print') return A.printDoc(d);
  if (a === 'receive') return A.go('/new/RCPT?party=' + d.party_id);
  if (a === 'pay') return A.go('/new/PAY?party=' + d.party_id);
  if (a === 'return') return A.go('/new/' + (d.type === 'INV' ? 'CN' : 'DN') + '?against=' + d.id);
  if (a === 'submit') { const r = await A.post(u + '/submit'); A.toast(r.status === 'posted' ? 'Posted ' + (r.number || '') + '.' : 'Submitted for approval.'); await A.reboot(); return A.route(); }
  if (a === 'approve') { const c = await A.ask('Approve and post', 'Post this document to the books? It cannot be edited afterwards — only reversed.', { input: 'Comment (optional)', ok: 'Approve and post' }); if (c === null) return; await A.post(u + '/approve', { comment: c === 'ok' ? '' : c }); A.toast('Approved and posted.'); await A.reboot(); return A.route(); }
  if (a === 'reject') { const c = await A.ask('Return to maker', 'The document goes back to draft so the maker can correct it.', { reason: true, ok: 'Return' }); if (c === null) return; await A.post(u + '/reject', { comment: c }); A.toast('Returned to the maker.'); await A.reboot(); return A.route(); }
  if (a === 'delete') { const c = await A.ask('Delete draft', 'This draft has never been posted. Delete it?', { reason: true, ok: 'Delete', danger: true }); if (c === null) return; await A.api('DELETE', u + '?reason=' + encodeURIComponent(c)); A.toast('Deleted.'); return A.go('/docs/' + d.type); }
  if (a === 'void' || a === 'reverse') {
    const isV = a === 'void';
    const m = A.modal(isV ? 'Void ' + (d.number || '') : 'Reverse ' + (d.number || ''), '<p>' + (isV ? 'Voiding posts an exact opposite entry <b>on the original date</b>, so the document has no effect. The original stays in the books, marked void. Use this for documents entered in error in the current period.' : 'Reversing posts an exact opposite entry on the date you choose. Use this to correct a document from a period that is closed, or when the reversal should fall in a later period.') + '</p>' +
      (isV ? '' : A.field('Reversal date', A.di('id="rd"', A.boot.today))) + A.field('Reason (kept in the audit trail)', '<textarea id="rr" rows="2"></textarea>') + (!['DEP', 'DISP'].includes(d.type) ? '<label class="ck"><input type="checkbox" id="rc"> Also create a new draft copy so I can enter it correctly</label>' : '') + '<div class="errs"></div>',
      { size: 'small', foot: '<button class="btn" data-close>Cancel</button><button class="btn danger" id="ok">' + (isV ? 'Void' : 'Reverse') + '</button>' });
    m.querySelector('#ok').onclick = e => A.busy(e.target, async () => { const r = m.querySelector('#rr').value.trim(); if (!r) { m.querySelector('.errs').textContent = 'Give a reason.'; return; }
      try { const x = await A.post(u + '/reverse', { reason: r, void: isV, date: isV ? undefined : A.dv(m.querySelector('#rd')), copy: m.querySelector('#rc') && m.querySelector('#rc').checked }); m.close(); A.toast(isV ? 'Voided.' : 'Reversed.'); if (x.copy) A.go('/edit/' + x.copy.id); else A.route(); } catch (y) { m.querySelector('.errs').textContent = y.message; } });
  }
}

/* ============ PRINT ============ */
A.printDoc = function (d) {
  const s = A.boot.settings, tp = s.tpl, t = d.type, p = party(d.party_id) || {}; const D = d.data; const sales = SALES.includes(t);
  const title = t === 'INV' ? (s.vatReg ? tp.title : tp.titleNonVat) : t === 'CN' ? 'SALES RETURN (CREDIT NOTE)' : T(t).name.toUpperCase();
  const dt = A.bsMode() ? BS.fmtBs(d.date, 'iso') + ' BS' + (tp.dateBoth ? ' (' + d.date + ' AD)' : '') : d.date;
  let rows = '', tot = '';
  if (LINE.includes(t) && D.lines) {
    rows = '<table class="l"><thead><tr><th>#</th>' + (tp.showCode ? '<th>Code</th>' : '') + '<th>Particulars</th><th class="r">Qty</th>' + (tp.showUnit ? '<th>Unit</th>' : '') + '<th class="r">Rate</th>' + (tp.showDisc ? '<th class="r">Disc %</th>' : '') + '<th class="r">Amount</th></tr></thead><tbody>' +
      D.lines.map((l, i) => { const it = item(l.item); const q = l.kind === 'charge' || t === 'MIN' || t === 'MOUT' ? 1 : A.num(l.qty); const amt = Math.round(q * A.num(l.rate) * 100 * (1 - A.num(l.disc) / 100)); return '<tr><td>' + (i + 1) + '</td>' + (tp.showCode ? '<td>' + esc(it && it.code || '') + '</td>' : '') + '<td>' + esc((it ? it.name : l.asset ? 'Asset' : A.accName(l.acc).split(' · ')[1] || '') + (l.desc && (!it || l.desc !== it.name) ? ' — ' + l.desc : '')) + '</td><td class="r">' + A.q(q) + '</td>' + (tp.showUnit ? '<td>' + esc(it ? (l.unit === 'alt' ? it.alt_unit : it.unit) : '') + '</td>' : '') + '<td class="r">' + A.m(A.num(l.rate) * 100) + '</td>' + (tp.showDisc ? '<td class="r">' + (l.disc || '') + '</td>' : '') + '<td class="r">' + A.m(amt) + '</td></tr>'; }).join('') + '</tbody></table>';
    const jl = d.journalLines || []; const vat = jl.filter(l => /VAT/i.test(l.acc) && l.tax_code !== 'RCM').reduce((s2, l) => s2 + (sales ? l.cr - l.dr : l.dr - l.cr), 0) * (t === 'CN' || t === 'DN' ? -1 : 1);
    tot = '<table class="t"><tr><td>Taxable / net amount</td><td class="r">' + A.m(d.total - vat) + '</td></tr>' + (vat ? '<tr><td>VAT 13%</td><td class="r">' + A.m(vat) + '</td></tr>' : '') + '<tr class="g"><td>Total</td><td class="r">' + A.m(d.total) + '</td></tr></table>' + (tp.showWords ? '<p class="w">' + esc(A.words(d.total)) + '</p>' : '');
  } else if (d.journalLines) {
    rows = '<table class="l"><thead><tr><th>Account</th><th>Detail</th><th class="r">Debit</th><th class="r">Credit</th></tr></thead><tbody>' + d.journalLines.map(l => '<tr><td>' + esc(l.code + ' ' + l.acc) + '</td><td>' + esc(l.memo || '') + '</td><td class="r">' + A.mz(l.dr) + '</td><td class="r">' + A.mz(l.cr) + '</td></tr>').join('') + '</tbody></table>';
    tot = '<p class="w">Amount: Rs ' + A.m(d.total) + ' — ' + esc(A.words(d.total)) + '</p>';
  }
  const html = '<!doctype html><html><head><meta charset="utf-8"><title>' + esc((d.number || 'Draft') + ' ' + (p.name || '')) + '</title><style>@page{size:' + (tp.paper === 'A5' ? 'A5' : 'A4') + ';margin:12mm}body{font:' + (tp.fontSize || 13) + 'px/1.4 "IBM Plex Sans",Arial,sans-serif;color:#111;margin:0}h1{font-size:20px;margin:0;color:' + esc(tp.color) + '}.top{display:flex;justify-content:space-between;border-bottom:3px solid ' + esc(tp.color) + ';padding-bottom:8px;margin-bottom:10px}.co b{font-size:18px}.ttl{text-align:center;font-weight:700;letter-spacing:1px;margin:8px 0;font-size:15px}.meta{display:flex;justify-content:space-between;gap:20px;margin-bottom:10px}.meta div{flex:1}table{border-collapse:collapse;width:100%}table.l th,table.l td{border:1px solid #bbb;padding:5px 6px}table.l th{background:#f1eef3;text-align:left}.r{text-align:right}table.t{width:300px;margin-left:auto;margin-top:8px}table.t td{padding:4px 6px}table.t tr.g td{font-weight:700;border-top:2px solid #111}.w{font-style:italic}.foot{display:flex;justify-content:space-between;margin-top:40px}.sig{border-top:1px solid #111;padding-top:4px;width:200px;text-align:center}.small{font-size:11px;color:#555}' + (d.status !== 'posted' ? 'body:before{content:"' + (d.status === 'voided' ? 'VOID' : d.status === 'reversed' ? 'REVERSED' : 'DRAFT – NOT POSTED') + '";position:fixed;top:40%;left:10%;font-size:60px;color:rgba(200,0,0,.15);transform:rotate(-25deg)}' : '') + '</style></head><body>' +
    '<div class="top"><div class="co">' + (tp.logo ? '<img src="' + esc(tp.logo) + '" style="max-height:60px"><br>' : '') + '<b>' + esc(s.name) + '</b><br>' + esc(s.address) + (s.phone ? '<br>Phone ' + esc(s.phone) : '') + (s.email ? ' · ' + esc(s.email) : '') + '</div><div class="r">' + (s.pan ? (s.vatReg ? 'VAT' : 'PAN') + ' No: <b>' + esc(s.pan) + '</b><br>' : '') + (t === 'INV' ? esc(tp.copies || '') : '') + '</div></div>' +
    '<div class="ttl">' + esc(title) + '</div><div class="meta"><div>' + (p.name ? (sales ? 'Buyer' : 'Party') + ': <b>' + esc(p.name) + '</b><br>' + esc(p.address || '') + (p.pan ? '<br>PAN: ' + esc(p.pan) : '') : '') + '</div><div class="r">No: <b>' + esc(d.number || 'DRAFT') + '</b><br>Date: ' + esc(dt) + (d.ref ? '<br>Ref: ' + esc(d.ref) : '') + (D.due ? '<br>Due: ' + esc(A.fd(D.due)) : '') + '</div></div>' +
    rows + tot + (d.narration ? '<p>' + esc(d.narration) + '</p>' : '') + (t === 'INV' && tp.showBank && tp.bank ? '<p class="small">Bank: ' + esc(tp.bank) + '</p>' : '') + (t === 'INV' && tp.terms ? '<p class="small">' + esc(tp.terms) + '</p>' : '') +
    '<div class="foot"><div class="small">Prepared by ' + esc(d.created_by || '') + (d.posted_by ? ' · posted by ' + esc(d.posted_by) : '') + '</div><div class="sig">' + esc(tp.sign || 'Authorised signatory') + '</div></div>' + (t === 'INV' && tp.footer ? '<p class="small" style="text-align:center">' + esc(tp.footer) + '</p>' : '') + '</body></html>';
  const f = document.createElement('iframe'); f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'; document.body.appendChild(f);
  f.srcdoc = html; f.onload = () => { try { f.contentWindow.focus(); f.contentWindow.print(); } catch (e) { A.fail(e); } setTimeout(() => f.remove(), 60000); };
};
})();
