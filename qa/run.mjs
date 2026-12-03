// 表示チェックをまとめて実行する。問題が1つでもあれば終了コード1（＝GitHubでは公開を止める）
//
//   使い方：  node build.mjs --drafts && node qa/run.mjs
//   幅：      320・540・840・1140・1280 の前後1px（319/320/321 …）
//   ページ：  dist/ のトップ・コラム一覧・すべての記事
//   許可リスト：qa/allow.json に「直さないと決めたもの」を書くと、その問題は止めない
//
//   ローカルで Chrome を使う場合：QA_CHANNEL=chrome node qa/run.mjs

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DIST = path.join(ROOT, 'dist');
const BREAKPOINTS = [320, 540, 840, 1140, 1280];
const WIDTHS = BREAKPOINTS.flatMap(b => [b - 1, b, b + 1]);
const HEIGHT = 800;
// 確認用の書体候補もまとめて調べる（例：QA_FONTS=,mincho,thin）。空＝今の書体
const FONTS = (process.env.QA_FONTS ?? '').split(',');

const pw = await import(process.env.PW_MODULE ? pathToFileURL(process.env.PW_MODULE).href : 'playwright');
const { chromium } = pw.default || pw;

if (!fs.existsSync(path.join(DIST, 'index.html'))) { console.error('dist/ がありません。先に node build.mjs を実行してください'); process.exit(2); }

/* dist を配る小さなサーバー */
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.mp4': 'video/mp4', '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8' };
const server = http.createServer((q, s) => {
  let u = decodeURIComponent(q.url.split('?')[0]); if (u.endsWith('/')) u += 'index.html';
  const fp = path.join(DIST, path.normalize(u));
  if (!fp.startsWith(DIST) || !fs.existsSync(fp)) return s.writeHead(404).end('404');
  s.writeHead(200, { 'Content-Type': TYPES[path.extname(fp)] || 'application/octet-stream' }).end(fs.readFileSync(fp));
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const BASE = `http://127.0.0.1:${server.address().port}`;

const pages = ['/', '/column/', ...fs.readdirSync(path.join(DIST, 'column'), { withFileTypes: true }).filter(d => d.isDirectory()).map(d => `/column/${d.name}/`)];
const allow = fs.existsSync(path.join(ROOT, 'qa/allow.json')) ? JSON.parse(fs.readFileSync(path.join(ROOT, 'qa/allow.json'), 'utf8')) : [];
const isAllowed = (page, i) => allow.some(a => (!a.page || a.page === page) && a.kind === i.kind && i.where.includes(a.where));
const checks = fs.readFileSync(path.join(ROOT, 'qa/checks.js'), 'utf8');

const browser = await chromium.launch(process.env.QA_CHANNEL ? { channel: process.env.QA_CHANNEL } : {});
const found = new Map(); // 同じ問題を幅ごとにまとめる
let runs = 0;
for (const font of FONTS) for (const pg of pages) {
  for (const w of WIDTHS) {
    const ctx = await browser.newContext({ viewport: { width: w, height: HEIGHT }, deviceScaleFactor: 1, isMobile: w < 768, hasTouch: w < 768 });
    const page = await ctx.newPage();
    // 外部は読まない（地図・計測）。ただし Webフォントは本番と同じ文字幅で測るために読む
    await page.route(/^https?:\/\/(?!127\.0\.0\.1|fonts\.googleapis\.com|fonts\.gstatic\.com)/, r => r.abort());
    await page.goto(BASE + pg + (font ? `?font=${font}` : ''), { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    const fontsOk = await page.evaluate(() => document.fonts.check('16px "Zen Kaku Gothic New"'));
    if (!fontsOk) { console.error('Webフォントが読み込めませんでした（ネット接続を確認）。本番と違う文字幅になるため中止します'); process.exit(2); }
    // 上から順にスクロールして、表示の演出を全部起こす
    await page.evaluate(async () => {
      const step = innerHeight * 0.7;
      for (let y = 0; y <= document.documentElement.scrollHeight; y += step) { scrollTo(0, y); await new Promise(r => setTimeout(r, 60)); }
      scrollTo(0, document.documentElement.scrollHeight);
    });
    await page.waitForTimeout(1300);
    await page.addScriptTag({ content: checks });
    // 画面の上で全体を調べ、いちばん下までスクロールして「固定バーに隠れる」をもう一度調べる
    const atTop = await page.evaluate(() => { scrollTo(0, 0); return window.namuChecks(); });
    const atBottom = await page.evaluate(() => { scrollTo(0, document.documentElement.scrollHeight); return window.namuChecks(); });
    const issues = [...atTop.filter(i => i.kind !== '下の固定バーに隠れる'), ...atBottom.filter(i => i.kind === '下の固定バーに隠れる')];
    for (const i of issues) {
      if (isAllowed(pg, i)) continue;
      const label = pg + (font ? `（書体:${font}）` : '');
      const key = `${label}|${i.kind}|${i.where}`;
      if (!found.has(key)) found.set(key, { page: label, ...i, widths: [] });
      found.get(key).widths.push(w);
    }
    runs++;
    await ctx.close();
  }
}
await browser.close();
server.close();

const list = [...found.values()];
fs.writeFileSync(path.join(ROOT, 'qa/report.json'), JSON.stringify(list, null, 2));
console.log(`表示チェック：${pages.length}ページ × ${WIDTHS.length}幅${FONTS.length > 1 ? ` × 書体${FONTS.length}種` : ''} = ${runs}回`);
if (!list.length) { console.log('問題なし'); process.exit(0); }
const byKind = {};
for (const i of list) (byKind[i.kind] ||= []).push(i);
for (const [kind, items] of Object.entries(byKind)) {
  console.log(`\n■ ${kind}（${items.length}件）`);
  for (const i of items) console.log(`  ${i.page}  幅${i.widths.join('/')}  ${i.where}  … ${i.msg}`);
}
console.log(`\n問題 ${list.length} 件（詳細：qa/report.json）。直すか、直さないと決めたものは qa/allow.json に理由つきで書いてください。`);
process.exit(1);
