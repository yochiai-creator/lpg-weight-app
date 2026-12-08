// v146: 底黒の紙の成績表（質量欄に手書きの〇）を写真で取り込む
// 写真を Claude（Anthropic の API）で読み、組容器番号と、容器ごとの 〇・空欄・欠番 を返す。
// ロットを作って〇を入れるのは画面側（createLot と recordEntries をそのまま使う）。
// APIキーはスクリプトのプロパティ ANTHROPIC_API_KEY（Apps Script の「プロジェクトの設定」→「スクリプト プロパティ」）に入れる。

const SOKO_AI_MODEL = 'claude-opus-5-5';
const SOKO_AI_URL = 'https://api.anthropic.com/v1/messages';

const SOKO_AI_PROMPT = [
  'これは高圧ガス容器検査成績表の写真です。底黒（再搬入）の容器で、質量欄には数字ではなく、流れた容器に手書きの〇が付いています。',
  '',
  '読み取ること:',
  '1. 「組容器番号」欄の手書き（例: HEP81901~82000）。記号（英字、例 HEP）・開始番号・終了番号（どちらも数字だけ、省略せず全桁。例 81901 と 82000）。',
  '2. 表の全部の行。表は5列×20行で、各行は「容器番号」（下3桁だけ印刷。例 901、000）と「質量(kg)」の欄の組です。',
  '   質量欄ごとに mark を1つ選んでください:',
  '   - circle: 手書きの〇（丸）がある（印刷済みの小数点「.」だけのものは〇ではありません）',
  '   - blank: 何も書かれていない（印刷の「.」だけ）',
  '   - missing: 「欠」「欠番」「×」、斜線など、欠番の書き込み',
  '   - unclear: かすれ・折れ・光の反射などで判断できない',
  '   無理に決めず、少しでも迷う欄は unclear にしてください。',
  '3. 表の外の気づいたこと（書き込み、読みにくい所など）を note に日本語で短く。なければ空文字。',
  '',
  'rows は印刷されている容器番号の順（左の列の上から下、次の列…）に、表にある行を全部入れてください。number は印刷どおりの3桁の文字列です。'
].join('\n');

const SOKO_AI_SCHEMA = {
  type: 'object',
  properties: {
    prefix: { type: 'string' },
    start: { type: 'string' },
    end: { type: 'string' },
    rows: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          number: { type: 'string' },
          mark: { type: 'string', enum: ['circle', 'blank', 'missing', 'unclear'] }
        },
        required: ['number', 'mark'],
        additionalProperties: false
      }
    },
    note: { type: 'string' }
  },
  required: ['prefix', 'start', 'end', 'rows', 'note'],
  additionalProperties: false
};

