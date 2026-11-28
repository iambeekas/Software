const { chromium } = require('playwright-core');
const B = process.env.B || 'http://localhost:8099'; const SH = '/tmp/e2e/shots/'; require('fs').mkdirSync(SH, { recursive: true });
const errs = []; let step = '';
const log = m => console.log('ok  ', m);
(async () => {
  const br = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const ctx = await br.newContext({ viewport: { width: 1360, height: 900 } }); const p = await ctx.newPage(); p.setDefaultTimeout(8000);
  p.on('pageerror', e => errs.push(step + ': ' + e.message)); p.on('console', m => { if (m.type() === 'error' && !/favicon|401|402|403|404|409|422/.test(m.text())) errs.push(step + ': console ' + m.text()); });
  p.on('dialog', d => d.accept());
  const S = async (n, f) => { step = n; try { await f(); } catch (e) { await p.screenshot({ path: SH + 'FAIL.png' }).catch(() => { }); console.log('view:', (await p.evaluate(() => [location.hash, document.querySelector('#app').hidden, document.querySelector('#screen').hidden, document.querySelector('#modals').children.length, (document.querySelector('#view')||{}).innerText.slice(0,200)]).catch(x => x.message))); throw e; } log(n); };
  const shot = n => p.screenshot({ path: SH + n + '.png', fullPage: false });
  const fill = (sel, v) => p.fill(sel, String(v));
  const bs = ad => p.evaluate(a => BS.fmtBs(a, 'iso'), ad);
  const noErr = async n => { const t = await p.textContent('#view'); if (/Something went wrong/.test(t)) throw new Error(n + ': ' + t.slice(0, 300)); };

  await S('open', async () => { await p.goto(B); await p.waitForSelector('#nm'); await shot('01-activate'); });
  await S('activate', async () => { await fill('#nm', 'Emerald Consulting'); await fill('#em', 'tarun@ecg.com'); await p.click('#f1 button.pri'); await p.waitForSelector('#f2:not([hidden])'); await p.waitForFunction(() => document.querySelector('#cd').value.length === 6); await p.click('#f2 button.pri'); await p.waitForSelector('#un'); });
  await S('owner', async () => { await fill('#nm', 'Tarun'); await fill('#un', 'tarun'); await fill('#em', 'tarun@ecg.com'); await fill('#pw', 'Strong#Pass2083'); await fill('#pw2', 'Strong#Pass2083'); await p.click('form button.pri'); await p.waitForSelector('#nc'); await shot('02-home'); });
  await S('create company', async () => { await p.click('#nc'); await fill('.dlg #n', 'Emerald Traders Pvt. Ltd.'); await fill('.dlg #p', '609876543'); await fill('.dlg #ad', 'Siddharthanagar-13, Rupandehi'); await p.click('.dlg #ok'); await p.waitForSelector('#nav a'); await p.waitForSelector('.kpis'); await noErr('dash'); await shot('03-dashboard'); });
  await S('customer', async () => { await p.goto(B + '/#/parties/customer'); await p.click('#newBtn'); await fill('.dlg [data-k=name]', 'Butwal Hardware'); await fill('.dlg [data-k=pan]', '301234567'); await p.click('.dlg #ok'); await p.waitForSelector('text=Butwal Hardware'); });
  await S('supplier', async () => { await p.goto(B + '/#/parties/supplier'); await p.click('#newBtn'); await fill('.dlg [data-k=name]', 'Kathmandu Steel'); await fill('.dlg [data-k=pan]', '500111222'); await p.click('.dlg #ok'); await p.waitForSelector('text=Kathmandu Steel'); });
  await S('items', async () => { await p.goto(B + '/#/items'); await p.click('#newBtn'); await fill('.dlg [data-k=name]', 'TMT Rod 12mm'); await fill('.dlg [data-k=unit]', 'kg'); await fill('.dlg [data-k=alt_unit]', 'bundle'); await fill('.dlg [data-k=conv]', '10'); await fill('.dlg [data-k=sales_price]', '125'); await fill('.dlg [data-k=purchase_price]', '98'); await p.click('.dlg #ok'); await p.waitForSelector('text=TMT Rod 12mm');
    await p.click('#newBtn'); await fill('.dlg [data-k=name]', 'Cement OPC'); await fill('.dlg [data-k=unit]', 'bag'); await fill('.dlg [data-k=sales_price]', '960'); await fill('.dlg [data-k=purchase_price]', '760'); await p.click('.dlg #ok'); await p.waitForSelector('text=Cement OPC'); });
  const today = await p.evaluate(() => A.boot.today); const d = n => new Date(Date.parse(today) - n * 864e5).toISOString().slice(0, 10);
  await S('bill with landed cost', async () => {
    await p.goto(B + '/#/new/BILL'); await p.waitForSelector('[data-h=party_id]');
    await p.fill('[data-h=date]', await bs(d(10))); await p.selectOption('[data-h=party_id]', { label: 'Kathmandu Steel' }); await fill('[data-h=ref]', 'KS-101');
    await p.selectOption('[data-l="0.item"]', { label: 'TMT Rod 12mm' }); await fill('[data-l="0.qty"]', '1000'); await p.fill('[data-l="0.rate"]', '100'); await p.press('[data-l="0.rate"]', 'Tab');
    await p.selectOption('[data-l="1.item"]', { label: 'Cement OPC' }); await fill('[data-l="1.qty"]', '200'); await p.fill('[data-l="1.rate"]', '750'); await p.press('[data-l="1.rate"]', 'Tab');
    await p.click('[data-act=addcharge]'); await p.waitForTimeout(200);
    const n = await p.$$eval('.lines tbody tr[data-i]', r => r.length); const ci = n - 1; await p.fill('[data-l="' + ci + '.rate"]', '9000'); await p.press('[data-l="' + ci + '.rate"]', 'Tab');
    await p.waitForTimeout(700); await shot('04-bill-editor');
    const errsT = await p.textContent('#errs'); if (errsT.trim()) throw new Error('bill errors: ' + errsT);
    await p.click('#sp'); await p.waitForSelector('text=Journal GL-'); await noErr('bill'); await shot('05-bill-posted'); });
  await S('invoice', async () => {
    await p.goto(B + '/#/new/INV'); await p.waitForSelector('[data-h=party_id]'); await p.fill('[data-h=date]', await bs(d(5)));
    await p.selectOption('[data-h=party_id]', { label: 'Butwal Hardware' });
    await p.selectOption('[data-l="0.item"]', { label: 'TMT Rod 12mm' }); await fill('[data-l="0.qty"]', '30'); await p.selectOption('[data-l="0.unit"]', 'alt'); await p.fill('[data-l="0.rate"]', '1300'); await p.press('[data-l="0.rate"]', 'Tab');
    await p.waitForTimeout(700); await shot('06-invoice-editor');
    await p.click('#sp'); await p.waitForSelector('text=INV-0001'); await noErr('inv'); await shot('07-invoice-posted'); });
  await S('receipt with TDS', async () => {
    await p.click('[data-a=receive]'); await p.waitForSelector('[data-alloc]'); await fill('[data-d=amount]', '43500'); await fill('[data-d=tds]', '570'); await p.press('[data-d=tds]', 'Tab');
    await p.click('[data-act=auto]'); await p.waitForTimeout(700); await shot('08-receipt'); await p.click('#sp'); await p.waitForSelector('text=Journal GL-'); });
  await S('negative stock blocked in editor', async () => {
    await p.goto(B + '/#/new/INV'); await p.waitForSelector('[data-h=party_id]'); await p.selectOption('[data-h=party_id]', { label: 'Butwal Hardware' });
    await p.selectOption('[data-l="0.item"]', { label: 'Cement OPC' }); await fill('[data-l="0.qty"]', '5000'); await p.press('[data-l="0.qty"]', 'Tab'); await p.waitForTimeout(800);
    const t = await p.textContent('#errs'); if (!/stock/i.test(t)) throw new Error('expected stock error, got: ' + t); await shot('09-negative-stock'); });
  await S('void invoice', async () => {
    await p.goto(B + '/#/docs/INV'); await p.click('text=INV-0001'); await p.waitForSelector('[data-a=void]');
    // receipt allocated → void should still work (reversal mirrors items) or be refused cleanly
    await p.click('[data-a=void]'); await fill('.dlg #rr', 'Test void'); await p.click('.dlg #ok'); await p.waitForTimeout(800); const msg = await p.textContent('.dlg .errs').catch(() => ''); if (msg) { console.log('     void refused:', msg); await p.click('.dlg [data-close]'); } });
  for (const r of ['tb', 'pl?cmp=1', 'bs?cmp=1', 'cf', 'fs', 'daybook', 'journal', 'aged', 'aged?ctrl=AP', 'vat', 'tds', 'stock', 'ppe', 'statement?party=1', 'stockledger?item=1', 'ledger?acc=2'])
    await S('report ' + r, async () => { await p.goto(B + '/#/r/' + r); await p.waitForFunction(() => !document.querySelector('#out .loading')); await noErr(r); if (r === 'fs' || r === 'bs?cmp=1') await shot('10-' + r.replace(/\W/g, '')); });
  for (const r of ['dash', 'inbox', 'banks', 'items', 'warehouses', 'accounts', 'assets', 'rates', 'periods', 'integrity', 'audit', 'users', 'sessions', 'settings', 'settings/vat', 'settings/app', 'settings/num', 'settings/inv', 'settings/pol', 'backup', 'licence', 'docs/BILL', 'party/1', 'item/1'])
    await S('page ' + r, async () => { await p.goto(B + '/#/' + r); await p.waitForTimeout(400); await p.waitForFunction(() => !document.querySelector('#view .loading')); await noErr(r); if (['integrity', 'audit', 'users'].includes(r)) await shot('11-' + r); });
  await S('integrity all pass', async () => { await p.goto(B + '/#/integrity'); await p.waitForSelector('#view .banner'); const t = await p.textContent('#view .banner'); if (!/All \d+ checks passed/.test(t)) throw new Error(t); });
  await S('new asset + depreciation editor', async () => { await p.goto(B + '/#/assets'); await p.click('#newBtn'); await fill('.dlg [data-k=name]', 'Delivery van'); await p.selectOption('.dlg [data-k=cost_acc]', { label: '1540 · Vehicles' }); await fill('.dlg [data-k=life]', '5'); await p.click('.dlg #ok'); await p.waitForTimeout(800); const er = await p.$('.dlg .errs'); if (er) throw new Error('asset form: ' + await er.textContent()); await p.waitForSelector('#view >> text=Delivery van'); await p.goto(B + '/#/new/DEP'); await p.waitForSelector('#allA'); });
  await S('journal editor', async () => { await p.goto(B + '/#/new/JNL'); await p.waitForSelector('[data-l="0.acc"]'); await p.selectOption('[data-l="0.acc"]', { index: 5 }); await fill('[data-l="0.dr"]', '100'); await p.press('[data-l="0.dr"]', 'Tab'); await p.waitForTimeout(500); });
  await S('help', async () => { await p.goto(B + '/#/dash'); await p.keyboard.press('F1'); await p.waitForSelector('#help:not([hidden]) .hcontent h1'); await fill('#hs', 'TDS'); await p.waitForTimeout(200); await shot('12-help'); await p.click('[data-hx]'); });
  // phone
  const m = await br.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); const q = await m.newPage(); q.on('pageerror', e => errs.push('mobile: ' + e.message));
  await m.addCookies((await ctx.cookies()));
  await S('mobile dashboard', async () => { await q.goto(B + '/#/dash'); await q.waitForSelector('.kpis'); await q.screenshot({ path: SH + '13-m-dash.png' }); });
  await S('mobile invoice editor', async () => { await q.goto(B + '/#/new/INV'); await q.waitForSelector('[data-h=party_id]'); await q.screenshot({ path: SH + '14-m-inv.png', fullPage: true }); });
  await S('mobile list + menu', async () => { await q.goto(B + '/#/docs/INV'); await q.waitForSelector('table'); await q.click('#burger'); await q.waitForTimeout(300); await q.screenshot({ path: SH + '15-m-menu.png' }); });
  await S('mobile report', async () => { await q.goto(B + '/#/r/bs'); await q.waitForSelector('.stmt'); await q.screenshot({ path: SH + '16-m-bs.png', fullPage: true }); });
  await br.close();
  if (errs.length) { console.log('\nSCRIPT ERRORS:\n' + errs.join('\n')); process.exit(1); }
  console.log('\nE2E PASSED');
})().catch(async e => { console.error('FAIL at', step, e.message.split('\n').slice(0,6).join(' / ')); if (errs.length) console.log('errors:', errs.join('\n')); process.exit(1); });
