// 使用中のロット: iPadが入力したロットはそのiPadの「使用中」になり、ほかのiPadは見るだけ（入力・消す・完了・削除・機種変更はできない）
// 入力は機種ごとに1台（v139）: 20kgを入力中のiPadがあれば、ほかのiPadは20kgのロットは見るだけ。50kgなど別の機種は入力できる
// ホームに戻る・完了する・10分入力がないと使用中は外れる。記録は CacheService（全員で共通、すぐ読める）
const CLAIM_KEY = 'LOT_CLAIMS';
const CLAIM_IDLE_MS = 10 * 60 * 1000;
const CLAIM_ALL = '*';   // v122〜v138: 入力中のiPad（全部のロット）。v139からは使わない（残っていても見ない）
// v139: 入力は機種ごとに1台。「*20kg」のように * ＋容器区分 で、その機種を入力中のiPadを覚える（ロットIDと重ならない）
function kindClaimKey_(kind) { return CLAIM_ALL + (String(kind || '').trim() || 'その他'); }

function claimCache_() {
  try { return CacheService.getScriptCache(); } catch (e) { return null; }
}

// { ロットID: { devId, worker, device, at } }（期限切れは除く）
function readClaims_() {
  const c = claimCache_();
  if (!c) return {};
  let m = {};
  try { m = JSON.parse(c.get(CLAIM_KEY) || '{}'); } catch (e) { m = {}; }
  const now = Date.now();
  Object.keys(m).forEach(function(k) { if (!m[k] || now - m[k].at > CLAIM_IDLE_MS) delete m[k]; });
  return m;
}

function writeClaims_(m) {
  const c = claimCache_();
  if (c) c.put(CLAIM_KEY, JSON.stringify(m), 6 * 3600);
}

// 同じiPadか（印が消えて作り直された場合も、入力者と端末名が同じなら同じiPadとみなす）
function sameDevice_(cl, who) {
  if (cl.devId === String(who.devId)) return true;
  return !!cl.worker && !!cl.device && cl.worker === String(who.worker || '') && cl.device === String(who.device || '');
}

function claimText_(cl) {
  return [cl.worker, cl.device].filter(function(x) { return x; }).join('・') || '別のiPad';
}

// 別のiPadが使用中ならエラー。who: { devId, worker, device }（devId のない古い画面は確かめない）
// take: true ならこのiPadの使用中にする（入力したとき）
// 保存1回（まとめて保存なら全部の入力）の中では1度だけ読み、書くのは使用中が新しくなったときか1分ごと（保存を遅くしない）
let CLAIMS_EXEC_ = null;
const CLAIM_REFRESH_MS = 60 * 1000;
function checkClaim_(lotId, who, take, kind) {
  if (!who || !who.devId) return;
  // 使い回すのは保存（take）のときだけ。消す・完了などはその都度読む
  const m = take ? (CLAIMS_EXEC_ || (CLAIMS_EXEC_ = readClaims_())) : readClaims_();
  const cl = m[lotId];
  if (cl && !sameDevice_(cl, who)) throw new Error(claimText_(cl) + ' が入力中のため、このロットは見るだけです（' + lotId + '）');
  // v139: 入力は機種ごとに1台。別のiPadがこの機種を入力中なら、この機種のどのロットにも質量を入れられない（ほかの機種は入れられる）
  const kk = kindClaimKey_(kind), all = m[kk];
  if (take && all && !sameDevice_(all, who)) throw new Error(claimText_(all) + ' が' + kk.slice(1) + 'を入力中のため、ほかのiPadからは' + kk.slice(1) + 'を入力できません（見るだけ）');
  if (take) {
    const now = Date.now();
    if (cl && cl.devId === String(who.devId) && now - cl.at < CLAIM_REFRESH_MS && all && all.devId === String(who.devId) && now - all.at < CLAIM_REFRESH_MS) return;
    const me = { devId: String(who.devId), worker: String(who.worker || ''), device: String(who.device || ''), at: now };
    m[lotId] = me; m[kk] = me;
    writeClaims_(m);
  }
}

function releaseClaim_(lotId) {
  CLAIMS_EXEC_ = null;
  const m = readClaims_();
  if (m[lotId]) { delete m[lotId]; writeClaims_(m); }
}

// 画面用: { ロットID: { worker, device, mine } }。who: devId か { devId, worker, device }
function getClaims(who) {
  if (typeof who !== 'object' || !who) who = { devId: who };
  const m = readClaims_(), out = {};
  Object.keys(m).forEach(function(k) { out[k] = { worker: m[k].worker, device: m[k].device, mine: !!who.devId && sameDevice_(m[k], who) }; });
  return out;
}

// ホームに戻ったとき、このiPadの使用中を外す
function releaseLots(who) {
  if (typeof who !== 'object' || !who) who = { devId: who };
  if (!who.devId) return 0;
  const m = readClaims_();
  let n = 0;
  Object.keys(m).forEach(function(k) { if (sameDevice_(m[k], who)) { delete m[k]; n++; } });
  if (n) writeClaims_(m);
  return n;
}

// 「ロックを外す」はなくした（v118: 外すと元のiPadの送れていない入力が断られて残る）。古い画面から呼ばれても外さない
function takeOverLot() {
  throw new Error('ロックは外せません。入力中のiPadでホームに戻るか、10分入力がなければ外れます');
}

// 入力を始めるとき（入力開始ボタン）: ホームで機種を選んでいれば（who.kind）、別のiPadがその機種を入力中なら断る。
// 空いていればこのiPadをその機種の入力中にする。「すべて」のときは何も押さえない（入力した機種が入力中になる）
function claimInput(who) {
  if (!who || !who.devId) return getClaims(who);
  const kind = String(who.kind || '').trim();
  if (!kind) return getClaims(who);
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    CLAIMS_EXEC_ = null;
    const m = readClaims_(), kk = kindClaimKey_(kind), all = m[kk];
    if (all && !sameDevice_(all, who)) throw new Error(claimText_(all) + ' が' + kind + 'を入力中です。そのiPadでホームに戻るか、10分入力がなければ入力できるようになります（ほかの機種は入力できます）');
    m[kk] = { devId: String(who.devId), worker: String(who.worker || ''), device: String(who.device || ''), at: Date.now() };
    writeClaims_(m);
    return getClaims(who);
  } finally {
    lock.releaseLock();
  }
}
