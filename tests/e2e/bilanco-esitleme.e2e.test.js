const test = require('node:test'); const assert = require('node:assert/strict');
const { startStaticServer, createFakeFirebase, newDevice, launch } = require('./helpers');
test('bilanço eşitle / geri al', async () => {
  const { server, url } = await startStaticServer(); const browser = await launch();
  try {
    const fb = createFakeFirebase(); const a = await newDevice(browser, url, fb);

    await a.click('[data-go="reports"]').catch(async()=>{ await a.evaluate(()=>{const b=[...document.querySelectorAll('[data-go]')].find(x=>/rapor/i.test(x.textContent)); b&&b.click();}); });
    await a.click('[data-pusula-report="balance_sheet"]');
    const rem = async () => Number((await a.locator('.summary-row.total', { hasText: 'Kalan Sermaye' }).locator('strong').innerText()).replace(/[^\d,.-]/g,'').replace(/\./g,'').replace(',','.'));
    const before = await rem(); console.log('önce', before);
    const stockBefore = JSON.stringify([fb.db.state?.openStocks, fb.db.state?.scrapStocks, fb.db.state?.cashAccounts]);
    await a.click('#balEqV8'); await a.fill('#beqTarget', String(before + 123.45));
    await a.click('#modalConfirm'); await a.waitForTimeout(500);
    const after = await rem(); console.log('eşitleme sonrası', after);
    assert.ok(Math.abs(after - (before + 123.45)) < 0.02);
    assert.ok(await a.locator('#balEqUndoV8').isVisible());
    await a.click('#balEqUndoV8'); await a.waitForTimeout(500);
    const back = await rem(); console.log('geri alındı', back);
    assert.ok(Math.abs(back - before) < 0.02);
    assert.equal(await a.locator('#balEqUndoV8').count(), 0);
    await a.waitForTimeout(6000);
    assert.equal(JSON.stringify([fb.db.state?.openStocks, fb.db.state?.scrapStocks, fb.db.state?.cashAccounts]), stockBefore, 'stok/kasa değişmemeli');
    assert.deepEqual(a.errors, []);
  } finally { await browser.close(); server.close(); }
});
