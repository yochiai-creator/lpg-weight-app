// 合鍵の受付口（gateway/Code.js）と、サイト版の合鍵モード（pwa/public/bridge.js）を確かめる。実行: node tools/gateway_test.js
const fs = require('fs'), path = require('path'), http = require('http'), vm = require('vm');
const { chromium } = require('playwright');
const { load } = require('./gas_mock.js');
const results = [];
const check = (name, ok, detail) => { results.push({ ok }); console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (ok || detail === undefined ? '' : '  → ' + detail)); };

// ---- 受付口を Node で動かす（本番の関数の呼び出しは gas_mock に渡す）
const { ctx: main } = load(); main.setup();
main.createLot({ prefix: 'HGW', start: '71001', kind: '50kg' });
const props = {}; let userinfo = { email: 'tester@nodagumi40.com', email_verified: true }; let lastRun = null;
const gw = {
  console, JSON, Date, Math, String, Object,
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; }, getProperties: () => Object.assign({}, props) }) },
  Utilities: { getUuid: () => require('crypto').randomUUID(), computeDigest: (a, s) => Array.from(require('crypto').createHash('sha256').update(s).digest()), base64EncodeWebSafe: b => Buffer.from(b).toString('base64url'), DigestAlgorithm: { SHA_256: 1 }, Charset: { UTF_8: 1 } },
  ScriptApp: { getOAuthToken: () => 'owner-token' },
  ContentService: { MimeType: { JSON: 'json' }, createTextOutput: t => ({ t, setMimeType() { return this; } }) },
  UrlFetchApp: { fetch: (url, o) => {
    if (url.includes('userinfo')) return { getResponseCode: () => (o.headers.Authorization === 'Bearer good' ? 200 : 401), getContentText: () => JSON.stringify(userinfo) };
    const b = JSON.parse(o.payload); lastRun = { url, auth: o.headers.Authorization, b };
    try { const v = main[b.function].apply(main, JSON.parse(JSON.stringify(b.parameters))); return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ done: true, response: { result: JSON.parse(JSON.stringify(v === undefined ? null : v)) } }) }; }
    catch (e) { return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ done: true, error: { details: [{ errorMessage: e.message }] } }) }; }
  } }
};
vm.createContext(gw); vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'gateway', 'Code.js'), 'utf8'), gw);
const post = body => JSON.parse(gw.doPost({ postData: { contents: JSON.stringify(body) } }).t);

