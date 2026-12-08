// サンプル画面（v146 底黒を写真で取り込む）のスクリーンショット。実行: node tools/sample_soko.js <写真> <出力フォルダ>
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { load } = require('./gas_mock.js');
(async () => {
  const photo = process.argv[2], out = process.argv[3] || '.';
  const { ctx: c } = load();
  let html = fs.readFileSync(path.join(__dirname, '..', 'gas', 'Index.html'), 'utf8');
  const src = fs.readFileSync(path.join(__dirname, 'e2e_test.js'), 'utf8');
  html = html.replace('<head>', '<head>' + eval(src.match(/const stub = (`[\s\S]*?`);/)[1]));
  c.setup();
  c.createLot({ prefix: 'HEP', start: '95901', kind: '50kg' });
  c.PropertiesService.getScriptProperties().setProperty('ANTHROPIC_API_KEY', 'k');
  const rows = []; for (let i = 0; i < 100; i++) { const n = String(901 + i).slice(-3); rows.push({ number: n, mark: n === '950' ? 'blank' : n === '970' ? 'unclear' : 'circle' }); }
  c.UrlFetchApp = { fetch: () => ({ getResponseCode: () => 200, getContentText: () => JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ prefix: 'HEP', start: '81901', end: '82000', rows, note: '右上に「軽量」の丸印' }) }] }) }) };
  const exe = '/opt/pw-browsers/chromium-1194/chrome-linux/chrome';
  const browser = await chromium.launch(fs.existsSync(exe) ? { executablePath: exe } : {});
  const page = await browser.newPage({ viewport: { width: 820, height: 1180 }, deviceScaleFactor: 2 });
  await page.exposeFunction('__gas', (fn, arg) => {
    try { const v = c[fn](JSON.parse(arg)); return JSON.stringify({ v: JSON.parse(JSON.stringify(v === undefined ? null : v)) }); }
    catch (e) { return JSON.stringify({ err: e.message }); }
  });
  await page.setContent(html); await page.waitForTimeout(1200);
  await page.setInputFiles('#fSokoPhoto', photo); await page.waitForTimeout(2000);
  const el = await page.$('#sokoCard');
  await el.screenshot({ path: path.join(out, 'sample_soko.png') });
  await browser.close();
})();
