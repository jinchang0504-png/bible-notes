import { createTouchFilter, FINGER_SIZE, LIMITS, merge, nibPath, nibRadii, paint, rubs, strokePath, zone } from './touch.js';
import { grammar } from './grammar.js';
import { BOOKS, GENRES, genreOf } from './psalms.js';
import { decode, paginate, parse, sound } from './bible.js';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3500);
}

// ---------- settings and storage: everything stays on this device ----------
const PENS = { ball: ['볼펜', 1], fountain: ['만년필', 1.2], brush: ['붓펜', 1.8], marker: ['형광펜', 7], text: ['글자 칠', 0], rub: ['지우개', 0] }; // name, width factor
const WIDTHS = [1.6, 2.3, 3.2, 4.4, 6]; // page units
const INK = ['#14202b', '#c0322b', '#0b5c8a', '#1f7a55', '#7a4a9c', '#b86a00'], PALE = ['#ffd84a', '#8fd0ff', '#ffa9bd', '#a8e08c', '#cdb5ff', '#ffc38a'], MARKS = ['#ffe27a', '#b9e3d0', '#f7c6d2'];
const prefs = { b: 1, p: 0, half: 0, low: true, tool: 'fountain', nibs: {}, backup: 0, own: false, ...JSON.parse(localStorage.getItem('bible-notes') || '{}') };
if (!PENS[prefs.tool]) prefs.tool = 'fountain';
for (const k in PENS) prefs.nibs[k] = { c: 0, w: 1, ...prefs.nibs[k] };
const savePrefs = () => localStorage.setItem('bible-notes', JSON.stringify(prefs));

// Keys: "i/<book>/<page>" holds pen strokes [{t: pen, c: colour, w: width, p: [x, y, ...], f: [pressure, ...]}],
// "m/<book>/<chapter>" holds painted text (see paint in touch.js). Notes on the user's own text use "i2/" and "m2/":
// its lines break elsewhere, so the two sets never mix. The text itself is in the store "bible" under "own".
const dbReady = new Promise((ok, no) => {
  const r = indexedDB.open('bible-notes', 2);
  r.onupgradeneeded = () => { for (const n of ['notes', 'bible']) if (!r.result.objectStoreNames.contains(n)) r.result.createObjectStore(n); };
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});
async function db(mode, work, store = 'notes') {
  const tx = (await dbReady).transaction(store, mode), req = work(tx.objectStore(store));
  return new Promise((ok, no) => { tx.oncomplete = () => ok(req?.result); tx.onerror = tx.onabort = () => no(tx.error); });
}
const notes = new Map(); // what has been read so far
const noted = new Set(); // every key that holds something
async function load(key) {
  if (!notes.has(key)) { const got = await db('readonly', s => s.get(key)); if (!notes.has(key)) notes.set(key, got || []); }
  return notes.get(key);
}
function put(key, list) {
  notes.set(key, list);
  list.length ? noted.add(key) : noted.delete(key);
  db('readwrite', s => list.length ? s.put(list, key) : s.delete(key))
    .catch(e => { console.error(e); toast('필기를 저장하지 못했어요. 저장 공간을 확인해 주세요'); });
}
const undos = [];
function change(key, list) {
  undos.push([key, notes.get(key)]);
  if (undos.length > 100) undos.shift();
  put(key, list);
  drawTools();
}

// ---------- the Bible ----------
const json = async f => { const r = await fetch(`data/${f}.json`); if (!r.ok) throw new Error(f); return r.json(); };
const cache = {};
const get = f => cache[f] ??= json(f).catch(e => { delete cache[f]; throw e; });
let books, krv, own = null, layoutVersion; // books is the text on the page: krv (built in) or own (from the user's file)
const refs = []; // verse number in the built-in Bible -> [book, chapter, verse]; the word index counts this way
const text = (b, c, v) => books[b - 1].ch[c - 1]?.[v - 1] ?? '(이 본문에는 없는 절이에요)';
const kindOf = k => k.split('/')[0], onOwn = k => kindOf(k).endsWith('2'), shownNotes = () => [...noted].filter(k => onOwn(k) === (books === own));
const OWN = '개역개정';
const unit = b => b === 19 ? '편' : '장';
const name = (b, c, v) => `${books[b - 1].n} ${v ? `${c}:${v}` : c + unit(b)}`;

// ---------- layout ----------
// The page is always 900 x 1380 units with fixed lines, so writing stays on its words. Only the scale changes.
const PW = 900, PH = 1380, ROW = 46, FOLD = PH / 2;
let view = { land: false, aw: 1, ah: 1, s: 1, x: 0, y: 0 }, near = null, sheet = null, target = null;
function layout(move) {
  const app = $('app'), W = app.clientWidth, H = app.clientHeight, land = W > H;
  const l = prefs.low ? 0 : 72, b = prefs.low ? 76 : 0, aw = W - l, ah = H - 56 - b;
  const s = land ? Math.min(ah / FOLD, (aw - 320) / PW) : Math.min(aw / PW, ah / PH);
  app.className = `${prefs.low ? 'low' : 'left'} ${land ? 'land' : 'port'}`;
  const open = !!sheet, high = Math.round(ah * 0.48);
  let y = land ? -prefs.half * FOLD * s : 0;
  if (open && !land && target) { // lift the verse above the sheet
    const last = lineEls.filter(q => q.c === target.c && q.v === target.v).at(-1);
    if (last) y = Math.min(0, ah - high - 16 - (last.row + 1) * ROW * s);
  }
  const x = land && open ? 0 : (aw - PW * s) / 2, sh = land ? Math.min(ah, FOLD * s) : ah;
  view = { land, aw, ah: sh, s, x, y };
  Object.assign($('stage').style, { left: l + 'px', top: '56px', width: aw + 'px', height: sh + 'px' });
  $('pan').hidden = !open;
  Object.assign($('pan').style, land
    ? { left: l + PW * s + 'px', right: 0, top: '56px', bottom: b + 'px', height: 'auto', borderLeft: '1px solid var(--line)', borderTop: 0 }
    : { left: l + 'px', right: 0, top: 'auto', bottom: b + 'px', height: high + 'px', borderLeft: 0, borderTop: '1px solid var(--line)' });
  place(move);
}
function place(move) {
  const { s, x, y } = view, n = near || { z: 1, x: 0, y: 0 };
  $('page').classList.toggle('move', !!move);
  $('page').style.transform = `translate(${n.x + n.z * x}px,${n.y + n.z * y}px) scale(${n.z * s})`;
  $('fitBtn').hidden = !near;
  if (near) $('fitBtn').textContent = `${Math.round(near.z * 100)}% · 원래대로`;
}
const toPage = (X, Y) => { const n = near || { z: 1, x: 0, y: 0 }; return [((X - n.x) / n.z - view.x) / view.s, ((Y - n.y) / n.z - view.y) / view.s]; };
$('fitBtn').onclick = () => { near = null; place(true); };

