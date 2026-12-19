// LPG質量入力 合鍵の受付口（B案）。
// iPadのサイト版（Firebase Hosting）は、最初に1回だけ会社の Google アカウントでログインして「合鍵」をもらい、
// 以後は合鍵だけでここに送る（1時間ごとのログインのし直しがなくなる）。
// ここは合鍵を確かめてから、本番の Apps Script の関数を Apps Script API（scripts.run）で「デプロイした人」として呼ぶだけ。
// 本番の Apps Script の公開設定（ドメイン内）は変えない。
// デプロイ: ウェブアプリ・実行するユーザー＝自分・アクセス＝全員（合鍵がないと何もできない）。
// GCP プロジェクトは本番と同じ（277907003578）につなぐこと（scripts.run は同じプロジェクトでないと呼べない）。

const MAIN_SCRIPT_ID = '17mOYxTzPwzIsrILrYL7pH0Rn-jYOjQ8f52n5KZm0-0p-ojhxBG246vu4';
const ALLOWED_DOMAIN = 'nodagumi40.com';
const KEY_PREFIX = 'DEVKEY_';   // スクリプト プロパティ: DEVKEY_<合鍵のハッシュ> = { email, device, devId, created, used, revoked }

// 画面が呼ぶ関数だけ通す（gas/Index.html の call('…') と同じ。増やしたらここにも足す）
const ALLOWED_FNS = [
  'changeLotKind', 'claimInput', 'clearEntry', 'completeLot', 'createLot', 'createLots', 'deleteLot',
  'getBootstrapLite', 'getClaims', 'getHomeExtra', 'getLot', 'hideDoneLot', 'listDoneLots', 'listSaibanDays',
  'makeSaibanPdf', 'readSokoPhoto', 'recordEntries', 'releaseLots', 'reopenLot', 'reportClientErrors',
  'runMaintenance', 'sendLotsMail', 'skipLotMail', 'undoEntry'
];

function doGet() {
  return ContentService.createTextOutput('LPG質量入力 受付口（iPadのアプリから使います）');
}

// 届くもの: { op: 'register', token, device, devId } または { op: 'run', key, fn, arg }
function doPost(e) {
  let req;
  try { req = JSON.parse(e && e.postData && e.postData.contents || ''); } catch (x) { return out_({ error: 'bad_request' }); }
  try {
    if (req.op === 'register') return out_(register_(req));
    if (req.op === 'run') return out_(run_(req));
    return out_({ error: 'bad_request' });
  } catch (x) {
    console.error('受付口のエラー: ' + x.message);
    return out_({ error: 'server', message: x.message });
  }
}

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function hash_(s) {
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(s), Utilities.Charset.UTF_8));
}

// 合鍵を渡す: iPadが Google でログインしてもらった通行証（access token）で、会社の人か確かめる
function register_(req) {
  const token = String(req.token || '');
  if (!token) return { error: 'login_required' };
  const r = UrlFetchApp.fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) return { error: 'login_required' };
  const u = JSON.parse(r.getContentText());
  const email = String(u.email || '');
  if (!u.email_verified && u.email_verified !== undefined) return { error: 'login_required' };
  if (email.split('@')[1] !== ALLOWED_DOMAIN) return { error: 'domain', message: '会社のアカウント（@' + ALLOWED_DOMAIN + '）でログインしてください' };
  const key = Utilities.getUuid() + '-' + Utilities.getUuid();
  const info = { email: email, device: String(req.device || '').slice(0, 60), devId: String(req.devId || '').slice(0, 40), created: new Date().toISOString(), used: '', revoked: false };
  PropertiesService.getScriptProperties().setProperty(KEY_PREFIX + hash_(key), JSON.stringify(info));
  return { key: key, email: email };
}

function checkKey_(key) {
  if (!key || String(key).length < 40) return null;
  const props = PropertiesService.getScriptProperties();
  const name = KEY_PREFIX + hash_(key);
  const v = props.getProperty(name);
  if (!v) return null;
  const info = JSON.parse(v);
  if (info.revoked) return null;
  // 最後に使った日時（1時間に1回だけ書く）
  const now = new Date();
  if (!info.used || now - new Date(info.used) > 3600000) { info.used = now.toISOString(); props.setProperty(name, JSON.stringify(info)); }
  return info;
}

// 本番の関数を呼ぶ（デプロイした人として）
function run_(req) {
  const dev = checkKey_(req.key);
  if (!dev) return { error: 'key_invalid' };
  const fn = String(req.fn || '');
  if (ALLOWED_FNS.indexOf(fn) < 0) return { error: 'fn_not_allowed', message: fn };
  const r = UrlFetchApp.fetch('https://script.googleapis.com/v1/scripts/' + MAIN_SCRIPT_ID + ':run', {
    method: 'post', contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    // 本番の viaGateway を通して呼ぶ（合鍵に記録したアカウントと端末の名前を、入力記録などに残すため）
    payload: JSON.stringify({ function: 'viaGateway', parameters: [{ fn: fn, arg: req.noArg ? null : req.arg, noArg: !!req.noArg, account: dev.email, device: dev.device }] }),
    muteHttpExceptions: true
  });
  let j;
  try { j = JSON.parse(r.getContentText()); } catch (x) { return { error: 'server', message: 'HTTP ' + r.getResponseCode() }; }
  if (j.error) {
    const d = j.error.details && j.error.details[0];
    return { error: 'script', message: (d && d.errorMessage) || j.error.message || ('HTTP ' + r.getResponseCode()) };
  }
  return { result: j.response ? j.response.result : null };
}

// ---------- 管理（Apps Script の編集画面から実行） ----------
// 渡した合鍵の一覧をログに出す
function listDeviceKeys() {
  const props = PropertiesService.getScriptProperties().getProperties();
  Object.keys(props).filter(function(k) { return k.indexOf(KEY_PREFIX) === 0; }).forEach(function(k) {
    console.log(k.slice(KEY_PREFIX.length, KEY_PREFIX.length + 8) + '… ' + props[k]);
  });
}
// iPadをなくしたときなど: 端末の名前か端末の印（devId）が一致する合鍵を無効にする。例: revokeDeviceKeys('石井iPad')
function revokeDeviceKeys(deviceOrDevId) {
  const p = PropertiesService.getScriptProperties();
  const props = p.getProperties();
  let n = 0;
  Object.keys(props).filter(function(k) { return k.indexOf(KEY_PREFIX) === 0; }).forEach(function(k) {
    const info = JSON.parse(props[k]);
    if (info.device === deviceOrDevId || info.devId === deviceOrDevId) { info.revoked = true; p.setProperty(k, JSON.stringify(info)); n++; }
  });
  console.log(n + ' 本の合鍵を無効にしました');
  return n;
}
