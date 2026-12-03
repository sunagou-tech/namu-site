// NAMU サイトの書き出し（追加のインストール不要。Node.js だけで動きます）
//
//   使い方：  node build.mjs            → dist/ に公開用のサイトを作る
//            node build.mjs --drafts   → 下書き（draft: true）の記事も含めて作る（確認用）
//            node build.mjs --preview  → 確認用（検索に出さない・白／黒の切り替えボタン付き）
//
//   作るもの：
//     dist/index.html              トップ（コラム欄に最新3件を差し込む）
//     dist/column/index.html       コラム一覧
//     dist/column/<slug>/index.html 記事ページ（1記事1ページ・本文はHTMLに直接入る）
//     dist/sitemap.xml / robots.txt / llms.txt
//     dist/assets/                 写真・動画・共通CSS
//
//   原稿：columns/*.md （先頭が「_」のファイルは見本として無視します）

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(ROOT, 'dist');
const DRAFTS = process.argv.includes('--drafts');
// 確認用（GitHub Pages など）：検索に出さない＋右下に白／黒の切り替えを出す
const PREVIEW = process.argv.includes('--preview');

/* ---------- サイトの設定（ドメインが決まったら url を書き換える） ---------- */
const SITE = {
  url: (process.env.SITE_URL || 'https://namu-salon.example').replace(/\/$/, ''), // 【要変更】本番のドメイン
  name: 'NAMU PROFESSIONAL BEAUTY SALON',
  short: 'NAMU',
  ja: 'ナム',
  area: '三軒茶屋',
  reserve: 'https://beauty.hotpepper.jp/kr/slnH000557707/',
  ga4: process.env.GA4_ID || '', // 【要設定】GA4 の測定ID（G-XXXXXXX）。GA4_ID=G-〜 node build.mjs でも渡せる
  address: '東京都世田谷区野沢1-32-11 三軒茶屋ヒルズ202号室',
  hours: '10:00〜19:00／不定休',
  summary: '三軒茶屋（世田谷区野沢）の韓国式小顔・リフトアップ専門サロン。本場・韓国のリフティング技術で、たるみ・フェイスラインを骨格に合わせて整える。完全予約制の個室サロン。',
};

/* ---------- 小さな道具 ---------- */
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
const write = (p, s) => { const f = path.join(OUT, p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };
const copyDir = (from, to) => {
  if (!fs.existsSync(from)) return;
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    const a = path.join(from, e.name), b = path.join(to, e.name);
    e.isDirectory() ? copyDir(a, b) : fs.copyFileSync(a, b);
  }
};
const fmtDate = d => d.replace(/-/g, '.');

