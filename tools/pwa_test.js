// 自分たちのサイト版（pwa/public）を、Apps Script API の代わりに gas_mock で動かして確かめる。実行: node tools/pwa_test.js
const fs = require('fs');
const path = require('path');
const http = require('http');
const { chromium } = require('playwright');
const { load } = require('./gas_mock.js');
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok }); console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (ok || detail === undefined ? '' : '  → ' + detail)); };

(async () => {
  require('child_process').execSync('node ' + path.join(__dirname, 'build_pwa.js'));
  const root = path.join(__dirname, '..', 'pwa', 'public');
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png' };
  const srv = http.createServer((req, res) => {
    const f = path.join(root, decodeURIComponent(req.url.split('?')[0]).replace(/\/$/, '/index.html'));
    if (!f.startsWith(root) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); res.end(fs.readFileSync(f));
  }).listen(0);
  const URL0 = 'http://localhost:' + srv.address().port + '/';
  const { ctx } = load();
  ctx.setup();
  ctx.createLot({ prefix: 'HPW', start: '45001', kind: '50kg' });
  const calls = [];
  let down = false, expired = false, refuseSerial = '', busy = false, email = 'tester@nodagumi40.com';
  const browser = await chromium.launch(fs.existsSync('/opt/pw-browsers/chromium') ? {} : {});
  const context = await browser.newContext({ viewport: { width: 1180, height: 820 } });
  // このテストは「受付口なし（Apps Script API に直接）」の動きを見る（受付口あり＝合鍵は tools/gateway_test.js）
  await context.route(URL0 + 'config.js', r => r.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(path.join(root, 'config.js'), 'utf8').replace(/gatewayUrl: '[^']*'/, "gatewayUrl: ''") }));
  await context.route('https://openidconnect.googleapis.com/**', r => r.fulfill({ json: { email } }));
  await context.route('https://accounts.google.com/**', r => { calls.push('LOGIN ' + r.request().url()); r.fulfill({ body: 'login page' }); });
  await context.route('https://script.googleapis.com/**', async r => {
    if (down) return r.abort('internetdisconnected');
    if (expired || r.request().headers()['authorization'] !== 'Bearer tok-1') return r.fulfill({ status: 401, json: { error: { code: 401, message: 'auth' } } });
    const b = JSON.parse(r.request().postData());
    calls.push(b.function);
    if (busy && b.function === 'recordEntries') return r.fulfill({ json: { done: true, response: { result: { results: [], error: 'スプレッドシート のサービスに接続できなくなりました。', errorClientId: '' } } } });
    if (refuseSerial && b.function === 'recordEntries') {   // この番号だけサーバーが断る（完了済みロットへの入力）
      const out = { results: [], error: '', errorClientId: '' };
      for (const e of b.parameters[0]) {
        if (e.serial === refuseSerial) { out.error = 'このロットは完了済みです: HPW45001'; out.errorClientId = e.clientId; break; }
        out.results.push(ctx.recordEntries([e]).results[0]);
      }
      return r.fulfill({ json: { done: true, response: { result: JSON.parse(JSON.stringify(out)) } } });
    }
    try { const v = ctx[b.function].apply(ctx, b.parameters || []); r.fulfill({ json: { done: true, response: { '@type': 'type.googleapis.com/google.apps.script.v1.ExecutionResponse', result: JSON.parse(JSON.stringify(v === undefined ? null : v)) } } }); }
    catch (e) { r.fulfill({ json: { done: true, error: { code: 3, message: 'ScriptError', details: [{ errorMessage: e.message, errorType: 'ScriptError' }] } } }); }
  });
  const errs = [];
  const open = async () => {
    const p = await context.newPage(); p.on('pageerror', e => errs.push(e.message));
    await p.goto(URL0); await p.waitForTimeout(1200); return p;
  };
  const setAuth = (p, exp) => p.evaluate(a => localStorage.setItem('lpg.pwa.auth', JSON.stringify(a)), { token: 'tok-1', exp, email: 'tester@nodagumi40.com' });

  // ログインしていないとログイン画面
  let p = await open();
  check('ログインしていないとログイン画面を出す', await p.isVisible('#pwaLogin') && (await p.textContent('#pwaLogin')).includes('nodagumi40.com'));
  await setAuth(p, Date.now() + 3600e3); await p.close();

  // ログイン済み: 今の画面がそのまま動く（Apps Script の関数を API で呼ぶ）
  p = await open();
  check('ログイン済みならログイン画面は出ない', !(await p.isVisible('#pwaLogin')));
  check('今の画面がそのまま出て、ロットを読む（getBootstrap などを API で呼ぶ）', (await p.textContent('#activeLots')).includes('HPW45001') && calls.length > 0, calls.join(','));
  await p.selectOption('#fWorker', { index: 1 });
  await p.evaluate(() => { const c = document.getElementById('dateOkMode'); c.checked = false; c.dispatchEvent(new Event('change')); });
  await p.click('#btnStart'); await p.waitForTimeout(300);
  const key = async s => { for (const c of s) await p.keyboard.press('Numpad' + c); await p.waitForTimeout(400); };
  await key('023'); await key('348'); await p.waitForTimeout(800);
  const lg = () => { const s = ctx.SpreadsheetApp.getActiveSpreadsheet().getSheetByName('入力記録'); return s.getRange(2, 1, Math.max(1, s.getLastRow() - 1), 18).getValues().filter(r => r[2] === 'HPW45001'); };
  check('入力するとAPIで保存される', lg().length === 1 && lg()[0][7] === 34.8, JSON.stringify(lg()));

  // 電波なしで入力 → アプリを閉じる → 開き直すと続きを送る（iPadに残る）
  down = true;
  await key('024'); await key('347'); await key('025'); await key('346'); await p.waitForTimeout(800);
  const q = await p.evaluate(() => JSON.parse(localStorage.getItem('lpg.queue') || '[]').length);
  const dev1 = await p.evaluate(() => localStorage.getItem('lpg.devId'));
  check('電波なしの入力はiPadに残る（送信待ち2本）', q === 2 && lg().length === 1, q);
  await p.close();
  down = false;
  p = await open(); await p.waitForTimeout(2500);
  check('閉じて開き直すと、残っていた入力を送る', lg().length === 3, lg().length);
  check('開き直してもこのiPadの印は同じ', dev1 && dev1 === await p.evaluate(() => localStorage.getItem('lpg.devId')));
  await p.close();

  // 送れていない入力がたまったら赤い帯で知らせる（試験用に2本で出す）
  down = true;
  await context.addInitScript(() => { window.__unsentMax = 2; });
  p = await open();
  await p.selectOption('#fWorker', { index: 1 });
  await p.evaluate(() => { const c = document.getElementById('dateOkMode'); c.checked = false; c.dispatchEvent(new Event('change')); });
  await p.click('#btnStart'); await p.waitForTimeout(300);
  const key2 = async s => { for (const c of s) await p.keyboard.press('Numpad' + c); await p.waitForTimeout(400); };
  await key2('030'); await key2('341');
  check('1本ではまだ警告を出さない', await p.isHidden('#unsentAlarm'));
  await key2('031'); await key2('342'); await p.waitForTimeout(300);
  check('たまったら赤い帯で知らせる（本数と、消さないでの一言・音は出さない）', await p.isVisible('#unsentAlarm') && (await p.textContent('#unsentAlarmText')).includes('送れていない入力が 2 本'), await p.textContent('#unsentAlarmText'));
  down = false;
  if (await p.locator('#queue button.btn').count()) await p.locator('#queue button.btn').first().click();   // 「再送」
  await p.waitForTimeout(3000);
  check('送れたら赤い帯は消える', await p.isHidden('#unsentAlarm') && lg().length === 5, lg().length);
  await p.waitForTimeout(2500);
  { const es = ctx.SpreadsheetApp.getActiveSpreadsheet().getSheetByName('_送信エラー');
    const rows = es ? es.getRange(2, 1, Math.max(1, es.getLastRow() - 1), 11).getValues().filter(r => r[2]) : [];
    check('送れなかった理由の記録を、つながったらサーバーの「_送信エラー」に送る（端末の印つき）', rows.length >= 1 && String(rows[0][2]).startsWith('d') && String(rows[0][6]).length > 0, JSON.stringify(rows.slice(0, 2)));
    const n1 = rows.length; await p.evaluate(() => localStorage.removeItem('lpg.errlog.sent')); await p.waitForTimeout(500);
    ctx.reportClientErrors({ devId: rows[0][2], list: [{ t: rows[0][5].getTime(), msg: 'x' }] });
    const rows2 = es.getRange(2, 1, Math.max(1, es.getLastRow() - 1), 11).getValues().filter(r => r[2]);
    check('同じ記録を2回送っても重ねない', rows2.length === n1, rows2.length + ' vs ' + n1); }
  await p.close();

  // ログインから戻ってきたら、入力画面にいた人は入力画面に戻す
  { const pr = await context.newPage(); await pr.goto(URL0);
    await setAuth(pr, Date.now() + 3600e3);
    await pr.evaluate(() => localStorage.setItem('lpg.pwa.resume', JSON.stringify({ entry: true, at: Date.now() })));
    await pr.close();
    p = await open(); await p.waitForTimeout(2500);
    check('ログインから戻ったら入力画面に戻る', !(await p.evaluate(() => document.getElementById('entry').classList.contains('hidden'))));
    check('戻したら覚えた画面は消す（次に開いたときは普通に始まる）', (await p.evaluate(() => localStorage.getItem('lpg.pwa.resume'))) === 'null');
    await p.close(); }

  // 切れる前に取り直す: 残りが少なく、手が止まっていて、送信待ちがなければ黙ってログインし直す（入力画面にいたことを覚える）
  { const pr = await context.newPage(); await pr.goto(URL0);
    await setAuth(pr, Date.now() + 5 * 60000);
    await pr.evaluate(() => { localStorage.setItem('lpg.pwa.lastLogin', '0'); localStorage.removeItem('lpg.queue'); });
    await pr.close();
    calls.length = 0;
    p = await open();
    await p.selectOption('#fWorker', { index: 1 });
    await p.click('#btnStart'); await p.waitForTimeout(12000);
    check('切れる前に、手が止まったら黙ってログインし直す（prompt=none）', calls.some(c => c.startsWith('LOGIN') && c.includes('prompt=none')), calls.join(' | ').slice(0, 200));
    const rs = await context.newPage(); await rs.goto(URL0 + 'no-such-page');   // アプリを開かずに（戻す処理を動かさずに）保存を読む
    const rv = await rs.evaluate(() => localStorage.getItem('lpg.pwa.resume')); await rs.close();
    check('ログインに行く前に、入力画面にいたことを覚える', !!rv && JSON.parse(rv).entry === true, rv);
    await p.close().catch(() => {}); }

  // 入力中にログインの期限が切れても、赤い「保存に失敗」にせず、自動で送ると出す（入れ直してダブりにしない）
  const freshAuth = async () => { const x = await context.newPage(); await x.goto(URL0 + 'no-such-page'); await setAuth(x, Date.now() + 3600e3); await x.evaluate(() => { localStorage.removeItem('lpg.queue'); localStorage.removeItem('lpg.pwa.resume'); localStorage.setItem('lpg.pwa.lastLogin', String(Date.now())); }); await x.close(); };
  await freshAuth();
  { p = await open();
    await p.selectOption('#fWorker', { index: 1 });
    await p.evaluate(() => { const c = document.getElementById('dateOkMode'); c.checked = false; c.dispatchEvent(new Event('change')); });
    await p.click('#btnStart'); await p.waitForTimeout(300);
    expired = true;
    const k = async s => { for (const c of s) await p.keyboard.press('Numpad' + c); await p.waitForTimeout(400); };
    await k('040'); await k('343'); await p.waitForTimeout(1000);
    const qt = await p.textContent('#queue'), qc = await p.getAttribute('#queue', 'class');
    check('期限切れで送れないときは「ログインし直しています…入れ直さないで」と出す（赤くしない）', qt.includes('ログインし直しています') && qt.includes('入れ直さない') && !qc.includes('err'), qc + ' ' + qt);
    await p.close(); expired = false; }

  // 開き直して送信待ちを戻したら、一覧に入力済みとして出し、同じ番号を入れると「入力済み」と出す
  { await freshAuth(); down = true;
    p = await open();
    await p.selectOption('#fWorker', { index: 1 });
    await p.evaluate(() => { const c = document.getElementById('dateOkMode'); c.checked = false; c.dispatchEvent(new Event('change')); });
    await p.click('#btnStart'); await p.waitForTimeout(300);
    const k = async s => { for (const c of s) await p.keyboard.press('Numpad' + c); await p.waitForTimeout(400); };
    await k('041'); await k('344'); await p.waitForTimeout(800);
    await p.close();
    p = await open();
    await p.selectOption('#fWorker', { index: 1 });
    await p.click('#btnStart'); await p.waitForTimeout(500);
    const k2 = async s => { for (const c of s) await p.keyboard.press('Numpad' + c); await p.waitForTimeout(400); };
    await k2('041');
    const nt = await p.textContent('#notice');
    check('開き直したあと、送信待ちの番号を入れると「入力済み」と出る（ダブりにしない）', nt.includes('入力済み'), nt);
    await p.keyboard.press('Escape').catch(() => {});
    down = false;
    await p.close(); }

  // 断られた入力はよけて、後ろの入力は送り続ける。閉じて開き直しても残っていて、「破棄」で消せる（12/21 16:41 の1本で549本が止まった）
  { await freshAuth(); refuseSerial = '45050';
    p = await open();
    await p.selectOption('#fWorker', { index: 1 });
    await p.evaluate(() => { const c = document.getElementById('dateOkMode'); c.checked = false; c.dispatchEvent(new Event('change')); });
    await p.click('#btnStart'); await p.waitForTimeout(300);
    const k = async s => { for (const c of s) await p.keyboard.press('Numpad' + c); await p.waitForTimeout(400); };
    const before = lg().length;
    await p.evaluate(() => { const c = document.getElementById('shortMode'); if (c.checked) { c.checked = false; c.dispatchEvent(new Event('change')); } });
    await k('050'); await k('341'); await k('051'); await k('342'); await p.waitForTimeout(1500);
    check('断られた1本はよけて、次の入力は保存される', lg().length === before + 1 && lg().some(r => String(r[4]).endsWith('5051')) && (await p.textContent('#queue')).includes('送れなかった入力 1 本'), before + ' ' + JSON.stringify(lg().map(r => r[4])) + ' ' + await p.textContent('#queue'));
    await p.close(); refuseSerial = '';
    p = await open();
    check('閉じて開き直しても、よけた入力は残っていて知らせる', (await p.textContent('#queue')).includes('送れなかった入力 1 本') && await p.isVisible('#unsentAlarm'), await p.textContent('#queue'));
    await p.selectOption('#fWorker', { index: 1 }); await p.click('#btnStart'); await p.waitForTimeout(300);
    await p.click('#queue .rejDrop'); await p.waitForTimeout(800);
    check('「この入力を破棄」で消え、iPadからも消える', !(await p.textContent('#queue')).includes('送れなかった') && await p.evaluate(() => !localStorage.getItem('lpg.rejected')), await p.textContent('#queue'));
    await p.close(); }

  // 送れずに止まっている間も、送れなかった理由はサーバーに届ける（12/22 朝、止まっていたのに見張りで気づけなかった）
  { await freshAuth(); busy = true;
    const es = () => { const sh = ctx.SpreadsheetApp.getActiveSpreadsheet().getSheetByName('_送信エラー'); return sh ? sh.getRange(2, 1, Math.max(1, sh.getLastRow() - 1), 11).getValues().filter(r => String(r[6]).includes('サービスに接続')).length : 0; };
    const n0 = es();
    await context.addInitScript(() => { window.__errlogMs = 1500; window.__sendTimeoutMs = 800; });
    p = await open();
    await p.selectOption('#fWorker', { index: 1 });
    await p.evaluate(() => { const c = document.getElementById('dateOkMode'); c.checked = false; c.dispatchEvent(new Event('change')); const s = document.getElementById('shortMode'); if (s.checked) { s.checked = false; s.dispatchEvent(new Event('change')); } });
    await p.click('#btnStart'); await p.waitForTimeout(300);
    const k = async s => { for (const c of s) await p.keyboard.press('Numpad' + c); await p.waitForTimeout(400); };
    await k('060'); await k('341'); await p.waitForTimeout(4000);
    const qn = await p.evaluate(() => JSON.parse(localStorage.getItem('lpg.queue') || '[]').length);
    check('送れずに止まっている間も、理由の記録はサーバーに届く', qn === 1 && es() > n0, qn + ' / ' + n0 + '→' + es());
    busy = false; await p.waitForTimeout(2500);
    check('止まっていた入力は、直ったら送られる', await p.evaluate(() => !localStorage.getItem('lpg.queue')));
    await p.close(); }

  // ログインの期限切れ: 前にログインした人なら、黙ってログインし直す（prompt=none）
  const p0 = await context.newPage(); await p0.goto(URL0); await setAuth(p0, Date.now() - 1000);
  await p0.evaluate(() => localStorage.setItem('lpg.pwa.lastLogin', '0')); await p0.close();
  calls.length = 0;
  p = await context.newPage(); await p.goto(URL0).catch(() => {}); await p.waitForTimeout(1500);
  check('期限切れなら黙ってログインし直す（prompt=none・会社のドメイン指定）', calls.some(c => c.startsWith('LOGIN') && c.includes('prompt=none') && c.includes('hd=nodagumi40.com')), calls.join(' | ').slice(0, 300));
  await p.close();

  // 会社以外のアカウントは入れない
  email = 'someone@gmail.com';
  const p1 = await context.newPage(); await p1.goto(URL0); await setAuth(p1, Date.now() + 3600e3); await p1.close();
  p = await open();
  check('会社以外のアカウントは入れない', await p.isVisible('#pwaLogin') && (await p.textContent('#pwaLogin')).includes('会社のアカウント'));
  await p.close();

  check('ページでJSエラーなし', errs.length === 0, errs.join(' / '));
  await browser.close(); srv.close();
  const failed = results.filter(r => !r.ok).length;
  console.log('\n' + (results.length - failed) + ' / ' + results.length + ' PASS');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
