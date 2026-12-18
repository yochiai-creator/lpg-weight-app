// デモ: Google の外の画面（Firebase Hosting）から Apps Script API（scripts.run）で呼ぶ受け取り側。
// 本番のスプレッドシートには書かない。デモ専用のスプレッドシート「LPG質量入力_デモ」を作ってそこに書く。
// 呼ぶ人の Google アカウント（nodagumi40.com）で動く。デプロイは「API 実行可能ファイル」・アクセスは「ドメイン内」。

const DEMO_SS_KEY = 'DEMO_SS_ID';
const DEMO_HEADERS = ['受け取り日時', '入力日時（iPad）', 'ロット', '容器番号', '質量(kg)', '入力者', 'アカウント', '端末の印', 'clientId'];

function demoSheet_() {
  const props = PropertiesService.getScriptProperties();
  let id = props.getProperty(DEMO_SS_KEY), ss = null;
  if (id) { try { ss = SpreadsheetApp.openById(id); } catch (e) { ss = null; } }
  if (!ss) {
    ss = SpreadsheetApp.create('LPG質量入力_デモ');
    props.setProperty(DEMO_SS_KEY, ss.getId());
    const sh = ss.getSheets()[0];
    sh.setName('入力');
    sh.getRange(1, 1, 1, DEMO_HEADERS.length).setValues([DEMO_HEADERS]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return ss.getSheetByName('入力') || ss.getSheets()[0];
}

// つながるか・誰として動いているか
function demoPing() {
  const sh = demoSheet_();
  return { email: Session.getActiveUser().getEmail(), now: new Date().toISOString(), sheetUrl: sh.getParent().getUrl(), rows: Math.max(0, sh.getLastRow() - 1) };
}

// 画面に出すロット（デモ用の固定）
function demoLots() {
  return [
    { lotId: 'DEMO01001', prefix: 'DEMO', start: '01001', end: '01100', kind: '50kg' },
    { lotId: 'DEMO01101', prefix: 'DEMO', start: '01101', end: '01200', kind: '50kg' }
  ];
}

// まとめて保存。同じ clientId が2回届いても1回だけ書く（送り直し・二重送信）
// list: [{ lotId, serial, mass, worker, devId, clientId, at }]  → { saved: [clientId…] }
function demoRecord(list) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = demoSheet_();
    const last = sh.getLastRow();
    const seen = {};
    if (last > 1) {
      const from = Math.max(2, last - 3000 + 1);
      sh.getRange(from, 9, last - from + 1, 1).getValues().forEach(function(r) { seen[String(r[0])] = true; });
    }
    const email = Session.getActiveUser().getEmail();
    const now = new Date(), rows = [], saved = [];
    (list || []).forEach(function(e) {
      const id = String(e.clientId || '');
      if (!id) return;
      saved.push(id);
      if (seen[id]) return;
      seen[id] = true;
      const lot = demoLots().filter(function(l) { return l.lotId === e.lotId; })[0];
      rows.push([now, e.at ? new Date(Number(e.at)) : '', String(e.lotId || ''), "'" + (lot ? lot.prefix : '') + String(e.serial || ''),
        e.mass === null || e.mass === undefined ? '' : Number(e.mass), String(e.worker || ''), email, String(e.devId || ''), id]);
    });
    if (rows.length) sh.getRange(sh.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
    return { saved: saved, written: rows.length };
  } finally {
    lock.releaseLock();
  }
}
