// ブラウザの中で動く表示チェック。qa/run.mjs がページに読み込んで使う。
// 返す値：見つかった問題の配列 [{ kind, msg, where }]
window.namuChecks = function namuChecks() {
  const issues = [];
  const vw = document.documentElement.clientWidth;
  const vh = innerHeight;
  const add = (kind, el, msg) => issues.push({ kind, msg, where: describe(el) });

  function describe(el) {
    if (!el || !el.tagName) return '';
    const parts = [];
    for (let e = el; e && e !== document.body && parts.length < 4; e = e.parentElement) {
      let s = e.tagName.toLowerCase();
      if (e.id) { s += '#' + e.id; parts.unshift(s); break; }
      if (e.classList.length) s += '.' + [...e.classList].slice(0, 2).join('.');
      parts.unshift(s);
    }
    const text = (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 30);
    return parts.join(' > ') + (text ? `「${text}」` : '');
  }
  const visible = el => {
    if (el.closest('[hidden],details:not([open]) > :not(summary),[aria-hidden="true"],.pv-switch')) return false;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  // 祖先に overflow で切っている箱があり、その箱が画面内なら「意図的に隠している」とみなす
  const clippedByAncestor = el => {
    for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      const cs = getComputedStyle(a);
      if (/(hidden|clip|auto|scroll)/.test(cs.overflowX) || /(hidden|clip)/.test(cs.overflow)) {
        const r = a.getBoundingClientRect();
        if (r.left >= -1 && r.right <= vw + 1) return true;
      }
    }
    return false;
  };

  /* ② 横のはみ出し（ページ全体が横にスクロールする） */
  if (document.documentElement.scrollWidth > vw + 1) {
    issues.push({ kind: '横スクロール', msg: `ページの幅 ${document.documentElement.scrollWidth}px が画面 ${vw}px を超えています`, where: 'html' });
  }

  /* ④ 画面の端で切れている文字・画像 */
  for (const el of document.body.querySelectorAll('*')) {
    if (/^(SCRIPT|STYLE|BR|SOURCE|TEMPLATE)$/.test(el.tagName)) continue;
    if (!visible(el)) continue;
    const cs = getComputedStyle(el);
    if (cs.position === 'fixed' && (el.classList.contains('sticky-cta') || el.closest('.sticky-cta'))) continue;
    const r = el.getBoundingClientRect();
    const hasOwnText = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
    const isMedia = /^(IMG|VIDEO|IFRAME|SVG)$/i.test(el.tagName);
    if (!hasOwnText && !isMedia) continue;
    if ((r.right > vw + 1 || r.left < -1) && !clippedByAncestor(el)) {
      add('画面の端で切れる', el, `左 ${Math.round(r.left)}px／右 ${Math.round(r.right)}px（画面 ${vw}px）`);
    }
    // 縦書きの文字が、自分の箱や画面の高さからはみ出していないか
    if (hasOwnText && /vertical/.test(cs.writingMode)) {
      if (r.bottom > innerHeight + 1 && r.top < innerHeight && el.closest('#hero')) add('縦書きが画面の下で切れる', el, `下 ${Math.round(r.bottom)}px（画面の高さ ${innerHeight}px）`);
    }
    // 自分の箱の中で文字が切れている（overflow で隠れている）
    if (hasOwnText && /(hidden|clip)/.test(cs.overflowX) && el.scrollWidth > el.clientWidth + 1) {
      add('枠の中で文字が切れる', el, `中身 ${el.scrollWidth}px／枠 ${el.clientWidth}px`);
    }
  }

  /* ③ 最後の行が1〜2文字だけの改行 */
  const blockChild = el => [...el.querySelectorAll('*')].some(c => !/^inline/.test(getComputedStyle(c).display) && getComputedStyle(c).display !== 'none' && !/^(BR|WBR)$/.test(c.tagName));
  const textEls = document.body.querySelectorAll('p,h1,h2,h3,h4,li,dt,dd,figcaption,summary,th,td,blockquote,.btn,.menu-row > span,.h-ja,.eyebrow,.lead,.ja-copy,.who,.note');
  for (const el of textEls) {
    if (!visible(el) || blockChild(el)) continue;
    if (/vertical/.test(getComputedStyle(el).writingMode)) continue; // 縦書きは行の数え方が違うので対象外
    const chars = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.parentElement && n.parentElement.closest('[aria-hidden="true"]')) continue;
      const t = n.textContent;
      for (let i = 0; i < t.length; ) {
        const cp = t.codePointAt(i), len = cp > 0xffff ? 2 : 1;
        const ch = t.slice(i, i + len);
        if (ch.trim()) {
          const range = document.createRange(); range.setStart(n, i); range.setEnd(n, i + len);
          const rr = range.getClientRects()[0];
          if (rr && rr.width > 0) chars.push({ ch, top: rr.top, h: rr.height });
        }
        i += len;
      }
    }
    if (chars.length < 4) continue;
    const lines = [];
    for (const c of chars) {
      const last = lines[lines.length - 1];
      if (!last || c.top > last.top + Math.max(4, last.h * 0.6)) lines.push({ top: c.top, h: c.h, text: c.ch });
      else last.text += c.ch;
    }
    if (lines.length >= 2 && [...lines[lines.length - 1].text].length <= 2) {
      add('最後の行が短い', el, `最後の行「${lines[lines.length - 1].text}」（${lines.length}行）`);
    }
    // <br> で区切った見出しなど、途中の行が1〜2文字だけになっていないか
    if (el.querySelector('br')) {
      lines.slice(0, -1).forEach((ln, k) => { if (k > 0 && [...ln.text].length <= 2) add('途中の行が短い', el, `${k + 1}行目「${ln.text}」`); });
    }
  }

  /* ⑤ スクロールしても出てこない所（run.mjs が最後までスクロールしてから呼ぶ） */
  for (const el of document.querySelectorAll('.reveal')) {
    if (el.closest('[hidden]')) continue;
    if (parseFloat(getComputedStyle(el).opacity) < 0.9) add('出てこない', el, `opacity ${getComputedStyle(el).opacity}`);
  }
  for (const img of document.images) {
    if (img.closest('[hidden]')) continue;
    if (!img.complete || !img.naturalWidth) add('画像が表示されない', img, img.getAttribute('src'));
  }
  // いちばん下の文字が、固定の予約バーなどに隠れていないか
  const footerTexts = [...document.querySelectorAll('footer *')].filter(e => visible(e) && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()));
  const lastText = footerTexts[footerTexts.length - 1];
  if (lastText) {
    const r = lastText.getBoundingClientRect();
    const x = Math.min(vw - 2, Math.max(1, r.left + Math.min(r.width / 2, 20))), y = r.top + r.height / 2;
    if (y >= 0 && y <= vh) {
      const hit = document.elementFromPoint(x, y);
      if (hit && !lastText.contains(hit) && !hit.contains(lastText)) add('下の固定バーに隠れる', lastText, `重なっている要素：${describe(hit)}`);
    }
  }
  return issues;
};