(async () => {
  check('受付口: 通行証がだめなら合鍵を渡さない', post({ op: 'register', token: 'bad' }).error === 'login_required');
  userinfo = { email: 'x@gmail.com', email_verified: true };
  check('受付口: 会社以外のアカウントには合鍵を渡さない', post({ op: 'register', token: 'good' }).error === 'domain');
  userinfo = { email: 'tester@nodagumi40.com', email_verified: true };
  const reg = post({ op: 'register', token: 'good', device: '試験iPad', devId: 'dtest1' });
  check('受付口: 会社のアカウントなら合鍵を渡す（合鍵そのものは保存しない）', !!reg.key && reg.key.length > 40 && !JSON.stringify(props).includes(reg.key));
  check('受付口: 合鍵がないと何もできない', post({ op: 'run', key: 'x'.repeat(50), fn: 'getClaims' }).error === 'key_invalid');
  check('受付口: 画面が使わない関数は呼べない', post({ op: 'run', key: reg.key, fn: 'setup' }).error === 'fn_not_allowed');
  const r1 = post({ op: 'run', key: reg.key, fn: 'getBootstrapLite', noArg: true });
  check('受付口: 合鍵があれば本番の関数を「デプロイした人」として viaGateway 経由で呼ぶ', r1.result && r1.result.lots.some(l => l.lotId === 'HGW71001') && lastRun.auth === 'Bearer owner-token' && lastRun.url.includes('17mOYxTzPwzIsrILrYL7pH0Rn') && lastRun.b.function === 'viaGateway' && lastRun.b.parameters[0].account === 'tester@nodagumi40.com', JSON.stringify(lastRun && lastRun.b).slice(0, 200));
  const r2 = post({ op: 'run', key: reg.key, fn: 'getLot', arg: 'NOLOT' });
  check('受付口: 本番の関数のエラーはそのまま返す', r2.error === 'script' && !!r2.message, JSON.stringify(r2));
  check('受付口: 端末の名前で合鍵を無効にできる', gw.revokeDeviceKeys('試験iPad') === 1 && post({ op: 'run', key: reg.key, fn: 'getClaims' }).error === 'key_invalid');

  // ---- サイト版の合鍵モード（受付口はこの Node の gw を使う）
  require('child_process').execSync('node ' + path.join(__dirname, 'build_pwa.js'));
  const root = path.join(__dirname, '..', 'pwa', 'public');
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png' };
  const srv = http.createServer((req, res) => {
    const f = path.join(root, decodeURIComponent(req.url.split('?')[0]).replace(/\/$/, '/index.html'));
    if (!f.startsWith(root) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); res.end(fs.readFileSync(f));
  }).listen(0);
  const URL0 = 'http://localhost:' + srv.address().port + '/';
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1180, height: 820 } });
  let gwDown = false, gwCalls = 0, logins = [];
  await context.route(URL0 + 'config.js', r => r.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(path.join(root, 'config.js'), 'utf8').replace(/gatewayUrl: '[^']*'/, "gatewayUrl: 'https://gw.test/exec'") }));
  await context.route('https://gw.test/**', r => { if (gwDown) return r.abort('internetdisconnected'); gwCalls++; r.fulfill({ contentType: 'application/json', body: JSON.stringify(post(JSON.parse(r.request().postData()))) , headers: { 'Access-Control-Allow-Origin': '*' } }); });
  await context.route('https://openidconnect.googleapis.com/**', r => r.fulfill({ json: { email: 'tester@nodagumi40.com' } }));
  await context.route('https://accounts.google.com/**', r => { logins.push(r.request().url()); r.fulfill({ body: 'login' }); });
  await context.route('https://script.googleapis.com/**', r => { check('合鍵モードでは Apps Script API に直接送らない', false); r.abort(); });
  const errs = [];
  const open = async () => { const p = await context.newPage(); p.on('pageerror', e => errs.push(e.message)); await p.goto(URL0); await p.waitForTimeout(1500); return p; };
  const setLS = async (obj) => { const x = await context.newPage(); await x.goto(URL0 + 'no-such-page'); await x.evaluate(o => { Object.keys(o).forEach(k => o[k] === null ? localStorage.removeItem(k) : localStorage.setItem(k, o[k])); }, obj); await x.close(); };

  let p = await open();
  check('合鍵がなく、ログインもしていなければログイン画面', await p.isVisible('#pwaLogin'));
  await p.close();
  // Google でログインして戻ってきた（通行証あり・期限は5分後）→ 合鍵をもらう
  await setLS({ 'lpg.pwa.auth': JSON.stringify({ token: 'good', exp: Date.now() + 5 * 60000, email: 'tester@nodagumi40.com' }), 'lpg.device': '石井iPad' });
  p = await open();
  const key1 = await p.evaluate(() => JSON.parse(localStorage.getItem('lpg.pwa.devkey') || '""'));
  check('ログインして戻ると合鍵をもらい、いつもの画面が出る', !!key1 && !(await p.isVisible('#pwaLogin')) && (await p.textContent('#activeLots')).includes('HGW71001'));
  check('合鍵には端末の名前が付く', Object.values(props).some(v => JSON.parse(v).device === '石井iPad' && !JSON.parse(v).revoked));
  await p.close();
  // 通行証が切れても、合鍵があればログインし直さずに使える
  await setLS({ 'lpg.pwa.auth': JSON.stringify({ token: 'good', exp: Date.now() - 1000, email: 'tester@nodagumi40.com' }), 'lpg.pwa.lastLogin': '0', 'lpg.device': null });   // iPadの端末名を消しても、合鍵の端末名が入るか
  logins = [];
  p = await open();
  await p.selectOption('#fWorker', { index: 1 });
  await p.evaluate(() => { const c = document.getElementById('dateOkMode'); c.checked = false; c.dispatchEvent(new Event('change')); });
  await p.click('#btnStart'); await p.waitForTimeout(300);
  const k = async s => { for (const c of s) await p.keyboard.press('Numpad' + c); await p.waitForTimeout(400); };
  await k('005'); await k('341'); await p.waitForTimeout(1500);
  const lg = () => { const s = main.SpreadsheetApp.getActiveSpreadsheet().getSheetByName('入力記録'); return s.getRange(2, 1, Math.max(1, s.getLastRow() - 1), 18).getValues().filter(r => r[2] === 'HGW71001'); };
  check('通行証が切れていても、合鍵で保存できる（ログインし直さない）', lg().length === 1 && logins.length === 0, lg().length + ' ' + logins.length);
  await p.waitForTimeout(12000);
  { const r = lg()[0]; check('入力記録に、合鍵をもらったときのアカウントと端末の名前が入る（iPadで端末名が空でも）', r[12] === 'tester@nodagumi40.com' && r[15] === '石井iPad', r[12] + ' / ' + r[15]); }
  check('合鍵モードでは1時間ごとのログインし直しをしない', logins.length === 0, logins.join(' | '));
  // 電波なし → 閉じる → 開き直しても残って、つながったら送る
  gwDown = true;
  await k('006'); await k('342'); await p.waitForTimeout(800);
  await p.close();
  gwDown = false;
  p = await open(); await p.waitForTimeout(2500);
  check('合鍵モードでも、閉じて開き直したら送信待ちを送る', lg().length === 2, lg().length);
  await p.close();
  // 合鍵が無効になったらログイン画面（入力は残る）
  gw.revokeDeviceKeys('石井iPad');
  p = await open(); await p.waitForTimeout(1500);
  check('合鍵が無効になったら、ログインし直す画面を出す', await p.isVisible('#pwaLogin') && (await p.textContent('#pwaLogin')).includes('合鍵'), await p.textContent('body').then(t => t.slice(0, 80)));
  await p.close();
  check('ページでJSエラーなし', errs.length === 0, errs.join(' / '));
  await browser.close(); srv.close();
  const failed = results.filter(r => !r.ok).length;
  console.log('\n' + (results.length - failed) + ' / ' + results.length + ' PASS');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
