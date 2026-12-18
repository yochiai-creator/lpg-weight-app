// 今の画面（gas/Index.html）から、自分たちのサイト版の画面（pwa/public/index.html）を作る。画面の中身は変えない
// 実行: node tools/build_pwa.js
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'gas', 'Index.html'), 'utf8');
const head = [
  '<meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">',
  '<title>LPG容器 質量入力</title>',
  '<link rel="manifest" href="manifest.json">',
  '<meta name="apple-mobile-web-app-capable" content="yes">',
  '<meta name="apple-mobile-web-app-title" content="質量入力">',
  '<link rel="apple-touch-icon" href="icon-192.png">',
  '<script src="config.js"></script>',
  '<script src="bridge.js"></script>'
].join('\n');
if (!/<head>/.test(src)) throw new Error('gas/Index.html に <head> がありません');
const out = '<!-- 自動で作ったファイル（node tools/build_pwa.js）。直すときは gas/Index.html を直す -->\n' + src.replace('<head>', '<head>\n' + head);
fs.writeFileSync(path.join(__dirname, '..', 'pwa', 'public', 'index.html'), out);
console.log('pwa/public/index.html を作りました（' + out.length + ' 文字）');