// 画面から: { data: base64（JPEG）, mime: 'image/jpeg' }
// → { prefix, start, end, kind, cells: [{ serial, mark }]（開始〜終了の順）, note, existing: 同じ範囲の底黒が入力中ならそのロットID }
function readSokoPhoto(input) {
  const key = PropertiesService.getScriptProperties().getProperty('ANTHROPIC_API_KEY');
  if (!key) throw new Error('写真の読み取り（AI）のキーが設定されていません。管理者に「スクリプト プロパティ ANTHROPIC_API_KEY」を設定してもらってください');
  const data = String((input && input.data) || '').replace(/^data:[^,]*,/, '');
  if (!data) throw new Error('写真がありません');
  const mime = /^image\/(jpeg|png|webp|gif)$/.test(String(input.mime || '')) ? input.mime : 'image/jpeg';

  const body = {
    model: SOKO_AI_MODEL,
    max_tokens: 16000,
    fallbacks: 'default',   // 安全側の判定で断られたときは、APIが別のモデルで読み直す
    output_config: { format: { type: 'json_schema', schema: SOKO_AI_SCHEMA } },
    messages: [{
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: mime, data: data } },
        { type: 'text', text: SOKO_AI_PROMPT }
      ]
    }]
  };
  const res = UrlFetchApp.fetch(SOKO_AI_URL, {
    method: 'post',
    contentType: 'application/json',
    headers: {
      'x-api-key': key,
      'anthropic-version': '2026-10-21',
      'anthropic-beta': 'server-side-fallback-2026-07-01'
    },
    payload: JSON.stringify(body),
    muteHttpExceptions: true
  });
  const code = res.getResponseCode();
  let json = null;
  try { json = JSON.parse(res.getContentText()); } catch (e) { /* 下でエラーにする */ }
  if (code !== 200 || !json) {
    const msg = json && json.error && json.error.message ? json.error.message : ('HTTP ' + code);
    console.error('底黒の写真の読み取りに失敗: ' + code + ' ' + String(res.getContentText()).slice(0, 500));
    if (code === 401) throw new Error('写真の読み取り（AI）のキーが正しくありません（ANTHROPIC_API_KEY）');
    if (code === 429 || code === 529) throw new Error('写真の読み取り（AI）が混み合っています。少し待ってからもう一度お願いします');
    throw new Error('写真を読み取れませんでした（' + msg + '）');
  }
  if (json.stop_reason === 'refusal') throw new Error('写真を読み取れませんでした（AIが読み取りを断りました）。撮り直してください');
  if (json.stop_reason === 'max_tokens') throw new Error('写真を読み取れませんでした（途中で止まりました）。もう一度お願いします');
  const text = (json.content || []).filter(function(b) { return b.type === 'text'; }).map(function(b) { return b.text; }).join('');
  let r;
  try { r = JSON.parse(text); } catch (e) { throw new Error('写真を読み取れませんでした（結果の形が違います）。もう一度お願いします'); }
  return sokoResult_(r);
}

// AIの結果を、ロットの番号（開始〜終了の全桁）にそろえる
function sokoResult_(r) {
  const prefix = String(r.prefix || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const start = String(r.start || '').replace(/\D/g, '');
  let end = String(r.end || '').replace(/\D/g, '');
  const out = { prefix: prefix, start: start, end: end, kind: '', cells: [], note: String(r.note || ''), existing: '' };
  if (!/^\d{3,8}$/.test(start)) { out.note = ('組容器番号を読み取れませんでした。' + out.note).trim(); return out; }
  // 終了の上の桁を省いて書いてあるとき（81901~2000 など）は開始の桁で補う
  if (end && end.length < start.length) end = start.slice(0, start.length - end.length) + end;
  if (!/^\d{3,8}$/.test(end) || Number(end) < Number(start) || Number(end) - Number(start) >= LOT_MAX) end = padSerial_(Number(start) + LOT_MAX - 1, start.length);
  out.end = end;
  const marks = {};
  (r.rows || []).forEach(function(x) {
    const n = String(x.number || '').replace(/\D/g, '');
    if (n) marks[('000' + n).slice(-3)] = x.mark;
  });
  for (let n = Number(start); n <= Number(end); n++) {
    const serial = padSerial_(n, start.length);
    const m = marks[serial.slice(-3)];
    out.cells.push({ serial: serial, mark: m === 'circle' || m === 'blank' || m === 'missing' ? m : 'unclear' });
  }
  // 容器区分: 同じ番号の通常のロットがあればその区分、なければ同じ記号の最近のロットの区分
  const lots = readLots_();
  const same = lots.filter(function(l) { return l.prefix === prefix && !l.spec && Number(l.start) <= Number(start) && Number(start) <= Number(l.end); })[0];
  const byPrefix = lots.filter(function(l) { return l.prefix === prefix && l.kind; }).pop();
  out.kind = (same && same.kind) || (byPrefix && byPrefix.kind) || '';
  const active = lots.filter(function(l) { return l.prefix === prefix && l.spec === SPEC_SOKO && l.status === STATUS_ACTIVE && l.start === start; })[0];
  if (active) out.existing = active.lotId;
  return out;
}
