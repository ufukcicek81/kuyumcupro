const test = require('node:test'); const assert = require('node:assert/strict');
const { startStaticServer, createFakeFirebase, newDevice, launch } = require('./helpers');
test('gizli patron kasası: Ctrl+Shift+K ile kasadan nakit alınır, bilanço değişmez, PATRON carisi listelerde görünmez, iade edilir', async () => {
  const { server, url } = await startStaticServer(); const browser = await launch();
  try {
    const fb = createFakeFirebase(); const a = await newDevice(browser, url, fb);
    await a.waitForTimeout(1500);
    a.on('dialog', (d) => d.accept());
    const kasa = () => Number(((fb.db.state.cashAccounts || []).find((x) => x.id === 'KASA-TL') || {}).balance || 0);
    const openBal = async () => {
      if (await a.$('#modalRoot')) { await a.keyboard.press('Escape'); await a.waitForTimeout(200); }
      await a.evaluate(() => { const b = document.querySelector('[data-go="reports"],[data-route="reports"]'); b && b.click(); });
      await a.click('[data-pusula-report="balance_sheet"]');
    };
    const rem = async () => Number((await a.locator('.summary-row.total', { hasText: 'Kalan Sermaye' }).locator('strong').innerText()).replace(/[^\d,.-]/g, '').replace(/\./g, '').replace(',', '.'));
    await openBal(); const before = await rem();
    await a.keyboard.press('Escape'); await a.waitForTimeout(300);
    const k0 = kasa();
    await a.evaluate(() => document.querySelector('[data-go="dashboard"],[data-route="dashboard"]')?.click());
    await a.keyboard.press('Control+Shift+K');
    await a.waitForSelector('#ptAmount');
    await a.fill('#ptAmount', '1.500'); await a.fill('#ptDesc', 'deneme');
    await a.click('#modalConfirm');
    for (let i = 0; i < 40 && Math.abs(kasa() - (k0 - 1500)) > 0.01; i++) await a.waitForTimeout(250);
    assert.ok(Math.abs(kasa() - (k0 - 1500)) < 0.01, 'kasa 1.500 TL azalmalı');
    const p = fb.db.state.customers.find((c) => c.sysKeyV7 === 'patronV8');
    assert.ok(p && p.hiddenV8); assert.equal(Number(p.tlBalance), 1500);
    // Bilanço değişmez
    await openBal(); const after = await rem();
    assert.ok(Math.abs(after - before) < 0.02, `bilanço değişmemeli: ${before} → ${after}`);
    await a.keyboard.press('Escape'); await a.waitForTimeout(300);
    // Cari listesinde ve satış cari aramasında görünmez
    await a.evaluate(() => document.querySelector('[data-go="customers"],[data-route="customers"]')?.click());
    await a.waitForTimeout(500);
    assert.ok(!/(^|\n)\s*PATRON\s*(\n|$)/.test(await a.innerText('#cariCardGrid').catch(() => '')), 'PATRON cari listesinde görünmemeli');
    await a.evaluate(() => document.querySelector('[data-go="sales"],[data-route="sales"]')?.click());
    await a.waitForSelector('#saleCustomerList', { state: 'attached' });
    assert.ok(!(await a.$$eval('#saleCustomerList option', (o) => o.map((x) => x.value))).includes('PATRON'));
    // F10 Fişler ve Kasa / Banka hareketlerinde görünmez
    await a.evaluate(() => document.querySelector('[data-go="finance"],[data-route="finance"]')?.click());
    await a.waitForTimeout(500);
    assert.ok(!/PATRON/.test(await a.innerText('body')), 'Kasa / Banka hareketlerinde PATRON görünmemeli');
    await a.keyboard.press('F10'); await a.waitForTimeout(600);
    assert.ok(!/PATRON/.test(await a.innerText('body')), 'F10 Fişler listesinde PATRON görünmemeli');
    for (let i = 0; i < 3 && (await a.$('#modalRoot')); i++) { await a.evaluate(() => (document.getElementById('modalX') || document.getElementById('modalCancel'))?.click()); await a.waitForTimeout(300); }
    // İade
    await a.keyboard.press('Control+Shift+K'); await a.waitForSelector('#ptMode');
    await a.selectOption('#ptMode', 'iade'); await a.fill('#ptAmount', '1500'); await a.click('#modalConfirm');
    for (let i = 0; i < 40 && Math.abs(kasa() - k0) > 0.01; i++) await a.waitForTimeout(250);
    assert.ok(Math.abs(kasa() - k0) < 0.01, 'iade sonrası kasa eski haline dönmeli');
    assert.equal(Number(fb.db.state.customers.find((c) => c.sysKeyV7 === 'patronV8').tlBalance), 0);
    assert.deepEqual(a.errors, []);
  } finally { await browser.close(); server.close(); }
});
