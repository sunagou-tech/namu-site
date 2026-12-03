// GA4 にクリックが届くかの確認（ネットにつながった状態で実行する）
//
//   使い方：  GA4_ID=G-XXXXXXX node build.mjs && node qa/ga.mjs
//   中身：    予約・LINE・地図のボタンを実際に押し、Google Analytics への送信（/g/collect）を捕まえて、
//            イベント名（en）と押された場所（ep.link_location）を表示する。
//   本物の測定IDで実行すると、GA4 の「リアルタイム」や「DebugView」にも同じイベントが出る。

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DIST = path.join(ROOT, 'dist');
const pw = await import(process.env.PW_MODULE ? pathToFileURL(process.env.PW_MODULE).href : 'playwright');
const { chromium } = pw.default || pw;

const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
const id = (html.match(/gtag\('config','(G-[A-Z0-9]+)'/) || [])[1];
if (!id) { console.error('dist/index.html に GA4 のタグがありません。GA4_ID=G-〜 node build.mjs で作り直してください'); process.exit(2); }

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.mp4': 'video/mp4' };
const server = http.createServer((q, s) => {
  let u = decodeURIComponent(q.url.split('?')[0]); if (u.endsWith('/')) u += 'index.html';
  const fp = path.join(DIST, path.normalize(u));
  if (!fp.startsWith(DIST) || !fs.existsSync(fp)) return s.writeHead(404).end('404');
  s.writeHead(200, { 'Content-Type': TYPES[path.extname(fp)] || 'application/octet-stream' }).end(fs.readFileSync(fp));
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const BASE = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch(process.env.QA_CHANNEL ? { channel: process.env.QA_CHANNEL } : {});
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const hits = [];
const grab = req => {
  const u = req.url();
  if (!/google-analytics\.com\/(g|[a-z0-9-]+\/g)\/collect/.test(u) && !/\/g\/collect/.test(u)) return;
  const all = [new URL(u).searchParams, ...(req.postData() || '').split('\r\n').filter(Boolean).map(l => new URLSearchParams(l))];
  for (const p of all) { const en = p.get('en'); if (en) hits.push({ en, where: p.get('ep.link_location') || '', tid: p.get('tid') || new URL(u).searchParams.get('tid') }); }
};
ctx.on('request', grab);
ctx.on('page', p => { if (p.url() !== 'about:blank') p.close().catch(() => {}); }); // 予約サイトの新しいタブは閉じる
const page = await ctx.newPage();
// 予約サイト・地図そのものは開かない（クリックの計測だけ確かめる）
await page.route(/hotpepper\.jp|google\.com\/maps/, r => r.abort());
await page.goto(BASE + '/', { waitUntil: 'networkidle' });
const loaded = await page.evaluate(() => typeof gtag === 'function' && !!window.google_tag_data);

const clicks = [
  ['header .reserve', 'reserve_click', 'header'],
  ['.reserve-line a[href*="hotpepper"]', 'reserve_click', 'reserve-line'],
  ['#menu a[href*="hotpepper"]', 'reserve_click', 'menu'],
  ['#contact a[data-todo="LINE公式URL"]', 'line_click', 'contact'],
  ['#contact a[data-todo="電話番号"]', 'tel_click', 'contact'],
  ['#access a[href*="google.com/maps"]', 'map_click', 'access'],
];
for (const [sel] of clicks) {
  const el = page.locator(sel).first();
  await el.scrollIntoViewIfNeeded();
  await el.evaluate(a => a.addEventListener('click', e => { if (a.getAttribute('href').startsWith('#')) e.preventDefault(); }, { once: true }));
  await el.click({ modifiers: [] }).catch(() => {});
  await page.waitForTimeout(400);
}
await page.waitForTimeout(3000); // まとめて送られる分を待つ
await browser.close(); server.close();

console.log(`測定ID：${id}　計測タグの読み込み：${loaded ? 'OK' : 'NG（ネットにつながっていない可能性）'}`);
let ok = true;
for (const [sel, en, where] of clicks) {
  const hit = hits.find(h => h.en === en && h.where === where);
  console.log(`${hit ? 'OK ' : 'NG '} ${en.padEnd(14)} ${sel}${hit ? `（link_location=${hit.where}）` : ''}`);
  if (!hit) ok = false;
}
console.log(`\nGoogle Analytics へ送られたイベント：${hits.map(h => h.en).join(', ') || 'なし'}`);
process.exit(ok ? 0 : 1);