// ---------- the page ----------
let lineEls = []; // {row, c, v, a, z, el} for every line of text on the page
const suffix = () => books === own ? '2' : '';
const inkKey = () => `i${suffix()}/${prefs.b}/${prefs.p}`, markKey = c => `m${suffix()}/${prefs.b}/${c}`;
function drawPage(slide = 0) {
  const book = books[prefs.b - 1], page = book.p[prefs.p], box = $('lines');
  box.replaceChildren();
  lineEls = [];
  for (let k = 0; k < page.length; k += 5) {
    const [row, c, v, a, z] = page.slice(k, k + 5), top = row * ROW + 'px';
    if (!v) { const h = document.createElement('h2'); h.className = 'hd'; h.style.top = top; h.textContent = name(prefs.b, c); box.append(h); continue; }
    if (!a) {
      const n = document.createElement('button');
      n.className = 'n'; n.style.top = top; n.textContent = v; n.dataset.c = c; n.dataset.v = v;
      n.setAttribute('aria-label', `${name(prefs.b, c, v)} 원어`);
      box.append(n);
    }
    const el = document.createElement('div');
    el.className = 'ln'; el.style.top = top;
    box.append(el);
    lineEls.push({ row, c, v, a, z, el });
  }
  drawMarks();
  drawInk();
  const key = inkKey(), chapters = [...new Set(lineEls.map(q => q.c))];
  Promise.all([key, ...chapters.map(markKey)].map(load)).then(() => { if (key === inkKey()) { drawMarks(); drawInk(); } })
    .catch(e => { console.error(e); toast('저장된 필기를 읽지 못했어요. 앱을 다시 열어 주세요'); });
  const first = lineEls.find(q => q.row >= (view.land || innerWidth > innerHeight ? prefs.half * 15 : 0)) || lineEls[0];
  $('where').textContent = name(prefs.b, target?.c && lineEls.some(q => q.c === target.c && q.v === target.v) ? target.c : first.c) + ' ▾';
  $('prev').disabled = prefs.b === 1 && !prefs.p && !(innerWidth > innerHeight && prefs.half);
  savePrefs();
  if (slide && !matchMedia('(prefers-reduced-motion:reduce)').matches) for (const id of ['lines', 'gm', 'gi']) $(id).animate([{ transform: `translateX(${slide * 60}px)`, opacity: 0 }, {}], { duration: 200, easing: 'ease-out' });
}
function drawMarks(extra) { // extra: [{c, v, s, e, k}] while the pen is still moving
  for (const { c, v, a, z, el } of lineEls) {
    let list = notes.get(markKey(c)) || [];
    for (const q of extra || []) if (q.c === c) list = paint(list, q.v, q.s, q.e, q.k);
    const mine = list.filter(m => m.v === v && m.s < z && m.e > a).sort((p, q) => p.s - q.s), t = text(prefs.b, c, v), out = [];
    let at = a;
    for (const m of mine) {
      const s = Math.max(a, m.s), e = Math.min(z, m.e), span = document.createElement('span');
      if (s > at) out.push(t.slice(at, s));
      span.className = 'k' + m.k;
      span.textContent = t.slice(s, e);
      out.push(span);
      at = e;
    }
    if (at < z) out.push(t.slice(at, z));
    el.replaceChildren(...out);
    el.classList.toggle('here', !!target && target.c === c && target.v === v);
  }
}
const svg = (tag, attrs = {}) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const a in attrs) e.setAttribute(a, attrs[a]); return e; };
const lineWidth = s => WIDTHS[s.w] * PENS[s.t][1], colour = s => (s.t === 'marker' ? PALE : INK)[s.c];
function shape(e, s) {
  const nib = s.t === 'fountain' || s.t === 'brush';
  e.setAttribute('d', nib ? nibPath(s.p, nibRadii(s.p, s.f, lineWidth(s), s.t === 'brush')) : strokePath(s.p));
  e.setAttribute('style', nib ? `fill:${colour(s)}` : `fill:none;stroke:${colour(s)};stroke-width:${lineWidth(s)};stroke-linecap:round;stroke-linejoin:round`);
  return e;
}
const addInk = s => { const e = shape(svg('path'), s); $(s.t === 'marker' ? 'gm' : 'gi').append(e); return e; };
function drawInk() {
  $('gm').replaceChildren();
  $('gi').replaceChildren();
  for (const s of notes.get(inkKey()) || []) addInk(s);
}

function turn(d) {
  const land = view.land, half = prefs.half + d;
  if (land && (half === 0 || half === 1)) prefs.half = half;
  else {
    let { b, p } = prefs;
    p += d;
    if (p < 0) { if (b === 1) return; b--; p = books[b - 1].p.length - 1; }
    if (p >= books[b - 1].p.length) { if (b === 66) return toast('마지막 쪽이에요'); b++; p = 0; }
    Object.assign(prefs, { b, p, half: land && d < 0 ? 1 : 0 });
  }
  near = null;
  if (!sheet || !view.land) { sheet = null; target = null; }
  drawPage(d);
  layout();
}
function go(b, c, v = 1, show = true) {
  const pages = books[b - 1].p;
  for (let p = 0; p < pages.length; p++) for (let k = 0; k < pages[p].length; k += 5) {
    const [row, cc, vv] = pages[p].slice(k, k + 3);
    if (cc !== c || vv !== (v === 1 && !show ? 0 : v)) continue;
    Object.assign(prefs, { b, p, half: row < 15 ? 0 : 1 });
    target = show ? { c, v } : null;
    near = null;
    drawPage();
    layout();
    return;
  }
}
// The way back after following a verse from a list.
let away = null;
function leave() { away ||= { b: prefs.b, p: prefs.p, half: prefs.half, label: $('where').textContent.replace(' ▾', '') }; showBack(); }
function showBack() { $('back').hidden = !away; if (away) $('back').textContent = `‹ ${away.label}`; if (away) $('back').setAttribute('aria-label', away.label + '으로 돌아가기'); }
$('back').onclick = () => { Object.assign(prefs, { b: away.b, p: away.p, half: away.half }); away = null; target = sheet && prefs.b === sheet.b ? { c: sheet.c, v: sheet.v } : null; near = null; showBack(); closeOver(); drawPage(); layout(); };
$('prev').onclick = () => turn(-1);
$('next').onclick = () => turn(1);