/* ---------- 原稿（Markdown）を読む ---------- */
function parseFront(src, file) {
  const m = src.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) throw new Error(`${file}：先頭の --- で囲んだ設定がありません`);
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) {
    const k = line.match(/^([A-Za-z_]+):\s*(.*)$/);
    if (k) meta[k[1]] = k[2].replace(/^["']|["']$/g, '').trim();
  }
  return { meta, body: m[2] };
}

// Markdown → HTML（コラムで使う書き方だけに対応：見出し・段落・箇条書き・番号・引用・画像・表・太字・リンク）
function inline(s, root) {
  return esc(s)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, u) => {
      const ext = /^https?:/.test(u);
      const href = ext ? u : u.startsWith('/') ? root + u.slice(1) : u;
      return `<a href="${href}"${ext ? ' target="_blank" rel="noopener"' : ''}>${t}</a>`;
    });
}
function mdToHtml(md, root) {
  const lines = md.replace(/\r/g, '').split('\n');
  const out = [], toc = [];
  let i = 0, h2n = 0;
  const isBlockStart = l => /^(#{2,3} |[-*] |\d+\. |> |!\[|\|)/.test(l);
  while (i < lines.length) {
    const l = lines[i];
    if (!l.trim()) { i++; continue; }
    let m;
    if ((m = l.match(/^## (.+)/))) { const id = 's' + (++h2n); toc.push({ id, text: m[1] }); out.push(`<h2 id="${id}">${inline(m[1], root)}</h2>`); i++; continue; }
    if ((m = l.match(/^### (.+)/))) { out.push(`<h3>${inline(m[1], root)}</h3>`); i++; continue; }
    if ((m = l.match(/^!\[([^\]]*)\]\(([^)\s]+)\)/))) {
      const src = /^https?:/.test(m[2]) ? m[2] : root + m[2].replace(/^\//, '');
      out.push(`<figure><img src="${src}" alt="${esc(m[1])}">${m[1] ? `<figcaption>${esc(m[1])}</figcaption>` : ''}</figure>`); i++; continue;
    }
    if (/^[-*] /.test(l)) { const items = []; while (i < lines.length && /^[-*] /.test(lines[i])) items.push(lines[i++].slice(2)); out.push('<ul>' + items.map(t => `<li>${inline(t, root)}</li>`).join('') + '</ul>'); continue; }
    if (/^\d+\. /.test(l)) { const items = []; while (i < lines.length && /^\d+\. /.test(lines[i])) items.push(lines[i++].replace(/^\d+\. /, '')); out.push('<ol>' + items.map(t => `<li>${inline(t, root)}</li>`).join('') + '</ol>'); continue; }
    if (/^> /.test(l)) { const q = []; while (i < lines.length && /^> /.test(lines[i])) q.push(lines[i++].slice(2)); out.push(`<blockquote><p>${q.map(t => inline(t, root)).join('<br>')}</p></blockquote>`); continue; }
    if (/^\|/.test(l)) {
      const rows = []; while (i < lines.length && /^\|/.test(lines[i])) rows.push(lines[i++]);
      const cells = r => r.replace(/^\||\|$/g, '').split('|').map(c => c.trim());
      const body = rows.filter(r => !/^\|[\s:|-]+\|$/.test(r));
      const [head, ...rest] = body;
      out.push(`<div class="table"><table><thead><tr>${cells(head).map(c => `<th>${inline(c, root)}</th>`).join('')}</tr></thead><tbody>${rest.map(r => `<tr>${cells(r).map(c => `<td>${inline(c, root)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    const p = []; while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) p.push(lines[i++].trim());
    out.push(`<p>${p.map(t => inline(t, root)).join('')}</p>`);
  }
  return { html: out.join('\n'), toc };
}

function loadColumns() {
  const dir = path.join(ROOT, 'columns');
  if (!fs.existsSync(dir)) return [];
  const list = [];
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.md') && !f.startsWith('_'))) {
    const { meta, body } = parseFront(fs.readFileSync(path.join(dir, f), 'utf8'), f);
    for (const k of ['title', 'description', 'date']) if (!meta[k]) throw new Error(`columns/${f}：「${k}」がありません`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(meta.date)) throw new Error(`columns/${f}：date は 2026-12-03 の形で書いてください`);
    if (meta.draft === 'true' && !DRAFTS) continue;
    const slug = meta.slug || f.replace(/\.md$/, '');
    if (!/^[a-z0-9-]+$/.test(slug)) throw new Error(`columns/${f}：slug は半角の小文字・数字・ハイフンだけにしてください（${slug}）`);
    list.push({ ...meta, slug, body, updated: meta.updated || meta.date, category: meta.category || 'コラム', image: meta.image || 'assets/photos/treatment.webp', ogImage: meta.ogImage || 'assets/og.jpg', imageAlt: meta.imageAlt || meta.title });
  }
  return list.sort((a, b) => b.date.localeCompare(a.date));
}

/* ---------- トップページから共通部分を取り出す ---------- */
const top = read('index.html');
const css = (top.match(/<style>([\s\S]*?)<\/style>/) || [])[1] || '';
const fonts = (top.match(/<link href="https:\/\/fonts\.googleapis\.com[^>]+>/) || [''])[0];
const themeScript = (top.match(/<script>\s*\(function\(\)\{const r=document\.documentElement[\s\S]*?<\/script>/) || [''])[0];
const headerHtml = (top.match(/<header class="header"[\s\S]*?<\/header>/) || [''])[0];
const footerHtml = (top.match(/<footer>[\s\S]*?<\/footer>/) || [''])[0];
const stickyHtml = (top.match(/<nav class="sticky-cta"[\s\S]*?<\/nav>/) || [''])[0];
const relink = (html, root) => html
  .replace(/href="#top"/g, `href="${root}"`)
  .replace(/href="#([a-z-]+)"/g, (_, id) => id === 'column' ? `href="${root}column/"` : `href="${root}#${id}"`)
  .replace(/href="column\/"/g, `href="${root}column/"`);

const ARTICLE_CSS = `
.page-head{padding:150px 0 48px;background:var(--bg-2)}
.crumbs{display:flex;flex-wrap:wrap;gap:8px;font-size:11.5px;color:var(--ink-3);letter-spacing:.1em;margin-bottom:28px}
.crumbs a{text-decoration:underline;text-underline-offset:3px}
.page-head h1{font-weight:400;font-size:clamp(22px,2.8vw,32px);line-height:1.75;letter-spacing:.1em;max-width:30em;text-wrap:balance}
.page-head .meta{display:flex;gap:18px;margin-top:18px;font-family:var(--en);font-size:13px;letter-spacing:.2em;color:var(--ink-2);text-transform:uppercase}
.page-head .lead{margin-top:22px;max-width:44em;font-size:14px;color:var(--ink-2);line-height:2.1}
.article-wrap{display:grid;grid-template-columns:minmax(0,1fr) 260px;gap:72px;padding:64px 0 120px}
.cover{aspect-ratio:16/9;margin-bottom:48px}
.prose{font-size:15px;line-height:2.15;letter-spacing:.06em;max-width:720px}
.prose h2{font-weight:400;font-size:21px;line-height:1.7;letter-spacing:.1em;margin:64px 0 20px;padding-top:28px;border-top:1px solid var(--line);scroll-margin-top:100px}
.prose h3{font-weight:500;font-size:16.5px;letter-spacing:.08em;margin:36px 0 12px}
.prose p{margin:0 0 22px;color:var(--ink)}
.prose ul,.prose ol{margin:0 0 24px;padding-left:1.4em}
.prose li{margin-bottom:6px}
.prose strong{font-weight:500;background:linear-gradient(transparent 62%,var(--bg-3) 62%)}
.prose a{text-decoration:underline;text-underline-offset:4px}
.prose blockquote{margin:0 0 24px;padding:18px 22px;background:var(--bg-2);border-left:2px solid var(--ink-3);font-size:14px;color:var(--ink-2)}
.prose blockquote p{margin:0;color:inherit}
.prose figure{margin:32px 0}
.prose figcaption{font-size:12px;color:var(--ink-3);margin-top:8px}
.prose .table{overflow-x:auto;margin:0 0 24px}
.prose table{border-collapse:collapse;width:100%;font-size:13.5px}
.prose th,.prose td{border-bottom:1px solid var(--line);padding:12px 10px;text-align:left;vertical-align:top}
.prose th{font-weight:500;background:var(--bg-2)}
.prose th:first-child,.prose td:first-child{width:8.5em;min-width:8.5em;word-break:keep-all}
.toc{position:sticky;top:110px;align-self:start;font-size:12.5px;line-height:1.8}
.toc p{font-family:var(--en);letter-spacing:.3em;text-transform:uppercase;color:var(--ink-3);margin-bottom:12px}
.toc ol{list-style:none;border-left:1px solid var(--line)}
.toc li a{display:block;padding:6px 0 6px 16px;color:var(--ink-2)}
.toc li a:hover{color:var(--ink)}
.cta-box{margin-top:72px;padding:40px;background:var(--bg-2);display:grid;grid-template-columns:1fr auto;gap:24px;align-items:center}
.cta-box h2{border:0;margin:0 0 6px;padding:0;font-size:18px}
.cta-box p{margin:0;font-size:13px;color:var(--ink-2)}
.cta-box .btns{display:flex;flex-direction:column;gap:10px}
.disclaimer{margin-top:28px;font-size:11.5px;color:var(--ink-3);line-height:1.9}
.list-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:40px 32px;padding:64px 0 120px}
@media (max-width:900px){
  .article-wrap{grid-template-columns:minmax(0,1fr);gap:0}
  .article-wrap > article{min-width:0}
  .toc{position:static;order:-1;margin-bottom:40px;padding:20px;background:var(--bg-2)}
  .toc ol{border:0}.toc li a{padding-left:0}
  .cta-box{grid-template-columns:1fr;padding:28px 22px}
  .list-grid{grid-template-columns:1fr}
  .page-head{padding-top:110px}
}`;

function shell({ root, title, description, canonical, image, jsonld, body }) {
  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${canonical}">
<meta property="og:type" content="article">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${canonical}">
<meta property="og:image" content="${image}">
<meta name="twitter:card" content="summary_large_image">
${themeScript}
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
${fonts}
<link rel="stylesheet" href="${root}assets/site.css">
<style>${ARTICLE_CSS}</style>
${jsonld.map(j => `<script type="application/ld+json">${JSON.stringify(j).replace(/</g, '\\u003c')}</script>`).join('\n')}
</head>
<body>
${relink(headerHtml, root).replace('class="header"', 'class="header scrolled"')}
<main>
${body}
</main>
${relink(footerHtml, root)}
${relink(stickyHtml, root)}
<script>
const sticky=document.querySelector('.sticky-cta');
const onScroll=()=>sticky&&sticky.classList.toggle('show',scrollY>300);
addEventListener('scroll',onScroll,{passive:true});onScroll();
</script>
</body>
</html>`;
}

function card(c, root) {
  return `<a class="col-card" href="${root}column/${c.slug}/">
      <div class="photo"><img src="${root}${c.image}" alt="${esc(c.imageAlt)}"></div>
      <div class="meta"><time datetime="${c.date}">${fmtDate(c.date)}</time><span>${esc(c.category)}</span></div>
      <h3>${esc(c.title)}</h3>
      <p>${esc(c.description)}</p>
    </a>`;
}

const ORG = { '@type': 'BeautySalon', name: SITE.name, alternateName: SITE.ja, url: SITE.url + '/', address: { '@type': 'PostalAddress', streetAddress: '野沢1-32-11 三軒茶屋ヒルズ202号室', addressLocality: '世田谷区', addressRegion: '東京都', addressCountry: 'JP' } };

/* ---------- 確認用の部品 ---------- */
const PREVIEW_HEAD = '<meta name="robots" content="noindex,nofollow">';
const PREVIEW_BODY = `<div class="pv-switch" role="group" aria-label="色の確認">
  <span>確認用</span>
  <button type="button" data-t="white">白</button>
  <button type="button" data-t="black">黒</button>
  <span class="pv-sep">書体</span>
  <button type="button" data-f="now">今</button>
  <button type="button" data-f="mincho">明朝</button>
  <button type="button" data-f="thin">細</button>
</div>
<style>
.pv-switch{position:fixed;left:16px;bottom:16px;z-index:80;display:flex;align-items:center;gap:4px;padding:5px 5px 5px 14px;background:#fff;color:#1E1C1A;border:1px solid #DDD6CE;border-radius:999px;box-shadow:0 6px 20px rgba(0,0,0,.15);font:12px/1 "Zen Kaku Gothic New",system-ui,sans-serif;letter-spacing:.08em}
.pv-switch span{margin-right:6px;color:#77706A}
.pv-switch .pv-sep{margin:0 2px 0 10px;padding-left:10px;border-left:1px solid #DDD6CE}
.pv-switch button{all:unset;cursor:pointer;padding:8px 14px;border-radius:999px}
.pv-switch button[aria-pressed="true"]{background:#1E1C1A;color:#fff}
.pv-switch button:focus-visible{outline:2px solid #1E1C1A;outline-offset:2px}
@media (max-width:640px){.pv-switch{bottom:72px;left:12px}}
</style>
<script>
(()=>{const bs=document.querySelectorAll('.pv-switch button'),r=document.documentElement;
const sync=()=>bs.forEach(b=>b.setAttribute('aria-pressed',b.dataset.t?(r.dataset.theme==='black'?'black':'white')===b.dataset.t:(r.dataset.font||'now')===b.dataset.f));
bs.forEach(b=>b.addEventListener('click',()=>{if(b.dataset.t)window.namuSetTheme&&window.namuSetTheme(b.dataset.t);else window.namuSetFont&&window.namuSetFont(b.dataset.f);sync()}));sync();})();
</script>`;
/* ---------- GA4（測定IDがあるときだけ入れる） ---------- */
// 計測するクリック：reserve_click（ホットペッパー予約）/ line_click（LINE）/ tel_click（電話）/ map_click（地図）
// どこで押されたかは link_location（header / sticky_bar / footer / セクションのid）で分かる
const GA_HEAD = id => `<script async src="https://www.googletagmanager.com/gtag/js?id=${id}"></script>
<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag('js',new Date());gtag('config','${id}'${PREVIEW ? ',{debug_mode:true}' : ''});</script>`;
const GA_BODY = `<script>
document.addEventListener('click',function(e){
  var a=e.target.closest('a');if(!a||typeof gtag!=='function')return;
  var href=a.getAttribute('href')||'',t=(a.textContent||'').replace(/\\s+/g,' ').trim(),ev=null;
  if(/hotpepper\\.jp/.test(href))ev='reserve_click';
  else if(/line\\.me|lin\\.ee/.test(href)||a.dataset.todo==='LINE公式URL'||/LINE/.test(t))ev='line_click';
  else if(/^tel:/.test(href)||a.dataset.todo==='電話番号')ev='tel_click';
  else if(/google\\.[a-z.]+\\/maps/.test(href))ev='map_click';
  if(!ev)return;
  var sec=a.closest('header')?'header':a.closest('.sticky-cta')?'sticky_bar':a.closest('footer')?'footer':((a.closest('section[id],aside,[id]')||{}).id||'body');
  gtag('event',ev,{link_location:sec,link_text:t.slice(0,40),link_url:a.href,transport_type:'beacon'});
});
</script>`;
const withGA = html => SITE.ga4 ? html.replace('</head>', GA_HEAD(SITE.ga4) + '\n</head>').replace(/<\/body>(?![\s\S]*<\/body>)/, GA_BODY + '\n</body>') : html;

const withPreview = html => withGA(PREVIEW ? html.replace('</head>', PREVIEW_HEAD + '\n</head>').replace(/<\/body>(?![\s\S]*<\/body>)/, PREVIEW_BODY + '\n</body>') : html);

/* ---------- 書き出し ---------- */
const columns = loadColumns();
fs.rmSync(OUT, { recursive: true, force: true });
copyDir(path.join(ROOT, 'assets'), path.join(OUT, 'assets'));
write('assets/site.css', css);

// 記事ページ
for (const c of columns) {
  const root = '../../';
  const url = `${SITE.url}/column/${c.slug}/`;
  const { html, toc } = mdToHtml(c.body, root);
  const body = `
<section class="page-head">
  <div class="wrap">
    <nav class="crumbs" aria-label="パンくず"><a href="${root}">トップ</a><span>›</span><a href="${root}column/">コラム</a><span>›</span><span>${esc(c.title)}</span></nav>
    <h1>${esc(c.title)}</h1>
    <div class="meta"><time datetime="${c.date}">${fmtDate(c.date)}</time>${c.updated !== c.date ? `<span>更新 ${fmtDate(c.updated)}</span>` : ''}<span>${esc(c.category)}</span></div>
    <p class="lead">${esc(c.description)}</p>
  </div>
</section>
<div class="wrap article-wrap">
  <article>
    <div class="photo cover"><img src="${root}${c.image}" alt="${esc(c.imageAlt)}"></div>
    <div class="prose">
${html}
    <aside class="cta-box">
      <div><h2>${SITE.area}の韓国式小顔・リフトアップサロン NAMU</h2><p>${esc(SITE.address)}<br>${esc(SITE.hours)}・完全予約制</p></div>
      <div class="btns"><a class="btn btn-ink" href="${SITE.reserve}" target="_blank" rel="noopener">Web予約（24時間）</a><a class="btn btn-line" href="${root}#menu">メニュー・料金を見る</a></div>
    </aside>
    <p class="disclaimer">※施術の感じ方・仕上がりには個人差があります。記事の内容は公開日時点の情報です。</p>
    </div>
  </article>
  ${toc.length ? `<nav class="toc" aria-label="目次"><p>Contents</p><ol>${toc.map(t => `<li><a href="#${t.id}">${esc(t.text)}</a></li>`).join('')}</ol></nav>` : '<div></div>'}
</div>`;
  const jsonld = [
    { '@context': 'https://schema.org', '@type': 'BlogPosting', headline: c.title, description: c.description, datePublished: c.date, dateModified: c.updated, image: `${SITE.url}/${c.image}`, mainEntityOfPage: url, inLanguage: 'ja', author: { ...ORG }, publisher: { ...ORG } },
    { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'トップ', item: SITE.url + '/' },
      { '@type': 'ListItem', position: 2, name: 'コラム', item: SITE.url + '/column/' },
      { '@type': 'ListItem', position: 3, name: c.title, item: url } ] },
  ];
  write(`column/${c.slug}/index.html`, withPreview(shell({ root, title: `${c.title}｜${SITE.short} ${SITE.area}`, description: c.description, canonical: url, image: `${SITE.url}/${c.ogImage}`, jsonld, body })));
}

// コラム一覧
{
  const root = '../';
  const body = `
<section class="page-head">
  <div class="wrap">
    <nav class="crumbs" aria-label="パンくず"><a href="${root}">トップ</a><span>›</span><span>コラム</span></nav>
    <h1>コラム</h1>
    <p class="lead">${SITE.area}の韓国式小顔・リフトアップサロン NAMU が、フェイスライン・肌・サロン選びのよくある疑問にお答えします。</p>
  </div>
</section>
<div class="wrap list-grid">
  ${columns.length ? columns.map(c => card(c, root)).join('\n  ') : '<p class="col-empty">コラムは準備中です。</p>'}
</div>`;
  write('column/index.html', withPreview(shell({ root, title: `コラム｜${SITE.short} ${SITE.area}の韓国式小顔・リフトアップサロン`, description: `${SITE.area}の韓国式小顔・リフトアップサロン NAMU のコラム一覧。`, canonical: `${SITE.url}/column/`, image: `${SITE.url}/assets/og.jpg`, jsonld: [{ '@context': 'https://schema.org', '@type': 'CollectionPage', name: 'コラム', url: `${SITE.url}/column/`, isPartOf: { '@type': 'WebSite', name: SITE.name, url: SITE.url + '/' } }], body })));
}

// トップ（コラム欄に最新3件。canonical を足す）
write('index.html', withPreview(top
  .replace('<!-- COLUMN_LIST -->', columns.length ? columns.slice(0, 3).map(c => card(c, '')).join('\n') : '<p class="col-empty">コラムは準備中です。</p>')
  .replace('</head>', `<link rel="canonical" href="${SITE.url}/">\n</head>`)));

// サイトマップ・robots.txt・llms.txt
const today = new Date().toISOString().slice(0, 10);
write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${SITE.url}/</loc><lastmod>${today}</lastmod></url>
  <url><loc>${SITE.url}/column/</loc><lastmod>${columns[0]?.updated || today}</lastmod></url>
${columns.map(c => `  <url><loc>${SITE.url}/column/${c.slug}/</loc><lastmod>${c.updated}</lastmod></url>`).join('\n')}
</urlset>
`);
// AIの読み取りロボットも含めて、すべて許可（LLMO のため）
write('robots.txt', PREVIEW ? `User-agent: *
Disallow: /
` : `User-agent: *
Allow: /

Sitemap: ${SITE.url}/sitemap.xml
`);
write('llms.txt', `# ${SITE.name}（${SITE.ja}）

> ${SITE.summary}

- 住所：${SITE.address}
- 営業：${SITE.hours}
- 予約：${SITE.reserve}

## ページ
- [トップ](${SITE.url}/)：コンセプト、メニュー・料金、店内、初めての方へ、よくある質問、アクセス
- [コラム一覧](${SITE.url}/column/)

## コラム
${columns.map(c => `- [${c.title}](${SITE.url}/column/${c.slug}/)：${c.description}`).join('\n')}
`);

console.log(`書き出し完了：dist/（コラム ${columns.length} 件${DRAFTS ? '・下書きを含む' : ''}${PREVIEW ? '・確認用' : ''}）`);
if (!SITE.ga4) console.log('※ GA4 の測定IDが未設定のため、計測タグは入っていません（GA4_ID=G-〜 で入ります）。');
if (SITE.url.includes('example')) console.log('※ SITE_URL が仮のままです。本番前に build.mjs の url を書き換えるか、SITE_URL=https://〜 node build.mjs で実行してください。');
