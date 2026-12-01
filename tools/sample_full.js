// サンプル画面（全数そろったら本数を緑に v141）のスクリーンショットを撮る。実行: node tools/sample_full.js <出力フォルダ>
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { load } = require('./gas_mock.js');

(async () => {
  const out = process.argv[2] || '.';
  const { ctx: c } = load();
  let html = fs.readFileSync(path.join(__dirname, '..', 'gas', 'Index.html'), 'utf8');
  const src = fs.readFileSync(path.join(__dirname, 'e2e_test.js'), 'utf8');
  const stub = eval(src.match(/const stub = (`[\s\S]*?`);/)[1]);
  html = html.replace('<head>', '<head>' + stub);
  c.setup();
  const A = c.createLot({ prefix: 'HXR', start: '16901', kind: '20kg' });
  const B = c.createLot({ prefix: 'HXR', start: '17001', kind: '20kg' });
  const D = c.createLot({ prefix: 'HEP', start: '89001', kind: '50kg' });
  const fill = (L, n, mass, miss) => {
    for (let i = 0; i < n; i++) {
      const sn = String(Number(L.start) + i).padStart(5, '0');
      if (miss.includes(i)) c.recordEntry({ lotId: L.lotId, serial: sn, mass: null, missing: true });
      else c.recordEntry({ lotId: L.lotId, serial: sn, mass: mass + (i % 3) / 10 });
    }
  };
  fill(A, 100, 16.5, [12, 57]);
  fill(B, 63, 16.5, []);
  fill(D, 100, 34.1, []);
  c.recordEntry({ lotId: D.lotId, serial: '89010', mass: 34.3, overwrite: 'dup' });
  const exe = '/opt/pw-browsers/chromium-1194/chrome-linux/chrome';
  const browser = await chromium.launch(fs.existsSync(exe) ? { executablePath: exe } : {});
  const page = await browser.newPage({ viewport: { width: 820, height: 1180 }, deviceScaleFactor: 2 });
  await page.exposeFunction('__gas', (fn, arg) => {
    try { const v = c[fn](JSON.parse(arg)); return JSON.stringify({ v: JSON.parse(JSON.stringify(v === undefined ? null : v)) }); }
    catch (e) { return JSON.stringify({ err: e.message }); }
  });
  await page.setContent(html); await page.waitForTimeout(1500);
  const top = await page.$eval('#activeLots', e => e.getBoundingClientRect().top + window.scrollY - 60);
  const bottom = await page.$eval('#fullWrap', e => e.getBoundingClientRect().bottom + window.scrollY + 10);
  await page.screenshot({ path: path.join(out, 'sample_home.png'), clip: { x: 0, y: top, width: 820, height: bottom - top }, fullPage: true });
  await page.selectOption('#fWorker', { index: 1 }); await page.waitForTimeout(200);
  await page.click('#btnStart'); await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(out, 'sample_entry.png'), clip: { x: 0, y: 0, width: 820, height: 560 } });
  await browser.close();
})();