// ---------- original words ----------
const short = e => e[3].split(',')[0] || (e[2].split(/[;,(]/)[0].trim() || e[2]);
async function openWords(b, c, v) {
  const L = b < 40 ? 'H' : 'G';
  const [w, lex] = await Promise.all([get('w' + b), get('lex' + L)]);
  const words = w[`${c}:${v}`] || [], title = v === 1 && w[`${c}:0`] || [];
  sheet = { b, c, v, L, lex, title, words, at: title.length, more: 30 };
  target = { c, v };
  $('pan').scrollTop = 0;
  drawMarks();
  layout(true);
  await drawWords();
}
async function drawWords() {
  const my = sheet, all = [...my.title, ...my.words], g = my.L === 'G';
  const chip = (q, i) => { const e = my.lex[q[1].slice(1)]; return `<button data-w="${i}" aria-pressed="${i === my.at}"><b lang="${g ? 'grc' : 'he'}">${esc(q[0])}</b><span>${esc(e ? short(e) : '전치사+대명사')}</span></button>`; };
  let html = `<div class="bar"><span>${esc(name(my.b, my.c, my.v))} 원어</span><button data-x>닫기</button></div>`;
  if (!all.length) html += '<p>이 절은 원어 자료에 없어요. 사본에 따라 없거나 앞뒤 절에 포함된 절이에요.</p>';
  else {
    const n = my.title.length, w = all[my.at], e = my.lex[w[1].slice(1)];
    html += `<div class="cols"><div><div class="heb ${g ? 'gk' : ''}">${n ? `<div class="sub">히브리어 표제</div>${my.title.map(chip).join('')}<div class="sub">본문</div>` : ''}${my.words.map((q, i) => chip(q, i + n)).join('')}</div></div><div class="det">
      <div class="big"><b lang="${g ? 'grc' : 'he'}">${esc(e ? e[0] : w[0])}</b><strong>${esc(e?.[3] || '')}</strong></div>
      <p>${esc(grammar(w[2]))}</p>`;
    if (e) {
      const list = (await get('occ' + my.L))[w[1].slice(1)];
      if (sheet !== my || all[my.at] !== w) return;
      let i = 0;
      const at = list.map(d => i += d);
      html += `<p class="quiet">${e[3] ? '한국어 뜻은 AI 번역. ' : ''}${esc(e[1])}, 스트롱 ${w[1]}<br>${esc(e[2])}</p>
        <h4>이 단어가 쓰인 구절 ${at.length.toLocaleString()}곳</h4>${at.slice(0, my.more).map(verseItem).join('')}${at.length > my.more ? '<button class="more" data-more>더 보기</button>' : ''}`;
    }
    html += '</div></div>';
  }
  if (sheet !== my) return;
  const y = $('pan').scrollTop;
  $('pan').innerHTML = html;
  $('pan').scrollTop = y;
}
const verseItem = i => { const [b, c, v] = refs[i]; return `<button class="item" data-go="${i}"><b>${name(b, c, v)}</b>${esc(text(b, c, v))}</button>`; };
const closeWords = () => { sheet = null; target = null; drawMarks(); layout(true); };
$('pan').onclick = e => {
  const t = e.target.closest('button');
  if (!t) return;
  if ('x' in t.dataset) return closeWords();
  if ('more' in t.dataset) { sheet.more += 100; return void drawWords().catch(failed); }
  if (t.dataset.go) { leave(); return go(...refs[t.dataset.go]); }
  sheet.at = +t.dataset.w;
  sheet.more = 30;
  drawWords().catch(failed);
};
const failed = e => { console.error(e); toast('자료를 불러오지 못했어요. 인터넷에 한 번 연결한 뒤 다시 열어 주세요'); };

// ---------- pens ----------
let cur = null;
// The character under a point of the page: {line, i}. The nearest line and side when it is off the text.
function charAt(x, y, X) {
  if (!lineEls.length) return null;
  const row = Math.floor(y / ROW), line = lineEls.reduce((p, q) => Math.abs(q.row - row) < Math.abs(p.row - row) ? q : p);
  const r = document.createRange(), left = X + $('stage').getBoundingClientRect().left;
  let i = line.a;
  const walk = document.createTreeWalker(line.el, NodeFilter.SHOW_TEXT);
  for (let node; (node = walk.nextNode());) for (let k = 0; k < node.length; k++, i++) {
    r.setStart(node, k);
    r.setEnd(node, k + 1);
    if (left < r.getBoundingClientRect().right) return { line, i };
  }
  return { line, i: line.z - 1 };
}
function between(a, b, k) { // verse ranges from one character to another
  let [p, q] = [a, b].map(t => [lineEls.indexOf(t.line), t.i]);
  if (p[0] > q[0] || p[0] === q[0] && p[1] > q[1]) [p, q] = [q, p];
  const out = [];
  for (let n = p[0]; n <= q[0]; n++) {
    const { c, v, a: s, z } = lineEls[n], from = n === p[0] ? p[1] : s, to = n === q[0] ? q[1] + 1 : z, last = out.at(-1);
    if (last && last.c === c && last.v === v) last.e = to; else out.push({ c, v, s: from, e: to, k });
  }
  return out;
}
function startPen(e, X, Y) {
  const side = e.button === 2 || e.button === 5; // the S Pen's side button erases
  const t = side ? 'rub' : prefs.tool, { c, w } = prefs.nibs[t], key = inkKey();
  if (!notes.has(key) || lineEls.some(q => !notes.has(markKey(q.c)))) return; // still reading what is there
  cur = { id: e.pointerId, t, c, w, key, p: [], f: [], X, Y, t0: e.timeStamp, moved: false, old: notes.get(key), n: e.target.closest?.('.n') };
  if (t === 'text') cur.from = charAt(...toPage(X, Y), X);
  if (t === 'rub') cur.marks = new Map();
  movePen(e, X, Y);
}
function movePen(e, X, Y) {
  const o = $('stage').getBoundingClientRect(), more = e.type === 'pointermove' && e.getCoalescedEvents?.() || [];
  if (Math.hypot(X - cur.X, Y - cur.Y) > LIMITS.move) cur.moved = true;
  if (cur.t === 'text') {
    if (!cur.moved) return;
    cur.sel = between(cur.from, charAt(...toPage(X, Y), X), cur.c + 1);
    return drawMarks(cur.sel);
  }
  for (const q of more.length ? more : [e]) {
    const [x, y] = toPage(q.clientX - o.left, q.clientY - o.top);
    if (cur.t === 'rub') rub(x, y, q.clientX - o.left);
    else if (!cur.p.length || Math.hypot(x - cur.p.at(-2), y - cur.p.at(-1)) * view.s * (near?.z || 1) >= 1) {
      cur.p.push(+x.toFixed(1), +y.toFixed(1));
      cur.f.push(+(e.pointerType === 'pen' ? q.pressure || cur.f.at(-1) || 0.3 : 0.4).toFixed(2));
    }
  }
  if (cur.t !== 'rub') cur.el ? shape(cur.el, cur) : cur.el = addInk(cur);
}
function rub(x, y, X) {
  const [px, py] = cur.at || [x, y], n = Math.ceil(Math.hypot(x - px, y - py) / 8) || 1; // a fast pen skips; rub the whole way
  cur.at = [x, y];
  const now = notes.get(cur.key), left = now.filter(s => { for (let i = 1; i <= n; i++) if (rubs(s.p, px + (x - px) * i / n, py + (y - py) * i / n, 9 + lineWidth(s) / 2)) return false; return true; });
  if (left.length < now.length) { notes.set(cur.key, left); drawInk(); }
  const line = lineEls.find(q => q.row === Math.floor(y / ROW));
  if (!line || x < 84 || x > 610 || !cur.moved && cur.n) return;
  const hit = charAt(x, y, X), key = markKey(line.c), list = notes.get(key);
  const m = list.find(q => q.v === line.v && q.s <= hit.i && q.e > hit.i);
  if (!m) return;
  if (!cur.marks.has(key)) cur.marks.set(key, list);
  notes.set(key, list.filter(q => q !== m));
  drawMarks();
}
function endPen(e, tap) {
  const { t, c, w, p, f, n, el, old, key, marks, sel } = cur;
  const words = n && tap;
  cur = null;
  if (t === 'rub') {
    const now = notes.get(key);
    if (now !== old) { notes.set(key, old); change(key, now); }
    for (const [k, was] of marks) { const after = notes.get(k); notes.set(k, was); change(k, after); }
  } else if (t === 'text') {
    if (sel) for (const ch of new Set(sel.map(q => q.c))) {
      let list = notes.get(markKey(ch));
      for (const q of sel) if (q.c === ch) list = paint(list, q.v, q.s, q.e, q.k);
      change(markKey(ch), list);
    }
    drawMarks();
  } else if (words) el.remove();
  else change(key, [...old, { t, c, w, p, f }]);
  if (words) openWords(prefs.b, +n.dataset.c, +n.dataset.v).catch(failed);
}
function undo() {
  const last = undos.pop();
  if (!last) return;
  const [key, list] = last, [kind, b, n] = key.split('/');
  put(key, list);
  if (+b !== prefs.b || (kind[0] === 'i' ? +n !== prefs.p : !lineEls.some(q => q.c === +n))) toast('다른 쪽에 쓴 것을 되돌렸어요');
  drawMarks();
  drawInk();
  drawTools();
}

function icon(k, w, on) {
  const nib = prefs.nibs[k], col = k === 'marker' ? PALE[nib.c] : on ? '#fff' : INK[nib.c], p = [], f = [];
  let d = '';
  if (k === 'rub') d = '<path d="M17 19l10-13 12 7-7 10H20z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>';
  else if (k === 'text') d = `<rect x="8" y="4" width="36" height="21" rx="3" fill="${MARKS[nib.c]}"/><path d="M20 9h12M26 9v12" stroke="#14202b" stroke-width="2.2" fill="none"/>`;
  else {
    for (let i = 0; i <= 20; i++) { p.push(5 + i * 2.1, 14 - 6 * Math.sin(i / 20 * 6.28)); f.push(0.12 + 0.7 * Math.sin(i / 20 * 3.14)); }
    const width = WIDTHS[w] * PENS[k][1];
    d = k === 'marker' ? `<path d="M8 14h36" stroke="${col}" stroke-width="${Math.min(24, width * 0.55)}"/>`
      : k === 'ball' ? `<path d="${strokePath(p)}" fill="none" stroke="${col}" stroke-width="${width}" stroke-linecap="round"/>` : `<path d="${nibPath(p, nibRadii(p, f, width, k === 'brush'))}" fill="${col}"/>`;
  }
  return `<svg width="52" height="28" viewBox="0 0 52 28" aria-hidden="true">${d}</svg>`;
}
function drawTools() {
  const t = prefs.tool, cs = t === 'marker' ? PALE : t === 'text' ? MARKS : t === 'rub' ? [] : INK;
  $('tools').innerHTML = Object.keys(PENS).map(k => `<button class="tool" data-t="${k}" aria-pressed="${t === k}">${icon(k, prefs.nibs[k].w, t === k)}${PENS[k][0]}</button>`).join('')
    + `<div id="inks" style="${prefs.low ? 'width:228px' : 'height:108px;align-content:flex-start'}">${cs.map((c, i) => `<button data-c="${i}" aria-label="색 ${i + 1}" aria-pressed="${prefs.nibs[t].c === i}" style="--c:${c}"><i></i></button>`).join('')}</div>`
    + `<button class="act" data-undo ${undos.length ? '' : 'disabled'}>되돌리기</button><button class="act" data-move>${prefs.low ? '왼쪽으로' : '아래로'}</button>`;
}
function drawNib(open) {
  $('nib').hidden = !open;
  if (open) $('nib').innerHTML = WIDTHS.map((_, i) => `<button data-n="${i}" aria-label="굵기 ${i + 1}" aria-pressed="${prefs.nibs[prefs.tool].w === i}">${icon(prefs.tool, i)}</button>`).join('');
}
$('tools').onclick = e => {
  const d = e.target.closest('button')?.dataset;
  if (!d) return;
  if (d.t) {
    const again = d.t === prefs.tool && PENS[d.t][1];
    prefs.tool = d.t;
    drawNib(again && $('nib').hidden);
  } else if (d.c) prefs.nibs[prefs.tool].c = +d.c;
  else if ('undo' in d) undo();
  else { prefs.low = !prefs.low; drawNib(false); near = null; layout(); }
  if (d.c) drawNib(!$('nib').hidden);
  savePrefs();
  drawTools();
};
$('nib').onclick = e => { const d = e.target.closest('button')?.dataset; if (!d) return; prefs.nibs[prefs.tool].w = +d.n; savePrefs(); drawTools(); drawNib(false); };

// ---------- touch ----------
const filter = createTouchFilter();
filter.opts.maxSize = FINGER_SIZE.normal;
const tips = new Map();
let pinch = null, pinched = false, penAt = -Infinity;
// Two fingertips spread, close or drag. One finger never moves the page, and nothing moves while the pen is near.
function onPinch(e, type, X, Y) {
  if (type === 'down') {
    if (!tips.size) pinched = false;
    tips.set(e.pointerId, { x: X, y: Y, x0: X, y0: Y, palm: e.timeStamp - penAt < LIMITS.penGuard });
    pinch = tips.size === 2 && !cur ? { on: false } : null;
  }
  const tip = tips.get(e.pointerId);
  if (!tip) return;
  if (Math.max(e.width, e.height) > filter.opts.maxSize) tip.palm = true;
  if (type === 'up' || type === 'cancel') { tips.delete(e.pointerId); pinch = null; return; }
  tip.x = X;
  tip.y = Y;
  if (!pinch || type !== 'move') return;
  const [a, b] = [...tips.values()], mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, d = Math.hypot(a.x - b.x, a.y - b.y), d0 = Math.hypot(a.x0 - b.x0, a.y0 - b.y0);
  if (!pinch.on) {
    if (a.palm || b.palm || cur || e.timeStamp - penAt < LIMITS.penGuard || d0 < 60) { pinch = null; return; }
    if (![a, b].some(q => Math.hypot(q.x - q.x0, q.y - q.y0) > 2 * LIMITS.move)) return;
    const n = near || { z: 1, x: 0, y: 0 };
    pinch = { on: true, d: d0, z: n.z, px: ((a.x0 + b.x0) / 2 - n.x) / n.z, py: ((a.y0 + b.y0) / 2 - n.y) / n.z };
    pinched = true;
  }
  const z = clamp(pinch.z * d / pinch.d, 1, 6), { aw, ah } = view;
  near = z > 1.03 ? { z, x: clamp(mx - pinch.px * z, aw * (1 - z), 0), y: clamp(my - pinch.py * z, ah * (1 - z), 0) } : null;
  place();
}
function onPointer(e) {
  if (e.target.closest?.('#fitBtn')) return;
  const type = { pointerdown: 'down', pointermove: 'move', pointerup: 'up', pointercancel: 'cancel' }[e.type];
  const o = $('stage').getBoundingClientRect(), X = e.clientX - o.left, Y = e.clientY - o.top, pen = e.pointerType !== 'touch';
  if (type === 'down') drawNib(false);
  if (e.pointerType === 'pen') penAt = e.timeStamp;
  const r = filter.handle({ type, id: e.pointerId, kind: e.pointerType, x: X, y: Y, size: Math.max(e.width, e.height), t: e.timeStamp });
  if (pen) {
    if (type === 'down' && !cur) { try { $('stage').setPointerCapture(e.pointerId); } catch {} startPen(e, X, Y); }
    else if (cur?.id === e.pointerId) type === 'move' ? movePen(e, X, Y) : endPen(e, r?.tap);
    return;
  }
  onPinch(e, type, X, Y);
  if (r?.swipe && !pinched && !near) return turn(r.swipe === 'up' || r.swipe === 'left' ? 1 : -1);
  if (!r?.tap || pinched) return;
  const n = document.elementsFromPoint(e.clientX, e.clientY).find(q => q.classList.contains('n'));
  if (n) return void openWords(prefs.b, +n.dataset.c, +n.dataset.v).catch(failed);
  if (near) return;
  const act = zone(X, Y, view.aw, view.ah, 'touch');
  if (act) turn(act === 'next' ? 1 : -1);
}
for (const t of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) $('stage').addEventListener(t, onPointer);
// The wheel turns pages too. A touchpad keeps sending events after the fingers lift, hence the pause between turns.
let rolled = 0, rollAt = 0, turnAt = 0;
$('stage').addEventListener('wheel', e => {
  if (e.ctrlKey) return;
  if (near) { near.x = clamp(near.x - e.deltaX, view.aw * (1 - near.z), 0); near.y = clamp(near.y - e.deltaY, view.ah * (1 - near.z), 0); return place(); }
  rolled = e.timeStamp - rollAt > 200 ? e.deltaY : rolled + e.deltaY;
  rollAt = e.timeStamp;
  if (cur || Math.abs(rolled) < 50 || e.timeStamp - turnAt < 450) return;
  turnAt = e.timeStamp;
  turn(rolled > 0 ? 1 : -1);
  rolled = 0;
}, { passive: true });
$('lines').onclick = e => { const n = e.target.closest('.n'); if (n && !e.detail) openWords(prefs.b, +n.dataset.c, +n.dataset.v).catch(failed); }; // keyboard only; touch and pen come through onPointer
$('app').addEventListener('contextmenu', e => { if (e.target.id !== 'word') e.preventDefault(); });
addEventListener('keydown', e => {
  if (e.target.id === 'word') return;
  if (e.key === 'Escape') over ? closeOver() : sheet && closeWords();
  if (over) return;
  if (['ArrowRight', 'PageDown'].includes(e.key)) turn(1);
  if (['ArrowLeft', 'PageUp'].includes(e.key)) turn(-1);
  if (e.key === 'z' && (e.ctrlKey || e.metaKey)) undo();
});

// ---------- choosing, searching, backup ----------
let over = '', pickBook = 1, genre = '', query = '', found = [], shown = 50, flat;
function openOver(what) { over = what; $('over').hidden = false; $('over').scrollTop = 0; drawNib(false); drawOver(); }
function closeOver() { over = ''; $('over').hidden = true; document.activeElement?.blur(); }
const toggle = what => () => over === what ? closeOver() : openOver(what);
$('where').onclick = () => { if (over === 'book' || over === 'chapter') return closeOver(); pickBook = prefs.b; genre = ''; openOver('chapter'); };
$('find').onclick = () => { toggle('find')(); if (over) $('word').focus(); };
$('menu').onclick = toggle('menu');
function notedChapters(b) { // a page with handwriting counts for every chapter on it
  const out = new Set();
  for (const k of shownNotes()) {
    const [kind, kb, n] = k.split('/');
    if (+kb !== b) continue;
    if (kind[0] === 'm') out.add(+n);
    else { const page = books[b - 1].p[n]; for (let i = 0; i < page?.length; i += 5) out.add(page[i + 1]); }
  }
  return out;
}
function drawOver() {
  const box = $('over');
  if (over === 'book' || over === 'chapter') {
    const has = new Set(shownNotes().map(k => +k.split('/')[1]));
    let html = `<div class="tabs"><button data-tab="book" aria-pressed="${over === 'book'}">책</button><button data-tab="chapter" aria-pressed="${over === 'chapter'}">${books[pickBook - 1].n}</button></div>`;
    if (over === 'book') for (const [title, a, z] of [['구약', 1, 39], ['신약', 40, 66]]) html += `<h3>${title}</h3><div class="gr wide">${books.slice(a - 1, z).map((q, i) => `<button data-b="${a + i}" class="${a + i === prefs.b ? 'now' : ''} ${has.has(a + i) ? 'dot' : ''}">${q.n}</button>`).join('')}</div>`;
    else {
      const count = books[pickBook - 1].ch.length, dots = notedChapters(pickBook), here = pickBook === prefs.b ? +$('where').textContent.match(/(\d+)[장편]/)[1] : 0, ps = pickBook === 19;
      const cell = n => `<button data-c="${n}" class="${n === here ? 'now' : ''} ${dots.has(n) ? 'dot' : ''} ${ps && genreOf[n] === genre ? 'hit' : ''}" ${ps ? `style="--g:${GENRES[genreOf[n]][0]}" aria-label="${n}편 ${genreOf[n]}"` : ''}>${n}</button>`;
      const cells = (a, z) => Array.from({ length: z - a + 1 }, (_, i) => cell(a + i)).join('');
      if (ps) html += `<div class="fil">${Object.keys(GENRES).map(g => `<button data-g="${g}" style="--g:${GENRES[g][0]}" aria-pressed="${g === genre}">${g} ${genreOf.filter(q => q === g).length}</button>`).join('')}</div>`
        + BOOKS.map(([a, z], i) => `<h3>제${i + 1}권 (${a}~${z}편)</h3><div class="gr ${genre ? 'dim' : ''}">${cells(a, z)}</div>`).join('') + '<p class="quiet">분류는 AI 초안이에요. 학자마다 다르게 나누는 시편이 있어요.</p>';
      else html += `<div class="gr" style="margin-top:10px">${cells(1, count)}</div>`;
      if (dots.size) html += '<p class="quiet">점은 필기나 색칠이 있는 곳이에요.</p>';
    }
    box.innerHTML = html;
  } else if (over === 'find') {
    if (!$('word')) {
      box.innerHTML = '<input id="word" type="search" enterkeyhint="search" autocomplete="off" aria-label="찾을 말" placeholder="낱말이나 구절 (예: 여호와는 나의 목자, 요 3:16)"><div id="found"></div>';
      $('word').value = query;
      let wait;
      $('word').oninput = () => { clearTimeout(wait); wait = setTimeout(() => { query = $('word').value; shown = 50; search(); }, 200); };
      $('word').onkeydown = e => { if (e.key === 'Enter') { query = $('word').value; search(); e.target.blur(); } };
    }
    search();
  } else if (over === 'menu') {
    const n = noted.size, last = prefs.backup ? new Date(prefs.backup).toLocaleDateString('ko-KR') : '없음';
    box.innerHTML = `<div class="menu"><h3>본문</h3><p>지금 본문: ${books === own ? OWN + ' (내 파일)' : '개역한글'}. ${own ? '필기는 본문마다 따로 저장돼요.' : `가지고 있는 ${OWN} 파일(txt, csv)을 불러오면 기본 본문으로 써요. 파일은 이 탭에만 저장되고 인터넷에 올라가지 않아요.`}</p>
      <div class="row">${own ? `<button data-swap>${books === own ? '개역한글로' : OWN + '으로'} 보기</button>` : ''}<button data-text>${own ? '다른 파일 불러오기' : OWN + ' 파일 불러오기'}</button></div>
      <h3>백업</h3><p>필기와 색칠은 이 탭에만 저장돼요. 앱이나 Chrome 데이터를 지우면 함께 사라지니 가끔 파일로 남겨 주세요.</p>
      <div class="row"><button data-save ${n ? '' : 'disabled'}>백업 파일 만들기</button><button data-load>백업 가져오기</button></div><p class="quiet">마지막 백업: ${last}. 가져오기는 지금 필기에 더하기만 하고 지우지 않아요.${own ? ` 백업 파일에는 ${OWN} 본문도 들어 있으니 다른 사람에게 보내지 마세요.` : ''}</p>
      <h3>쓰는 법</h3><p>펜은 쓰고, 손가락으로 밀거나 화면 왼쪽과 오른쪽을 눌러 넘겨요. 마우스 휠로도 넘어가요. 절 번호를 누르면 원어가 열려요. 두 손가락으로 벌리면 커져요. 고른 펜을 한 번 더 누르면 굵기를 바꿀 수 있어요.</p>
      <h3>자료</h3><p class="quiet">본문: 성경전서 개역한글판 (대한성서공회, 1961). 시편 표제는 한글 본문에 들어 있지 않아 원어 칸에서만 보여요.<br>
      히브리어: Westminster Leningrad Codex, 문법 표시는 Open Scriptures Hebrew Bible (CC BY 4.0).<br>헬라어: Robinson-Pierpont 비잔틴 본문 (2018). 개역한글이 따른 본문과 다른 곳이 있어요.<br>
      사전: Strong's Dictionaries, Open Scriptures (CC BY-SA). 짧은 한국어 뜻은 AI 번역이라 틀릴 수 있어요. 같은 조건(CC BY-SA)으로 나눠요.<br>절 맞춤: Copenhagen Alliance (CC BY-SA 4.0). 모음: crizin/bible-db.<br>글꼴: IBM Plex Sans KR, Noto Serif (SIL OFL 1.1).</p></div>`;
  } else if (over === 'text') {
    const q = pending, some = (list, title) => list.length ? `<h3>${title} ${list.length.toLocaleString()}개</h3><p class="quiet">${list.slice(0, 8).map(t => esc(t.slice(0, 80))).join('<br>')}${list.length > 8 ? '<br>…' : ''}</p>` : '';
    const bad = q.gone.length > 0 || q.twice.length > 0, like = q.same / q.count;
    box.innerHTML = `<div class="menu"><h3>${bad ? '이 파일은 아직 쓸 수 없어요' : '이 본문이 맞나요?'}</h3>
      <p>${q.count.toLocaleString()}개 절을 읽었어요.${like > 0.9 ? ` ${Math.round(like * 100)}%가 개역한글과 똑같아요. ${OWN} 파일이 맞는지 확인해 주세요.` : ''}</p>
      ${[[1, 1, 1], [19, 23, 1], [43, 3, 16]].map(([b, c, v]) => q.ch[b - 1][c - 1][v - 1] ? `<div class="item"><b>${name(b, c, v)}</b>${esc(q.ch[b - 1][c - 1][v - 1])}</div>` : '').join('')}
      <div class="row">${bad ? '' : '<button data-keep>이 본문으로 쓰기</button>'}<button data-cancel>취소</button></div>
      ${some(q.gone, '없는 장')}${some(q.twice, '내용이 다르게 두 번 나온 절')}${some(q.odd, '읽지 못한 줄')}${some(q.empty, '비어 있어 (없음)으로 채운 절')}${some(q.uneven, '절 수가 다른 장')}</div>`;
  }
}

// ---------- the user's own text ----------
let pending = null;
function useText(mine) {
  const c = +$('where').textContent.match(/(\d+)[장편]/)?.[1] || 1;
  prefs.own = !!(mine && own);
  books = prefs.own ? own : krv;
  flat = null;
  undos.length = 0;
  sheet = away = null;
  showBack();
  drawTools();
  go(prefs.b, c, 1, false);
}
$('textfile').onchange = async () => {
  const files = [...$('textfile').files];
  $('textfile').value = '';
  if (!files.length) return;
  try {
    pending = parse(await Promise.all(files.map(async f => ({ name: f.name, text: decode(await f.arrayBuffer()) }))), krv);
    openOver('text');
  } catch (e) { console.error(e); toast('파일을 읽지 못했어요'); }
};
async function keepText() {
  const font = "400 100px Plex";
  await document.fonts.load(font, '가');
  if (!document.fonts.check(font, '가')) throw new Error('font');
  const pen = document.createElement('canvas').getContext('2d'), seen = {};
  pen.font = font;
  pen.fontKerning = 'none';
  const wide = s => { let w = 0; for (const ch of s) w += seen[ch] ??= pen.measureText(ch).width / 100; return Math.round(w * 1e6) / 1e6; };
  const next = krv.map((k, b) => ({ ch: pending.ch[b], p: paginate(pending.ch[b], wide) }));
  const moved = own && next.some((k, b) => JSON.stringify([k.ch, k.p]) !== JSON.stringify([own[b].ch, own[b].p]));
  if (moved && [...noted].some(onOwn) && !confirm(`지금 ${OWN} 본문 위에 쓴 필기가 있어요. 본문을 바꾸면 글씨가 글자와 어긋날 수 있어요. 먼저 백업하는 게 안전해요. 그래도 바꿀까요?`)) return;
  await setOwn(next);
  pending = null;
  useText(true);
  closeOver();
  toast(`${OWN}을 기본 본문으로 쓰고 있어요`);
}
async function setOwn(list) {
  await db('readwrite', s => s.put(list, 'own'), 'bible');
  own = named(list);
}
const named = list => list.map((k, b) => ({ n: krv[b].n, s: krv[b].s, ch: k.ch, p: k.p }));
function search() {
  const box = $('found'), q = query.replace(/\s+/g, ' ').trim(), solid = q.replace(/ /g, '');
  const ref = q.replace(/요한\s*([123])서/, (_, n) => `요한${'일이삼'[n - 1]}서`).match(/^(\S*?[^\d\s])\s*(\d+)(?:\s*[:장편]\s*(\d+)?\s*절?)?$/);
  let html = '';
  if (ref) {
    const b = books.findIndex(k => k.s === ref[1] || k.n === ref[1]) + 1, c = +ref[2], v = +(ref[3] || 0);
    if (b && books[b - 1].ch[c - 1] && (!v || books[b - 1].ch[c - 1][v - 1])) html += `<button class="item" data-ref="${b},${c},${v}"><b>${name(b, c, v)}로 가기</b>${esc(text(b, c, v || 1))}</button>`;
  }
  if (solid.length < 2) { box.innerHTML = html || (solid ? '<p class="quiet">두 글자 이상 써 주세요.</p>' : ''); return; }
  flat ??= books.flatMap((k, b) => k.ch.flatMap((ch, c) => ch.map((t, v) => [[b + 1, c + 1, v + 1], t.replace(/\s/g, '')])));
  found = flat.filter(q => q[1].includes(solid)).map(q => q[0]);
  const re = new RegExp([...solid].map(c => c.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join('\\s*'), 'g');
  html += `<h3>${found.length.toLocaleString()}개 절</h3>` + found.slice(0, shown).map(([b, c, v]) => { const t = text(b, c, v); let at = 0, out = ''; for (const m of t.matchAll(re)) { out += esc(t.slice(at, m.index)) + `<mark>${esc(m[0])}</mark>`; at = m.index + m[0].length; } return `<button class="item" data-ref="${b},${c},${v}"><b>${name(b, c, v)}</b>${out + esc(t.slice(at))}</button>`; }).join('');
  if (found.length > shown) html += '<button class="more" data-more>더 보기</button>';
  box.innerHTML = html;
}
$('over').onclick = e => {
  const d = e.target.closest('button')?.dataset;
  if (!d) return;
  if (d.tab) { over = d.tab; return drawOver(); }
  if (d.b) { pickBook = +d.b; over = 'chapter'; genre = ''; $('over').scrollTop = 0; return drawOver(); }
  if (d.g) { genre = genre === d.g ? '' : d.g; return drawOver(); }
  if (d.c) { sheet = null; away = null; showBack(); closeOver(); return go(pickBook, +d.c, 1, false); }
  if ('more' in d) { shown += 100; return search(); }
  if (d.ref) { const [b, c, v] = d.ref.split(',').map(Number); leave(); sheet = null; closeOver(); return go(b, c, v || 1, !!v); }
  if ('save' in d) save().catch(err => { console.error(err); toast('백업 파일을 만들지 못했어요'); });
  if ('load' in d) $('file').click();
  if ('text' in d) $('textfile').click();
  if ('swap' in d) { useText(!prefs.own); drawOver(); }
  if ('cancel' in d) { pending = null; openOver('menu'); }
  if ('keep' in d) keepText().catch(err => { console.error(err); toast('본문을 저장하지 못했어요. 저장 공간을 확인해 주세요'); });
};
async function save() {
  const [keys, values] = await Promise.all([db('readonly', s => s.getAllKeys()), db('readonly', s => s.getAll())]);
  const day = new Date().toLocaleDateString('sv'), a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify({ app: 'bible-notes', layout: layoutVersion, own: own?.map(k => ({ ch: k.ch, p: k.p })), notes: Object.fromEntries(keys.map((k, i) => [k, values[i]])) })], { type: 'application/json' }));
  a.download = `필기성경-백업-${day}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  prefs.backup = Date.now();
  savePrefs();
  drawOver();
  toast('백업 파일을 다운로드 폴더에 저장했어요');
}
function valid(key, list, mine) { // a backup is a file from outside: check it before it goes into storage
  const num = x => typeof x === 'number' && isFinite(x), whole = (x, n) => Number.isInteger(x) && x >= 0 && x < n;
  const m = /^([im])(2?)\/(\d+)\/(\d+)$/.exec(key), b = m && (m[2] ? mine : krv)?.[m[3] - 1];
  if (!b || !Array.isArray(list)) return false;
  if (m[1] === 'i') return !!b.p[m[4]] && list.every(s => s && ['ball', 'fountain', 'brush', 'marker'].includes(s.t) && whole(s.c, 6) && whole(s.w, 5) && Array.isArray(s.p) && Array.isArray(s.f) && s.f.length > 0 && s.p.length === s.f.length * 2 && s.p.every(num) && s.f.every(num));
  const ch = b.ch[m[4] - 1];
  return !!ch && list.every(q => q && ch[q.v - 1] && whole(q.s, 999) && whole(q.e, 999) && q.s < q.e && [1, 2, 3].includes(q.k));
}
$('file').onchange = async () => {
  const file = $('file').files[0];
  $('file').value = '';
  if (!file) return;
  try {
    const d = JSON.parse(await file.text());
    if (d.app !== 'bible-notes' || d.layout !== layoutVersion || d.own && !sound(d.own, krv) || !Object.entries(d.notes).every(([k, l]) => valid(k, l, d.own))) return toast('이 앱의 백업 파일이 아니거나 파일이 손상됐어요');
    if (d.own && own && JSON.stringify(d.own) !== JSON.stringify(own.map(k => ({ ch: k.ch, p: k.p })))) return toast(`백업에 든 ${OWN} 본문이 지금 본문과 달라서 가져오지 않았어요`);
    if (d.own && !own) { await setOwn(d.own); useText(true); }
    for (const [k, list] of Object.entries(d.notes)) {
      let now = await load(k);
      if (k[0] === 'i') now = merge(now, list);
      else for (const q of list) if (!now.some(m => m.v === q.v && m.s < q.e && m.e > q.s)) now = paint(now, q.v, q.s, q.e, q.k); // what is painted here stays
      await db('readwrite', s => s.put(now, k));
      notes.set(k, now);
      noted.add(k);
    }
    undos.length = 0;
    drawTools();
    drawMarks();
    drawInk();
    drawOver();
    toast('백업을 가져왔어요');
  } catch (e) { console.error(e); toast('백업 파일을 읽지 못했어요'); }
};

// ---------- start ----------
let awake = null, awakeTimer;
function stayAwake() { // lets the screen sleep ten minutes after the last touch
  clearTimeout(awakeTimer);
  awakeTimer = setTimeout(() => awake?.then(l => l?.release()), 600000);
  if (document.visibilityState === 'visible') awake ??= navigator.wakeLock?.request('screen').then(l => { l.onrelease = () => { awake = null; }; return l; }, () => { awake = null; });
}
addEventListener('pointerdown', stayAwake, true);
document.addEventListener('visibilitychange', stayAwake);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(console.error);
try {
  const data = await json('text');
  books = krv = data.books;
  layoutVersion = data.layout;
  books.forEach((q, b) => q.ch.forEach((ch, c) => ch.forEach((_, v) => refs.push([b + 1, c + 1, v + 1]))));
  const kept = await db('readonly', s => s.get('own'), 'bible');
  if (kept) own = named(kept);
  if (prefs.own && own) books = own; else prefs.own = false;
  if (!books[prefs.b - 1]?.p[prefs.p]) Object.assign(prefs, { b: 1, p: 0, half: 0 });
  drawTools();
  drawPage();
  layout();
  new ResizeObserver(() => { near = null; drawPage(); layout(); }).observe($('app'));
  for (const k of await db('readonly', s => s.getAllKeys())) noted.add(k);
  navigator.storage?.persist?.().catch(() => {});
} catch (e) { failed(e); }
