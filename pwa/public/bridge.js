// 今の画面（gas/Index.html）を、Google の外の自分たちのサイト（Firebase Hosting）でそのまま動かすための「つなぎ」。
// 画面の google.script.run の呼び出しを、Apps Script API（scripts.run）に置き換える。
// 自分たちのサイトとして開くので、画面がiPadに残す入力（送信待ち・控え）は閉じても消えない。
// ログインは会社の Google アカウント（nodagumi40.com）。ページを移って戻ってくる方式（ホーム画面のアイコンから開いても使える）。
(function() {
  'use strict';
  const C = window.LPG_CONFIG || {};
  const AUTH_KEY = 'lpg.pwa.auth', STATE_KEY = 'lpg.pwa.state', LAST_KEY = 'lpg.pwa.lastLogin';
  const get = function(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } };
  const set = function(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 残せなくても続ける */ } };

  // 保存を「消さないで」と頼む（容量が足りなくなっても消されにくくする）
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* なくても動く */ }

  let auth = get(AUTH_KEY, null);   // { token, exp, email }
  // B案: 合鍵（受付口 gatewayUrl があるとき）。最初に1回 Google でログインして合鍵をもらい、以後は合鍵で送る（1時間ごとのログインなし）
  const useKey = !!C.gatewayUrl, KEY_STORE = 'lpg.pwa.devkey';
  let devKey = get(KEY_STORE, '');
  function tokenOk() { return !!(auth && auth.token && auth.exp > Date.now() + 60000); }

  // ログインで画面を離れる前に、入力画面にいたかを覚えておく（戻ってきたら入力画面に戻す）
  const RESUME_KEY = 'lpg.pwa.resume';
  function rememberScreen() {
    try { const e = document.getElementById('entry'); set(RESUME_KEY, { entry: !!(e && !e.classList.contains('hidden')), at: Date.now() }); } catch (x) { /* 覚えられなくてもログインはできる */ }
  }
  function login(silent) {
    rememberScreen();
    const state = Math.random().toString(36).slice(2);
    set(STATE_KEY, state); set(LAST_KEY, Date.now());
    const p = new URLSearchParams({
      client_id: C.clientId, redirect_uri: location.origin + '/', response_type: 'token',
      scope: (C.scopes || []).join(' '), include_granted_scopes: 'true', state: state, hd: C.domain || '',
      prompt: silent ? 'none' : 'select_account'
    });
    if (auth && auth.email && silent) p.set('login_hint', auth.email);
    location.href = 'https://accounts.google.com/o/oauth2/v2/auth?' + p.toString();
  }
  window.__lpgLogin = login;

  // ログインから戻ってきたとき（#access_token=…）
  let loginError = '';
  (function() {
    if (!location.hash || location.hash.indexOf('access_token=') < 0 && location.hash.indexOf('error=') < 0) return;
    const h = new URLSearchParams(location.hash.slice(1));
    history.replaceState(null, '', location.pathname + location.search);
    if (h.get('state') !== get(STATE_KEY, '')) return;
    if (h.get('error')) { loginError = h.get('error'); return; }
    if (h.get('access_token')) {
      auth = { token: h.get('access_token'), exp: Date.now() + Number(h.get('expires_in') || 3600) * 1000, email: auth && auth.email || '' };
      set(AUTH_KEY, auth);
    }
  })();

  // 入力の手が止まっているか（ログインし直しで画面が移るのは、手が止まっているときだけにする）
  let lastTouch = Date.now();
  ['keydown', 'pointerdown', 'touchstart'].forEach(function(ev) { document.addEventListener(ev, function() { lastTouch = Date.now(); }, true); });
  let reloginTimer = null;
  function reloginWhenIdle() {
    if (reloginTimer) return;
    reloginTimer = setInterval(function() {
      if (tokenOk()) { clearInterval(reloginTimer); reloginTimer = null; return; }
      if (!navigator.onLine || Date.now() - lastTouch < 8000 || Date.now() - get(LAST_KEY, 0) < 60000) return;
      login(!!(auth && auth.email));
    }, 2000);
  }

  // 切れる前に取り直す: 残り10分を切ったら、手が8秒止まっていて、送信待ちがないときにログインし直す（毎時1本が送信待ちになるのを防ぐ）
  const RENEW_BEFORE_MS = window.__renewBeforeMs || 10 * 60000;
  setInterval(function() {
    if (useKey || !auth || !auth.token || !auth.email || !navigator.onLine) return;
    const left = auth.exp - Date.now();
    if (left > RENEW_BEFORE_MS || left <= 60000) return;   // まだ早い・もう切れかけ（切れたら reloginWhenIdle が取り直す）
    if (Date.now() - lastTouch < 8000 || Date.now() - get(LAST_KEY, 0) < 60000) return;
    let q = [];
    try { q = JSON.parse(localStorage.getItem('lpg.queue') || '[]'); } catch (e) { q = []; }
    if (q.length) return;
    login(true);
  }, 5000);

  // ログインから戻ってきたら、入力画面にいた人は入力画面に戻す（2分以内のログインだけ）
  function resumeScreen() {
    const r = get(RESUME_KEY, null);
    set(RESUME_KEY, null);
    if (!r || !r.entry || Date.now() - r.at > 120000) return;
    let tries = 0;
    const t = setInterval(function() {
      tries++;
      const btn = document.getElementById('btnStart');
      const ready = btn && !btn.disabled && document.querySelectorAll('#activeLots .card').length > 0;
      if (ready) { clearInterval(t); const e = document.getElementById('entry'); if (e && e.classList.contains('hidden')) btn.click(); }
      else if (tries > 60) clearInterval(t);
    }, 250);
  }

  // 会社のアカウントか確かめる
  function checkUser() {
    if (!tokenOk()) return Promise.resolve();
    return fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: 'Bearer ' + auth.token } })
      .then(function(r) { return r.ok ? r.json() : null; })
      .then(function(u) {
        if (!u) return;
        if (C.domain && !/@/.test(u.email || '') || C.domain && String(u.email).split('@')[1] !== C.domain) {
          auth = null; set(AUTH_KEY, null); loginError = 'domain';
          return;
        }
        auth.email = u.email; set(AUTH_KEY, auth);
      }).catch(function() { /* 電波なし。前のまま */ });
  }

  // 受付口に送る（Content-Type を付けない＝text/plain で送ると、事前確認なしで届く）
  function gatewayPost(body) {
    return fetch(C.gatewayUrl, { method: 'POST', body: JSON.stringify(body), redirect: 'follow' })
      .then(function(r) { return r.json().catch(function() { throw new Error('HTTP ' + r.status); }); });
  }
  function rawLS(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
  // 合鍵をもらう（Google でログインした通行証で、会社の人か確かめてもらう）
  function registerKey() {
    return gatewayPost({ op: 'register', token: auth.token, device: rawLS('lpg.device'), devId: rawLS('lpg.devId') }).then(function(j) {
      if (j.key) { devKey = j.key; set(KEY_STORE, devKey); auth.email = j.email || auth.email; set(AUTH_KEY, auth); return; }
      if (j.error === 'domain') loginError = 'domain';
      throw new Error(j.message || '合鍵をもらえませんでした（' + j.error + '）');
    });
  }
  function keyLost() {
    devKey = ''; set(KEY_STORE, '');
    // 前のログインの通行証で黙って合鍵をもらい直さないよう、通行証も消す（別のアカウントでログインし直せるように）
    if (auth) { auth.token = ''; auth.exp = 0; set(AUTH_KEY, auth); }
    if (!document.getElementById('pwaLogin')) showLogin('このiPadの合鍵が使えなくなりました。ログインし直してください');
  }
  function runByKey(fn, arg) {
    const go = devKey ? Promise.resolve() : tokenOk() ? registerKey() : Promise.reject(new Error('ログインしてください（このiPadの合鍵がありません）'));
    return go.then(function() {
      return gatewayPost({ op: 'run', key: devKey, fn: fn, arg: arg === undefined ? null : arg, noArg: arg === undefined });
    }).then(function(j) {
      if (j.error === 'key_invalid') { keyLost(); throw new Error('このiPadの合鍵が使えなくなりました。ログインし直してください'); }
      if (j.error) throw new Error(j.message || j.error);
      return j.result === null ? undefined : j.result;
    });
  }

  // Apps Script の関数を呼ぶ（google.script.run と同じ結果・エラーにする）
  function runFn(fn, arg) {
    if (useKey) return runByKey(fn, arg);
    if (!tokenOk()) { reloginWhenIdle(); return Promise.reject(new Error('ログインの期限が切れています。手を止めると自動でログインし直します')); }
    return fetch('https://script.googleapis.com/v1/scripts/' + encodeURIComponent(C.scriptId) + ':run', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + auth.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ function: fn, parameters: arg === undefined ? [] : [arg], devMode: !!C.devMode })
    }).then(function(r) {
      if (r.status === 401) { auth.exp = 0; set(AUTH_KEY, auth); reloginWhenIdle(); throw new Error('ログインの期限が切れています。手を止めると自動でログインし直します'); }
      return r.json().catch(function() { throw new Error('HTTP ' + r.status); }).then(function(j) {
        if (j.error) {
          const d = j.error.details && j.error.details[0];
          throw new Error((d && d.errorMessage) || j.error.message || ('HTTP ' + r.status));
        }
        return j.response ? j.response.result : undefined;
      });
    });
  }

  // google.script.run と同じ書き方で呼べるようにする
  function runner(ok, fail) {
    return new Proxy({}, {
      get: function(_, name) {
        if (name === 'withSuccessHandler') return function(f) { return runner(f, fail); };
        if (name === 'withFailureHandler') return function(f) { return runner(ok, f); };
        if (name === 'withUserObject') return function() { return runner(ok, fail); };
        return function(arg) {
          runFn(String(name), arg).then(function(v) { if (ok) ok(v); }, function(e) { if (fail) fail(e instanceof Error ? e : new Error(String(e))); });
        };
      }
    });
  }
  window.google = window.google || {};
  window.google.script = {
    run: runner(null, null),
    url: { getLocation: function(cb) { setTimeout(function() { cb({ hash: location.hash.replace(/^#/, ''), parameter: {}, parameters: {} }); }, 0); } },
    history: { replace: function(st, params, hash) { try { history.replaceState(null, '', location.pathname + location.search + (hash ? '#' + hash : '')); } catch (e) { /* 無視 */ } },
      push: function(st, params, hash) { try { history.pushState(null, '', location.pathname + location.search + (hash ? '#' + hash : '')); } catch (e) { /* 無視 */ } } }
  };

  // ログインしていないときの画面（入力の控えはiPadに残っているので、ログインして戻れば続きを送る）
  function showLogin(msg) {
    const d = document.createElement('div');
    d.id = 'pwaLogin';
    d.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#f3f6fb;display:flex;align-items:center;justify-content:center;font-family:-apple-system,sans-serif';
    d.innerHTML = '<div style="background:#fff;border:1px solid #d8e0ee;border-radius:14px;padding:24px;max-width:420px;text-align:center">' +
      '<h2 style="margin:0 0 10px;color:#1f2a5c">LPG容器 質量入力</h2>' +
      '<p style="margin:0 0 16px">' + msg + '</p>' +
      '<button id="pwaLoginBtn" style="font-size:18px;padding:12px 20px;border:0;border-radius:10px;background:#1f2a5c;color:#fff">Google でログイン（@' + (C.domain || '') + '）</button>' +
      '<p style="margin:14px 0 0;font-size:13px;color:#667">送れていない入力はこのiPadに残っています。ログインすると続きを送ります。</p></div>';
    document.body.appendChild(d);
    document.getElementById('pwaLoginBtn').onclick = function() { login(false); };
  }

  window.__lpgBridgeReady = (useKey && devKey ? Promise.resolve() : checkUser().then(function() {
    if (useKey && tokenOk()) return registerKey().catch(function(e) { console.error(e); });
  })).then(function() {
    if (useKey && devKey) { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', resumeScreen); else resumeScreen(); return; }
    if (tokenOk() && !useKey) { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', resumeScreen); else resumeScreen(); }
    if (!tokenOk() || useKey) {
      const offline = !navigator.onLine;
      const msg = loginError === 'domain' ? '会社のアカウント（@' + C.domain + '）でログインしてください'
        : offline ? '電波がありません。つながったらログインしてください' : 'ログインしてください';
      // 前にログインしたことがあれば、黙ってログインし直す（1分に1回まで）
      if (!offline && !loginError && auth && auth.email && Date.now() - get(LAST_KEY, 0) > 60000) { login(true); return new Promise(function() {}); }
      if (document.body) showLogin(msg); else document.addEventListener('DOMContentLoaded', function() { showLogin(msg); });
    }
  });

  if ('serviceWorker' in navigator) window.addEventListener('load', function() { navigator.serviceWorker.register('sw.js').catch(function() { /* なくても動く */ }); });
})();
