// LPG質量入力 デモ: 画面は自分たちのサイト（Firebase Hosting）に置き、入力はこのiPadの中（このサイトの保存場所）に残す。
// 送り先は Apps Script API（scripts.run）。ログインは会社の Google アカウント（nodagumi40.com）。
(function() {
  'use strict';
  const C = window.DEMO_CONFIG || {};
  const $ = function(id) { return document.getElementById(id); };
  const LS = {
    get: function(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 残せなくても続ける */ } }
  };
  const SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/spreadsheets', 'https://www.googleapis.com/auth/userinfo.email'];

  // ---- このiPadの印（閉じても変わらなければ、保存が残っている）
  let devId = LS.get('demo.devId', '');
  if (!devId) { devId = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); LS.set('demo.devId', devId); }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().then(function(ok) { $('persist').textContent = '端末の印 ' + devId.slice(-6) + (ok ? '・保存固定' : ''); });
  else $('persist').textContent = '端末の印 ' + devId.slice(-6);

  // ---- 入力の控え（送れていない分も含めて新しい2000本）
  let log = LS.get('demo.log', []);
  let seq = LS.get('demo.seq', 0);
  function saveLog() { if (log.length > 2000) log = log.slice(log.length - 2000); LS.set('demo.log', log); LS.set('demo.seq', seq); }
  function waiting() { return log.filter(function(e) { return !e.ok; }); }

  // ---- ログイン（ページを移って戻ってくる方式。ホーム画面のアイコンから開いても使える）
  let auth = LS.get('demo.auth', null);   // { token, exp, email }
  function tokenOk() { return auth && auth.token && auth.exp > Date.now() + 60000; }
  function login(silent) {
    if (!C.clientId) { setMsg('設定（config.js の clientId）がまだです', 'err'); return; }
    const state = Math.random().toString(36).slice(2);
    LS.set('demo.state', state);
    const p = new URLSearchParams({
      client_id: C.clientId, redirect_uri: location.origin + location.pathname, response_type: 'token',
      scope: SCOPES.join(' '), include_granted_scopes: 'true', state: state, hd: C.domain || ''
    });
    if (silent) p.set('prompt', 'none'); else p.set('prompt', 'select_account');
    if (auth && auth.email) p.set('login_hint', auth.email);
    LS.set('demo.lastLogin', Date.now());
    location.href = 'https://accounts.google.com/o/oauth2/v2/auth?' + p.toString();
  }
  // ログインから戻ってきたとき（#access_token=…）
  (function() {
    if (!location.hash || location.hash.length < 2) return;
    const h = new URLSearchParams(location.hash.slice(1));
    history.replaceState(null, '', location.pathname);
    if (h.get('state') !== LS.get('demo.state', '')) return;
    if (h.get('error')) { setMsg('ログインが必要です（' + h.get('error') + '）。「Googleでログイン」を押してください', 'err'); return; }
    const t = h.get('access_token');
    if (t) auth = { token: t, exp: Date.now() + Number(h.get('expires_in') || 3600) * 1000, email: auth && auth.email };
    LS.set('demo.auth', auth);
  })();
  function whoAmI() {
    if (!tokenOk()) return Promise.resolve();
    return fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: 'Bearer ' + auth.token } })
      .then(function(r) { return r.ok ? r.json() : null; }).then(function(u) {
        if (!u) return;
        if (C.domain && !String(u.email || '').endsWith('@' + C.domain)) { auth = null; LS.set('demo.auth', null); setMsg('会社のアカウント（@' + C.domain + '）でログインしてください', 'err'); return; }
        auth.email = u.email; LS.set('demo.auth', auth);
      }).catch(function() { /* 電波なし。前のまま */ });
  }

  // ---- Apps Script を呼ぶ
  function run(fn, arg) {
    return fetch('https://script.googleapis.com/v1/scripts/' + encodeURIComponent(C.scriptId) + ':run', {
      method: 'POST', headers: { Authorization: 'Bearer ' + auth.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ function: fn, parameters: arg === undefined ? [] : [arg] })
    }).then(function(r) {
      if (r.status === 401) { auth.exp = 0; LS.set('demo.auth', auth); throw new Error('ログインの期限切れ'); }
      return r.json().then(function(j) {
        if (j.error) {
          const d = j.error.details && j.error.details[0];
          throw new Error((d && d.errorMessage) || j.error.message || ('HTTP ' + r.status));
        }
        return j.response ? j.response.result : null;
      });
    });
  }

  // ---- 送る（つながっていてログインが有効なら、たまっている分を50本ずつ）
  let sending = false, lastInput = 0;
  function pump() {
    render();
    const w = waiting();
    if (sending || !w.length || !navigator.onLine || !C.scriptId) return;
    if (!tokenOk()) {
      // 入力が10秒止まっているときだけ、黙ってログインし直す（入力中に画面が移らないように）。2分に1回まで
      if (auth && auth.email && Date.now() - lastInput > 10000 && Date.now() - LS.get('demo.lastLogin', 0) > 120000) login(true);
      return;
    }
    sending = true;
    const batch = w.slice(0, 50).map(function(e) { return { lotId: e.lotId, serial: e.serial, mass: e.mass, worker: e.worker, devId: devId, clientId: e.clientId, at: e.at }; });
    run('demoRecord', batch).then(function(r) {
      const ok = {}; (r && r.saved || []).forEach(function(id) { ok[id] = true; });
      log.forEach(function(e) { if (ok[e.clientId]) e.ok = Date.now(); });
      saveLog(); sending = false; setMsg(''); pump();
    }).catch(function(err) {
      sending = false; setMsg('送れませんでした: ' + err.message + '（iPadに残っています。つながったら自動で送ります）', 'err'); render();
    });
  }
  setInterval(pump, 10000);
  window.addEventListener('online', pump);
  window.addEventListener('offline', render);
  document.addEventListener('visibilitychange', function() { if (document.visibilityState === 'visible') pump(); });

  // ---- 入力
  let lots = LS.get('demo.lots', []), lotId = LS.get('demo.lotId', '');
  let stage = 'serial', serialTxt = '', massTxt = '';
  function setMsg(t, k) { const m = $('msg'); m.textContent = t; m.className = 'msg' + (k ? ' ' + k : ''); }
  function curLot() { return lots.filter(function(l) { return l.lotId === lotId; })[0]; }
  function key(k) {
    lastInput = Date.now();
    if (k === 'clr') { serialTxt = ''; massTxt = ''; stage = 'serial'; return render(); }
    if (k === 'bs') { if (stage === 'mass') massTxt = massTxt.slice(0, -1); else serialTxt = serialTxt.slice(0, -1); return render(); }
    if (k === 'ent') return enter();
    if (stage === 'serial') { if (k !== '.' && serialTxt.length < 3) serialTxt += k; }
    else if (massTxt.length < 5) massTxt += k;
    render();
  }
  function enter() {
    const l = curLot();
    if (!l) return setMsg('ロットを選んでください', 'err');
    if (stage === 'serial') {
      if (!serialTxt) return;
      const full = l.start.slice(0, l.start.length - 3) + ('000' + serialTxt).slice(-3);
      if (Number(full) < Number(l.start) || Number(full) > Number(l.end)) return setMsg('このロットの範囲外です: ' + full, 'err');
      serialTxt = full.slice(-3); stage = 'mass'; setMsg(''); return render();
    }
    const m = Math.round(Number(massTxt) * 10) / 10;
    if (!(m > 0 && m < 100)) return setMsg('質量を入れてください', 'err');
    const full = l.start.slice(0, l.start.length - 3) + serialTxt;
    seq++;
    log.push({ clientId: devId + '-' + Date.now().toString(36) + '-' + seq, lotId: l.lotId, serial: full, mass: m, worker: auth && auth.email || '', at: Date.now(), ok: 0 });
    saveLog();
    setMsg('入力: ' + l.prefix + full + '　' + m.toFixed(1) + ' kg', 'ok');
    serialTxt = ''; massTxt = ''; stage = 'serial';
    pump();
  }
  $('pad').addEventListener('click', function(ev) {
    const b = ev.target.closest('button'); if (!b) return;
    key(b.getAttribute('data-k') || b.textContent.trim());
  });
  document.addEventListener('keydown', function(ev) {
    if (/^[0-9.]$/.test(ev.key)) key(ev.key); else if (ev.key === 'Enter') key('ent'); else if (ev.key === 'Backspace') key('bs');
  });
  $('btnLogin').onclick = function() { login(false); };
  $('btnSend').onclick = function() { LS.set('demo.lastLogin', 0); lastInput = 0; pump(); };
  $('btnSheet').onclick = function() {
    if (!tokenOk()) return setMsg('先にログインしてください', 'err');
    run('demoPing').then(function(r) { setMsg('記録 ' + r.rows + ' 行（' + r.email + ' として動作）'); window.open(r.sheetUrl, '_blank'); })
      .catch(function(e) { setMsg('開けませんでした: ' + e.message, 'err'); });
  };

  function render() {
    $('net').textContent = navigator.onLine ? '電波あり' : '電波なし';
    $('net').className = 'pill ' + (navigator.onLine ? 'ok' : 'ng');
    $('who').textContent = auth && auth.email ? auth.email + (tokenOk() ? '' : '（ログインし直しが必要）') : 'ログインしていません';
    $('who').className = 'pill' + (tokenOk() ? '' : ' warn');
    const w = waiting().length;
    $('wait').textContent = '送信待ち ' + w; $('wait').className = 'pill' + (w ? ' warn' : '');
    const lb = $('lots'); lb.innerHTML = '';
    lots.forEach(function(l) {
      const b = document.createElement('button'); b.className = 'btn sec' + (l.lotId === lotId ? ' on' : '');
      b.textContent = l.prefix + l.start + '〜' + l.end.slice(-3);
      b.onclick = function() { lotId = l.lotId; LS.set('demo.lotId', lotId); render(); };
      lb.appendChild(b);
    });
    if (!lots.length) lb.innerHTML = '<span class="sub">ログインするとロットが出ます</span>';
    $('dSerial').querySelector('span').textContent = serialTxt; $('dMass').querySelector('span').textContent = massTxt;
    $('dSerial').className = stage === 'serial' ? 'act' : ''; $('dMass').className = stage === 'mass' ? 'act' : '';
    const tb = $('list'); tb.innerHTML = '';
    log.slice(-30).reverse().forEach(function(e) {
      const tr = document.createElement('tr'), d = new Date(e.at);
      tr.innerHTML = '<td>' + d.toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }) + '</td><td>' +
        e.serial + '</td><td>' + Number(e.mass).toFixed(1) + '</td><td class="' + (e.ok ? 'st-ok">送信済' : 'st-wait">送信待ち') + '</td>';
      tb.appendChild(tr);
    });
  }

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function() { /* なくても動く */ });
  render();
  whoAmI().then(function() {
    if (tokenOk() && C.scriptId) run('demoLots').then(function(l) { lots = l || []; LS.set('demo.lots', lots); if (!curLot() && lots[0]) { lotId = lots[0].lotId; LS.set('demo.lotId', lotId); } render(); pump(); }).catch(function(e) { setMsg('ロットを読めませんでした: ' + e.message, 'err'); });
    else pump();
  });
})();
