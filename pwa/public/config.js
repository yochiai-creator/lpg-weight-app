// 自分たちのサイト版の設定（どれも秘密の値ではない）。Google Cloud と Apps Script の設定が終わったら入れる
window.LPG_CONFIG = {
  clientId: '',     // OAuth クライアント ID（ウェブ アプリケーション）… .apps.googleusercontent.com
  scriptId: '',     // Apps Script のスクリプト ID（API 実行可能ファイルとしてデプロイしたもの）
  domain: 'nodagumi40.com',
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
