// 自分たちのサイト版の設定（どれも秘密の値ではない）。Google Cloud と Apps Script の設定が終わったら入れる
window.LPG_CONFIG = {
  clientId: '277907003578-h9dke8vj9qjmnrv5ihabp2h23ijh1quh.apps.googleusercontent.com',     // OAuth クライアント ID（ウェブ アプリケーション）… .apps.googleusercontent.com
  scriptId: '17mOYxTzPwzIsrILrYL7pH0Rn-jYOjQ8f52n5KZm0-0p-ojhxBG246vu4',     // Apps Script のスクリプト ID（API 実行可能ファイルとしてデプロイしたもの）
  domain: 'nodagumi40.com',
  // B案の受付口（合鍵）。入れると1時間ごとのログインがなくなる。空なら Apps Script API に直接送る（ログインした人として動く）
  gatewayUrl: 'https://script.google.com/macros/s/AKfycbzLGsuzOWdHXKh_Gi1_4gWke20-VLEIKW4f9QNcBRS7EQOFkdSFB7FXthoJ8908aGiB/exec',
  devMode: false,   // true にすると最新の保存内容（デプロイ前）で動く。オーナーだけ使える
  // Apps Script が使う権限（gas/appsscript.json の oauthScopes と同じにする。足りないと呼べない）
  scopes: [
    'openid', 'email',
    'https://www.googleapis.com/auth/spreadsheets',
    'https://www.googleapis.com/auth/drive',
    'https://www.googleapis.com/auth/script.send_mail',
    'https://www.googleapis.com/auth/script.external_request',
    'https://www.googleapis.com/auth/script.scriptapp',
    'https://www.googleapis.com/auth/userinfo.email'
  ]
};
