import { createTouchFilter, FINGER_SIZE, LIMITS, merge, nibPath, nibRadii, paint, rubs, strokePath, tidy } from './touch.js';
import { grammar } from './grammar.js';
import { BOOKS, GENRES, genreOf } from './psalms.js';
import { greek, hebrew } from './reading.js';
import { decode, paginate, parse, regrid, rowsOf, sheets, sound } from './bible.js';
import { dateText, kindFor, KINDS, newest, newId, sameText, sound as soundSermon } from './sermons.js';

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
const WIDTHS = [1.6, 2.3, 3.2, 4.4, 6], THIN = 0.6, THICK = 12; // page units; WIDTHS are the five steps of older strokes, THIN and THICK the ends of the slider
const INK = ['#14202b', '#c0322b', '#0b5c8a', '#1f7a55', '#7a4a9c', '#b86a00'], PALE = ['#ffd84a', '#8fd0ff', '#ffa9bd', '#a8e08c', '#cdb5ff', '#ffc38a'], MARKS = ['#ffe27a', '#b9e3d0', '#f7c6d2'];
const prefs = { b: 1, c: 1, top: 0, tool: 'fountain', nibs: {}, backup: 0, own: false, sermon: '', size: {}, pen: 'fountain', mark: 'marker', fast: true, ...JSON.parse(localStorage.getItem('bible-notes') || '{}') };
if (!PENS[prefs.tool]) prefs.tool = 'fountain';
for (const k in PENS) { const n = prefs.nibs[k] = { c: 0, w: 1, ...prefs.nibs[k] }; n.z ??= WIDTHS[n.w]; }
const savePrefs = () => localStorage.setItem('bible-notes', JSON.stringify(prefs));

// Keys: "s/<book>/<chapter>" holds pen strokes [{t: pen, c: colour, w: step in WIDTHS, z: width, p: [x, y, ...], f: [pressure, ...]}]
// (no z in older strokes; "i/<book>/<page>" in older data, see upgrade),
// "m/<book>/<chapter>" holds painted text (see paint in touch.js). Notes on the user's own text use "s2/" and "m2/":
// its lines break elsewhere, so the two sets never mix. The text itself is in the store "bible" under "own".
// While a sermon is open the same keys end in "/<sermon id>", and "n/<sermon id>" holds its blank sheet, so nothing
// written for one sermon shows in another or in the reader's own study. The sermons themselves are in the store "sermons".
const dbReady = new Promise((ok, no) => {
  const r = indexedDB.open('bible-notes', 3);
  r.onupgradeneeded = () => { for (const n of ['notes', 'bible', 'sermons']) if (!r.result.objectStoreNames.contains(n)) r.result.createObjectStore(n); };
  r.onblocked = () => toast('다른 창에 열린 필기 성경을 닫아 주세요');
  r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); ok(r.result); };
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
// A chapter is saved as a whole. With hundreds of strokes that takes long enough to hold up the next one, so a full
// chapter waits for a pause in the writing, five seconds at most. Leaving the app saves at once.
const late = new Map(); // key -> what is still to be saved
let lateTimer, lateSince = 0;
function put(key, list) {
  notes.set(key, list);
  list.length ? noted.add(key) : noted.delete(key);
  if (!late.size) lateSince = Date.now();
  late.set(key, list);
  clearTimeout(lateTimer);
  if (list.length < 200) flush(); else lateTimer = setTimeout(flush, clamp(lateSince + 5000 - Date.now(), 0, 600));
}
async function flush() {
  clearTimeout(lateTimer);
  const all = [...late];
  late.clear();
  if (all.length) await db('readwrite', s => { for (const [key, list] of all) list.length ? s.put(list, key) : s.delete(key); })
    .catch(e => { console.error(e); toast('필기를 저장하지 못했어요. 저장 공간을 확인해 주세요'); });
}
let store;
dbReady.then(d => { store = d; }, () => {});
function flushNow() { // the page may be gone in a moment: nothing here waits, and commit() lets the browser finish alone
  if (!late.size || !store) return;
  try {
    const tx = store.transaction('notes', 'readwrite'), s = tx.objectStore('notes'), all = [...late];
    for (const [key, list] of all) list.length ? s.put(list, key) : s.delete(key);
    tx.commit();
    tx.oncomplete = () => { for (const [key, list] of all) if (late.get(key) === list) late.delete(key); };
  } catch (e) { console.error(e); flush(); }
}
addEventListener('pagehide', flushNow);
document.addEventListener('visibilitychange', () => { if (document.hidden) flushNow(); });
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
const kindOf = k => k.split('/')[0], onOwn = k => kindOf(k).endsWith('2'), shownNotes = () => [...noted].filter(k => k.split('/').length === 3 && onOwn(k) === (books === own)); // the reader's own study only
const OWN = '개역개정';
const unit = b => b === 19 ? '편' : '장';
const name = (b, c, v) => `${books[b - 1].n} ${v ? `${c}:${v}` : c + unit(b)}`;

// ---------- layout ----------
// Every chapter is one sheet, 900 units wide with fixed lines, so writing stays on its words. Only the scale and the
// scroll position (prefs.top, in units) change.
const PW = 900, ROW = 46; // PW: the width the text was laid out for; the paper goes on to the right as far as there is room or ink
const DESK = 16, TABS = 112, PANEL = 346, HEADER = 72; // CSS px: leather left of the paper, index tabs beside it, the panel on the right, the tabs above the paper when upright
const TEXT = 640, SMALL = 0.45, LARGE = 4; // TEXT: units the text needs; SMALL, LARGE: how far two fingers can take its size
let view = { land: false, aw: 1, ah: 1, vh: 1, s: 1, x: 0, w: 1 }, sheet = null, target = null, high = 1380; // s: text size, in px per unit; x, w: where the paper lies on the stage
let big = 0, left = 0, far = PW; // big: how far the notes margin reaches while only it shows, enlarged, else 0; left: units out of sight on the left; far: where the ink ends on the right
// The text size belongs to the reader. It is kept for each way of holding the tablet, apart for study and sermons.
const sizeKey = () => (view.land ? 'l' : 'p') + (sermon ? 's' : '');
const usual = () => { const W = $('app').clientWidth; return { l: W / 1280, p: 0.76 * W / 800, ls: 0.8 * W / 1280, ps: W / 800 }[sizeKey()]; };
const room = () => Math.max(PW, far + 24, view.w / view.s); // units from the left of the paper to the end of the notes margin
// The margin alone fills the paper when enlarged. A strip stays free for the verse numbers.
const MARGIN = 626, STRIP = 64;
const scale = () => big ? (view.w - STRIP) / (big - MARGIN) : view.s;
const shift = () => view.x - (big ? MARGIN * scale() - STRIP : left * view.s);
const tight = () => !big && view.w / view.s < TEXT; // the text is larger than the paper: a finger moves it every way
function layout(move) {
  const app = $('app'), W = app.clientWidth, H = app.clientHeight, land = W > H, top = land ? 0 : HEADER;
  const on = !!sermon, open = !!sheet, all = land ? W - DESK - TABS - 8 : W; // a sermon has its own sheet beside or below the text
  view.land = land;
  const s = clamp(prefs.size[sizeKey()] || usual(), SMALL, LARGE), w = on && land ? Math.round(clamp(TEXT * s, all * 0.35, all * 0.6)) : all;
  const low = Math.round(H * (on ? 0.6 : 0.48)), x = land ? DESK : 0;
  const sw = on && land ? DESK + w : W, sh = on && !land ? H - top - low : H - top;
  app.classList.toggle('land', land);
  app.classList.toggle('port', !land);
  app.classList.toggle('preach', on);
  if (drawerOpen) push($('drawer').offsetWidth);
  view = { land, aw: sw, ah: sh, vh: open && !land && !on ? sh - low : sh, s, x, w };
  Object.assign($('stage').style, { left: 0, top: top + 'px', width: sw + 'px', height: sh + 'px' });
  const set = (k, v) => app.style.setProperty(k, v + 'px');
  set('--x', x);
  set('--w', w);
  set('--tabs', land ? DESK + all : 0);
  set('--lift', open && !land && !on ? low : 0);
  set('--panel-left', land ? W - PANEL : 0);
  set('--panel-low', low);
  set('--quick', !land && (on ? !pad.big : open) ? low : 0);
  set('--cover', land && !on && (open || over) ? DESK + all - (W - PANEL) : 0);
  app.style.setProperty('--aside', 1 - (x + 24 * s) / $('drawer').offsetWidth); // the empty left margin goes under the drawer
  $('pan').hidden = !open;
  $('note').hidden = !on;
  const box = land ? { x: pad.big ? DESK : DESK + w, y: 0, w: pad.big ? all : all - w, h: H } : { x: 0, y: pad.big ? top : H - low, w: W, h: pad.big ? H - top : low };
  Object.assign($('note').style, { left: box.x + 'px', top: box.y + 'px', width: box.w + 'px', height: box.h + 'px' });
  drawTabs();
  place(move);
  Object.assign(pad, { s: box.w / NW, vh: box.h - HEAD });
  if (on) placeNote();
}
function place(move) {
  const S = scale(), seen = view.vh / S;
  left = clamp(left, 0, Math.max(0, (sermon ? Math.max(TEXT, far) : room()) - view.w / view.s));
  prefs.top = clamp(prefs.top, 0, Math.max(0, high - seen));
  $('page').classList.toggle('move', !!move);
  $('page').style.transform = `translate(${shift() - view.x}px,${-prefs.top * S}px) scale(${S})`;
  $('at').hidden = prefs.top < 3 * ROW; // the chapter's own title is out of sight
  $('bar').hidden = seen >= high;
  Object.assign($('bar').style, { top: prefs.top / high * view.vh + 'px', height: seen / high * view.vh + 'px' });
  $('page').classList.toggle('wide', !!big);
  $('page').style.setProperty('--small', 1 / S);
  $('wide').hidden = !!sermon; // a sermon has its own sheet instead of the margin
  $('wide').textContent = big ? '본문 보기' : '크게';
  $('wide').setAttribute('aria-label', big ? '본문으로 돌아가기' : '노트 크게 보기');
  clearTimeout(saving);
  saving = setTimeout(savePrefs, 300);
}
// Two fingers set the text size. The number shows meanwhile and a little longer; a tap on it brings the usual size back.
let sizeTimer;
function resize(s) {
  if (Math.abs(s / usual() - 1) < 0.04) delete prefs.size[sizeKey()]; else prefs.size[sizeKey()] = +clamp(s, SMALL, LARGE).toFixed(3);
  if (sermon && view.land) layout(); // the sheet gets what the text leaves
  view.s = clamp(prefs.size[sizeKey()] || usual(), SMALL, LARGE);
  $('fitBtn').textContent = `${Math.round(view.s / usual() * 100)}%${prefs.size[sizeKey()] ? ' · 원래대로' : ''}`;
  $('fitBtn').hidden = false;
  clearTimeout(sizeTimer);
  sizeTimer = setTimeout(() => { $('fitBtn').hidden = true; }, 3000);
}
let saving;
function reveal(c, v) { // scrolls just enough to show a verse
  const rows = lineEls.filter(q => q.c === c && q.v === v).map(q => q.row), seen = view.vh / scale();
  if (!rows.length) return;
  const a = (rows[0] - 1) * ROW, z = (rows.at(-1) + 1) * ROW + 16;
  if (a < prefs.top || z > prefs.top + seen) prefs.top = Math.min(a, Math.max(a - seen / 4, z - seen));
}
const toPage = (X, Y) => [(X - shift()) / scale(), Y / scale() + prefs.top];
$('fitBtn').onclick = () => { delete prefs.size[sizeKey()]; left = 0; $('fitBtn').hidden = true; layout(true); };
$('wide').onclick = () => { stopScroll(); big = big ? 0 : room(); left = 0; place(true); };

// ---------- the page ----------
let lineEls = []; // {row, c, v, a, z, el} for every line of text on the page
const suffix = () => books === own ? '2' : '';
const tag = () => sermon ? '/' + sermon.id : '';
const inkKey = () => `s${suffix()}/${prefs.b}/${prefs.c}${tag()}`, markKey = c => `m${suffix()}/${prefs.b}/${c}${tag()}`, noteKey = () => 'n' + tag();
function drawPage(slide = 0) {
  const page = books[prefs.b - 1].q[prefs.c - 1], box = $('lines');
  box.replaceChildren();
  lineEls = [];
  high = rowsOf(page) * ROW;
  $('page').style.height = high + 'px';
  for (const id of ['gm', 'gi']) $(id).setAttribute('viewBox', `0 0 ${PW} ${high}`);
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
  drawTabs();
  drawMarks();
  drawInk();
  const key = inkKey();
  Promise.all([key, markKey(prefs.c)].map(load)).then(() => { if (key === inkKey()) { drawMarks(); drawInk(); } })
    .catch(e => { console.error(e); toast('저장된 필기를 읽지 못했어요. 앱을 다시 열어 주세요'); });
  $('at').textContent = $('place').textContent = document.title = name(prefs.b, prefs.c);
  savePrefs();
  if (slide && !matchMedia('(prefers-reduced-motion:reduce)').matches) for (const id of ['lines', 'gm', 'gi']) $(id).animate([{ transform: `translateX(${slide * 40}px)`, opacity: 0 }, {}], { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)' });
}
function drawMarks(extra) { // extra: [{c, v, s, e, k}] while the pen is still moving
  for (const line of lineEls) {
    const { c, v, a, z, el } = line;
    let list = notes.get(markKey(c)) || [];
    for (const q of extra || []) if (q.c === c) list = paint(list, q.v, q.s, q.e, q.k);
    const mine = list.filter(m => m.v === v && m.s < z && m.e > a).sort((p, q) => p.s - q.s), t = text(prefs.b, c, v), out = [], now = JSON.stringify(mine);
    el.classList.toggle('here', !!target && target.c === c && target.v === v);
    if (line.now === now) continue; // a long chapter has hundreds of lines
    line.now = now;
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
  }
}
const svg = (tag, attrs = {}) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const a in attrs) e.setAttribute(a, attrs[a]); return e; };
const lineWidth = s => (s.z ?? WIDTHS[s.w]) * PENS[s.t][1], colour = s => (s.t === 'marker' ? PALE : INK)[s.c];
function shape(e, s) {
  const nib = s.t === 'fountain' || s.t === 'brush';
  e.setAttribute('d', nib ? nibPath(s.p, nibRadii(s.p, s.f, lineWidth(s), s.t === 'brush')) : strokePath(s.p));
  e.setAttribute('style', nib ? `fill:${colour(s)}` : `fill:none;stroke:${colour(s)};stroke-width:${lineWidth(s)};stroke-linecap:round;stroke-linejoin:round`);
  return e;
}
// ---------- wet ink ----------
// While the pen is down its line is drawn on two canvases over the paper and nothing else on the page changes: `dry` only
// gains the part that is settled, `wet` is wiped and redrawn with the few points at the tip. When the pen lifts, the same
// line joins the others as a path. prefs.fast lets the browser show the canvases without waiting for the page.
let dry, wet, dryTimer;
function wetInk(note) {
  const host = $(note ? 'nstage' : 'paper'), W = host.clientWidth, H = host.clientHeight, k = devicePixelRatio || 1;
  if (!dry) {
    $('wet').replaceChildren(...[0, 1].map(() => document.createElement('canvas')));
    [dry, wet] = [...$('wet').children].map(c => c.getContext('2d', { desynchronized: prefs.fast }));
  }
  if ($('wet').parentNode !== host) host.append($('wet'));
  for (const g of [dry, wet]) if (g.canvas.width !== Math.round(W * k) || g.canvas.height !== Math.round(H * k)) { g.canvas.width = Math.round(W * k); g.canvas.height = Math.round(H * k); }
  mop(dry);
  mop(wet);
  const S = k * (note ? pad.s : scale()), x = note ? 0 : k * (shift() - view.x), y = -S * (note ? pad.top : prefs.top);
  for (const g of [dry, wet]) { g.setTransform(S, 0, 0, S, x, y); g.lineCap = g.lineJoin = 'round'; g.strokeStyle = colour(cur); }
  $('wet').className = cur.t === 'marker' ? 'mark' : '';
}
function mop(g) { g.save(); g.resetTransform(); g.clearRect(0, 0, g.canvas.width, g.canvas.height); g.restore(); }
function stripe(g, p, r, a, b) { // the points a to b of a line, bent the same way as strokePath
  for (let i = a, n = r.length; i <= b; i++) {
    const x = p[2 * i], y = p[2 * i + 1];
    g.lineWidth = 2 * r[i];
    g.beginPath();
    i ? g.moveTo((p[2 * i - 2] + x) / 2, (p[2 * i - 1] + y) / 2) : g.moveTo(x, y);
    i < n - 1 ? g.quadraticCurveTo(x, y, (x + p[2 * i + 2]) / 2, (y + p[2 * i + 3]) / 2) : g.lineTo(x + 0.01, y);
    g.stroke();
  }
}
const clean = s => tidy(s.p, s.f, 4 / s.S, 1.2 / s.S, s.memo); // screen pixels, whatever the size of the text
function drawWet() {
  const { p, f } = clean(cur), w = lineWidth(cur), S = cur.S, n = f.length;
  const r = cur.t === 'fountain' || cur.t === 'brush' ? nibRadii(p, f, w, cur.t === 'brush') : f.map(() => w / 2);
  let k = n - 1;
  for (let far = 0, end = 16 / S + (cur.t === 'brush' ? 2.4 * w : 0); k > 0 && (far < end || k > n - 5); k--) far += Math.hypot(p[2 * k] - p[2 * k - 2], p[2 * k + 1] - p[2 * k - 1]);
  if (k > cur.k) { stripe(dry, p, r, cur.k, k - 1); cur.k = k; }
  mop(wet);
  const [a, z] = [cur.way[0], cur.way.at(-1)], ms = z[2] - a[2]; // the tip runs a little ahead, to where the pen will be when this shows
  if (ms >= 4) {
    const dx = (z[0] - a[0]) / ms * 12, dy = (z[1] - a[1]) / ms * 12, cut = Math.min(1, 14 / S / (Math.hypot(dx, dy) || 1));
    p.push(z[0] + dx * cut, z[1] + dy * cut);
    r.push(r.at(-1));
  }
  stripe(wet, p, r, cur.k, r.length - 1);
}
function dryInk() { clearTimeout(dryTimer); dryTimer = setTimeout(() => { if (!cur && dry) { mop(dry); mop(wet); } }, 50); } // once the path is on the page

const inkEls = new WeakMap(); // stroke -> its path
const addInk = (s, note) => { const e = shape(svg('path'), s); inkEls.set(s, e); $((note ? 'n' : '') + (s.t === 'marker' ? 'gm' : 'gi')).append(e); return e; };
function drawInk() {
  $('gm').replaceChildren();
  $('gi').replaceChildren();
  for (const s of notes.get(inkKey()) || []) addInk(s);
  measureInk();
}
function measureInk() { // small text leaves room beside and below the lines; what is written there must stay in reach at every size
  far = 0;
  high = rowsOf(books[prefs.b - 1].q[prefs.c - 1]) * ROW;
  for (const s of notes.get(inkKey()) || []) for (let i = 0; i < s.p.length; i += 2) { far = Math.max(far, s.p[i]); high = Math.max(high, s.p[i + 1] + 2 * ROW); }
  if (view.w > 1) place();
}

function beside(d) { // the next or previous chapter, null at either end of the Bible
  const b = prefs.b, c = prefs.c + d;
  if (c < 1) return b === 1 ? null : { b: b - 1, c: books[b - 2].q.length };
  return c <= books[b - 1].q.length ? { b, c } : b === 66 ? null : { b: b + 1, c: 1 };
}
function turn(d) {
  const to = beside(d);
  if (!to) return toast(d > 0 ? '마지막 장이에요' : '첫 장이에요');
  Object.assign(prefs, to, { top: 0 });
  stopScroll();
  away = null;
  showBack();
  big = 0;
  left = 0;
  if (!sheet || !view.land) { sheet = null; target = null; }
  drawPage(d);
  layout();
}
function go(b, c, v = 1, show = true) {
  const way = Math.sign(b - prefs.b || c - prefs.c); // 0: the same chapter, so glide there instead of sliding a new sheet in
  Object.assign(prefs, { b, c, top: way ? 0 : prefs.top });
  stopScroll();
  target = show ? { c, v } : null;
  big = 0;
  left = 0;
  drawPage(way);
  layout();
  show ? reveal(c, v) : prefs.top = 0;
  place(!way);
}
// The way back after following a verse from a list.
let away = null;
function leave() { away ||= { b: prefs.b, c: prefs.c, top: prefs.top, label: name(prefs.b, prefs.c) }; showBack(); }
function showBack() { $('back').hidden = !away; if (away) $('back').textContent = `‹ ${away.label}`; if (away) $('back').setAttribute('aria-label', away.label + '으로 돌아가기'); }
$('back').onclick = () => { Object.assign(prefs, { b: away.b, c: away.c, top: away.top }); stopScroll(); away = null; target = sheet && prefs.b === sheet.b ? { c: sheet.c, v: sheet.v } : null; big = 0; left = 0; showBack(); closeOver(); drawPage(); layout(); };

// ---------- the sheet of a sermon ----------
// Always NW units wide and as long as the writing on it, so it looks the same however the tablet is held.
const NW = 640, HEAD = 64; // HEAD: CSS px of the bar above the sheet
let sermon = null, sermons = []; // the one that is open, and all of them
const pad = { s: 1, vh: 1, top: 0, high: 0, end: 0, big: false }; // end: the lowest point of the writing; big: the sheet covers the text too
const toNote = (X, Y) => [X / pad.s, Y / pad.s + pad.top];
function measureNote() {
  let end = 0;
  for (const s of notes.get(noteKey()) || []) for (let i = 1; i < s.p.length; i += 2) end = Math.max(end, s.p[i]);
  pad.end = end;
}
function placeNote() {
  const seen = pad.vh / pad.s;
  pad.high = Math.max(seen, pad.end + seen * 0.8); // there is always room below the last line
  pad.top = clamp(pad.top, 0, pad.high - seen);
  $('npage').style.height = pad.high + 'px';
  $('npage').style.transform = `translateY(${-pad.top * pad.s}px) scale(${pad.s})`;
  $('nbar').hidden = seen >= pad.high;
  Object.assign($('nbar').style, { top: pad.top / pad.high * pad.vh + 'px', height: seen / pad.high * pad.vh + 'px' });
}
function pullNote(dy) { const was = pad.top; pad.top -= dy / pad.s; placeNote(); return pad.top !== was; }
function drawNote() {
  $('ngm').replaceChildren();
  $('ngi').replaceChildren();
  if (!sermon) return;
  for (const s of notes.get(noteKey()) || []) addInk(s, true);
  measureNote();
  placeNote();
}
const verses = r => r.v1 ? `:${r.v1}${r.v2 > r.v1 ? '-' + r.v2 : ''}` : '';
const passage = r => r.v1 ? `${books[r.b - 1].n} ${r.c}${verses(r)}` : name(r.b, r.c);
const today = () => new Date().toLocaleDateString('sv');
const dayKind = r => { const [, m, d] = r.date.split('-').map(Number); return [`${m}/${d}`, r.kind]; };
function drawHead() {
  $('nhome').textContent = passage(sermon);
  $('ntitle').textContent = sermon.title || '제목 없음';
  $('nname').textContent = [dayKind(sermon).filter(Boolean).join(' '), sermon.who].filter(Boolean).join(', ');
}
// The index tabs: the reader's own study and every sermon on this chapter, newest first. The open sermon keeps its tab
// in other chapters too. What does not fit is in the list behind the last tab.
function drawTabs() {
  const here = newest(sermons.filter(r => r.b === prefs.b && r.c === prefs.c)), list = here.slice(0, 4);
  if (sermon && !list.some(r => r.id === sermon.id)) list.splice(3, 1, sermons.find(r => r.id === sermon.id));
  const tab = (at, on, a, b = '', label = '') => `<button class="tab" ${at} aria-pressed="${on}" ${label && `aria-label="${label}"`}><b>${a}</b>${b && `<span>${b}</span>`}</button>`;
  const html = tab('data-own', !sermon, '내 연구') + list.map(r => tab(`data-tab="${r.id}"`, r.id === sermon?.id, ...dayKind(r), `${dateText(r.date)} ${r.kind} 설교 필기`)).join('')
    + (here.some(r => !list.includes(r)) ? '<button class="tab add" data-rest><b>더 보기</b></button>' : '') + '<button class="tab add" data-add><b>+ 설교</b></button>';
  if (html !== drawTabs.now) $('tabs').innerHTML = drawTabs.now = html;
}
$('tabs').onclick = e => {
  const d = e.target.closest('button')?.dataset;
  if (!d) return;
  if ('add' in d) return editSermon();
  if ('rest' in d) { hereOnly = true; return openOver('sermons'); }
  if ('own' in d) return sermon ? void openSermon(null).catch(lost) : closeOver();
  if (d.tab === sermon?.id) return $('nhome').click();
  openSermon(sermons.find(r => r.id === d.tab)).catch(lost);
};
async function openSermon(r, end) { // null goes back to the reader's own study; end: show where the writing stopped
  await load('n/' + (r?.id || '')); // before anything can be written on it
  sermon = r;
  prefs.sermon = r?.id || '';
  undos.length = 0;
  sheet = target = away = null;
  big = 0;
  left = 0;
  showBack();
  stopScroll();
  closeOver();
  Object.assign(pad, { top: end ? 1e9 : 0, end: 0, big: false });
  $('nwide').textContent = '크게';
  if (r) { drawHead(); goHome(); } else { drawPage(); layout(); }
  drawNote();
  if (end) { pad.top = 1e9; placeNote(); }
  drawTools();
}
const goHome = () => go(sermon.b, sermon.c, sermon.v1 || 1, sermon.v1 > 1);
$('nhome').onclick = () => { away = null; showBack(); sheet = null; closeOver(); goHome(); };
$('nedit').onclick = () => editSermon({ ...sermon });
$('nwide').onclick = () => { stopScroll(); pad.big = !pad.big; $('nwide').textContent = pad.big ? '본문 보기' : '크게'; layout(); };
const lost = e => { console.error(e); toast('설교 필기를 열지 못했어요. 앱을 다시 열어 주세요'); };
let slideNote = null; // one finger moving the sheet
function onNote(e) {
  const type = { pointerdown: 'down', pointermove: 'move', pointerup: 'up', pointercancel: 'cancel' }[e.type];
  const o = $('nstage').getBoundingClientRect(), X = e.clientX - o.left, Y = e.clientY - o.top;
  if (type === 'down' && e.pointerType !== 'touch') showBar(''); // a finger puts it away with a tap or by pushing up
  if (type === 'down' && drawerOpen) { dead = e.pointerId; slide(false); }
  if (e.pointerId === dead) { if (type === 'up' || type === 'cancel') dead = null; return; }
  if (e.pointerType !== 'touch') {
    if (e.pointerType === 'pen') { penAt = e.timeStamp; stopScroll(); slideNote = null; }
    if (type === 'down' && !cur) { try { $('nstage').setPointerCapture(e.pointerId); } catch {} startPen(e, X, Y, true); }
    else if (cur?.id === e.pointerId) type === 'move' ? cur.raw || movePen(e, X, Y) : endPen(e, false);
    else if (e.pointerType === 'pen') showQuick();
    return;
  }
  const palm = cur || e.timeStamp - penAt < LIMITS.penGuard || Math.max(e.width, e.height) > filter.opts.maxSize;
  if (type === 'down') { stopScroll(); slideNote = palm || slideNote ? null : { id: e.pointerId, y0: Y, y: Y, on: false, v: 0, t: e.timeStamp }; return; }
  const q = slideNote;
  if (q?.id !== e.pointerId) return;
  if (palm) { slideNote = null; return; }
  if (type !== 'move') {
    slideNote = null;
    if (!q.on && type === 'up') showBar('');
    if (q.on && type === 'up' && e.timeStamp - q.t < 80) fling(q.v, pullNote);
    return;
  }
  if (!q.on && Math.abs(Y - q.y0) <= LIMITS.move) return;
  if (!q.on) hideQuick();
  q.on = true;
  q.v = 0.7 * (Y - q.y) / Math.max(1, e.timeStamp - q.t) + 0.3 * q.v;
  q.t = e.timeStamp;
  tugBar(Y - q.y0);
  pullNote(Y - q.y);
  q.y = Y;
}
for (const t of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) $('nstage').addEventListener(t, onNote);
$('nstage').addEventListener('wheel', e => { if (e.ctrlKey || cur) return; stopScroll(); pullNote(-e.deltaY * (e.deltaMode ? 40 : 1)); }, { passive: true });

// ---------- original words ----------
// a word: [letters, dictionary number, grammar, English meaning in this verse ('' = none), Korean meaning here when the dictionary one is wrong]
const short = (e, q) => q[4] || e[3].split(', ')[0] || q[3] || e[2].split(/[;,(]/)[0].trim() || e[2];
async function openWords(b, c, v, pick) {
  const L = b < 40 ? 'H' : 'G';
  const [w, lex] = await Promise.all([get('w' + b), get('lex' + L)]);
  const words = w[`${c}:${v}`] || [], title = v === 1 && w[`${c}:0`] || [];
  sheet = { b, c, v, L, lex, title, words, at: Math.max(pick ? [...title, ...words].findIndex(q => q[1] === pick) : -1, 0) || title.length, more: 30 };
  target = { c, v };
  $('pan').scrollTop = 0;
  stopScroll();
  drawMarks();
  layout();
  reveal(c, v);
  place(true);
  await drawWords();
}
const NAME_NOTE = '적힌 글자는 하나님의 이름 여호와(야웨)인데, 소리 내어 읽을 때는 아도나이(주)로 읽어요. ';
const say = q => q[1][0] === 'G' || /\p{Script=Greek}/u.test(q[0]) ? greek(q[0]) : hebrew(...q);
async function drawWords() {
  const my = sheet, all = [...my.title, ...my.words], g = my.L === 'G';
  const chip = (q, i) => { const e = my.lex[q[1].slice(1)]; return `<button data-w="${i}" aria-pressed="${i === my.at}"><b lang="${g ? 'grc' : 'he'}">${esc(q[0])}</b><i>${say(q) || '읽기 없음'}</i><span>${esc(e ? short(e, q) : '전치사+대명사')}</span></button>`; };
  let html = `<div class="bar"><span>${esc(name(my.b, my.c, my.v))} 원어</span><button data-x>닫기</button></div>`;
  if (!all.length) html += '<p>이 절은 원어 자료에 없어요. 사본에 따라 없거나 앞뒤 절에 포함된 절이에요.</p>';
  else {
    const n = my.title.length, w = all[my.at], e = my.lex[w[1].slice(1)];
    html += `<div class="cols"><div><div class="heb ${g ? 'gk' : ''}">${n ? `<div class="sub">히브리어 표제</div>${my.title.map(chip).join('')}<div class="sub">본문</div>` : ''}${my.words.map((q, i) => chip(q, i + n)).join('')}</div><p class="aloud"><b>이어서 읽기</b> ${my.words.map(say).filter(Boolean).join(' ')}</p></div><div class="det">
      <div class="big"><b lang="${g ? 'grc' : 'he'}">${esc(e ? e[0] : w[0])}</b><i>${e ? say([e[0], w[1], '']) : say(w)}</i><strong>${esc(w[4] || e?.[3] || '')}</strong></div>
      ${w[3] == null ? '' : w[3] ? `<p class="here"><b>이 절에서</b> ${esc(w[3])}</p>` : '<p class="quiet">이 절에서의 뜻은 자료에 없어요.</p>'}<p>${esc(grammar(w[2]))}</p>`;
    if (e) {
      const list = (await get('occ' + my.L))[w[1].slice(1)];
      if (sheet !== my || all[my.at] !== w) return;
      let i = 0;
      const at = list.map(d => i += d);
      html += `<p class="quiet">${/^H306[89]$/.test(w[1]) ? NAME_NOTE : ''}한국어 뜻은 사전의 기본 뜻이라 절마다 조금씩 달라요. AI가 옮겨서 틀릴 수도 있으니 ‘이 절에서’의 영어 뜻과 견주어 보세요.<br>스트롱 사전(1890년) ${w[1]}, ${esc(e[1])}: ${esc(e[2])}</p>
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
function startPen(e, X, Y, note = false) { // note: on the sheet of the sermon, not on the text
  const side = e.button === 2 || e.button === 5 || e.buttons & 34; // the S Pen's side button erases
  const t = side ? 'rub' : prefs.tool, { c, w, z } = prefs.nibs[t], key = note ? noteKey() : inkKey();
  if (note && t === 'text') return toast('글자 칠은 본문에서만 돼요. 다른 펜을 골라 주세요');
  if (!notes.has(key) || !note && !notes.has(markKey(prefs.c))) return; // still reading what is there
  cur = { id: e.pointerId, note, t, c, w, z, key, p: [], f: [], X, Y, t0: e.timeStamp, moved: false, old: notes.get(key), n: e.target.closest?.('.n') };
  if (t === 'text') cur.from = charAt(...toPage(X, Y), X);
  if (t === 'rub') cur.marks = new Map();
  Object.assign(cur, { S: note ? pad.s : scale(), k: 0, way: [], memo: { d: [0], i: 0, p: [], f: [] }, box: $(note ? 'nstage' : 'stage').getBoundingClientRect() });
  if (t !== 'text') wetInk(note);
  showQuick();
  movePen(e, X, Y);
}
function movePen(e, X, Y) {
  const o = cur.box, S = cur.S, more = e.type !== 'pointerdown' && e.getCoalescedEvents?.() || [];
  if (Math.hypot(X - cur.X, Y - cur.Y) > LIMITS.move) cur.moved = true;
  if (cur.t === 'text') {
    if (!cur.moved) return;
    cur.sel = between(cur.from, charAt(...toPage(X, Y), X), cur.c + 1);
    return drawMarks(cur.sel);
  }
  for (const q of more.length ? more : [e]) {
    const [x, y] = (cur.note ? toNote : toPage)(q.clientX - o.left, q.clientY - o.top);
    if (cur.t === 'rub') rub(x, y, q.clientX - o.left);
    else if (!cur.p.length || Math.hypot(x - cur.p.at(-2), y - cur.p.at(-1)) * S >= 0.4) {
      cur.p.push(x, y);
      cur.f.push(e.pointerType === 'pen' ? q.pressure || cur.f.at(-1) || 0.3 : 0.4);
      cur.way.push([x, y, q.timeStamp]);
      if (cur.way.length > 5) cur.way.shift();
    }
  }
  if (cur.t !== 'rub') return drawWet();
  mop(wet); // the size of the eraser
  wet.lineWidth = 1 / S;
  wet.strokeStyle = '#665850';
  wet.beginPath();
  wet.arc(...cur.at, 9, 0, 7);
  wet.stroke();
}
// Pen positions as they come in, before the browser lines them up with its next frame. Only ink needs that.
if ('onpointerrawupdate' in window) for (const id of ['stage', 'nstage']) $(id).addEventListener('pointerrawupdate', e => {
  if (cur?.id !== e.pointerId || cur.t === 'rub' || cur.t === 'text') return;
  cur.raw = true; // the pointermove that follows brings the same points again
  movePen(e, e.clientX - cur.box.left, e.clientY - cur.box.top);
});
function rub(x, y, X) {
  const [px, py] = cur.at || [x, y], n = Math.ceil(Math.hypot(x - px, y - py) / 8) || 1; // a fast pen skips; rub the whole way
  cur.at = [x, y];
  const now = notes.get(cur.key), left = now.filter(s => { for (let i = 1; i <= n; i++) if (rubs(s.p, px + (x - px) * i / n, py + (y - py) * i / n, 9 + lineWidth(s) / 2)) return false; return true; });
  if (left.length < now.length) { const stay = new Set(left); for (const s of now) if (!stay.has(s)) inkEls.get(s)?.remove(); notes.set(cur.key, left); }
  if (cur.note) return;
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
  const { t, c, w, z, n, old, key, marks, sel, note } = cur, { p, f } = clean(cur);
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
  } else if (!words) { const s = { t, c, w, z, p, f }; addInk(s, note); change(key, [...old, s]); }
  dryInk();
  if (note) { measureNote(); placeNote(); } else measureInk();
  if (words) openWords(prefs.b, +n.dataset.c, +n.dataset.v).catch(failed);
}
// The few tools that change all the time. They come when the pen is near the paper and go when a finger scrolls or the pen
// has been away for eight seconds. A second tap on the pen or the highlighter opens its colours and width.
let quickTimer;
function showQuick() {
  $('quick').hidden = false;
  clearTimeout(quickTimer);
  quickTimer = setTimeout(hideQuick, 8000);
}
function hideQuick() { clearTimeout(quickTimer); $('quick').hidden = true; }
function drawQuick() {
  const t = prefs.tool;
  for (const [k, use, label] of [['pen', prefs.pen, PENS[prefs.pen][0]], ['mark', prefs.mark, PENS[prefs.mark][0]], ['rub', 'rub', '지우개']]) {
    const el = $('quick').querySelector(`[data-q=${k}]`), html = icon(use) + label;
    if (el.now !== html) el.innerHTML = el.now = html;
    el.setAttribute('aria-pressed', t === use);
  }
  $('undo').disabled = !undos.length;
}
function choose(t) {
  prefs.tool = t;
  if (t === 'marker' || t === 'text') prefs.mark = t; else if (t !== 'rub') prefs.pen = t;
}
$('quick').onclick = e => {
  const d = e.target.closest('button');
  if (!d || cur || e.pointerType === 'touch' && e.timeStamp - penAt < 300) return; // not a hand resting there while writing
  showQuick();
  if (d.id === 'undo') return undo();
  const t = { pen: prefs.pen, mark: prefs.mark, rub: 'rub' }[d.dataset.q];
  if (t === prefs.tool && t !== 'rub') return showBar(bar === 'pens' ? '' : 'pens');
  choose(t);
  savePrefs();
  drawTools();
};
function undo() {
  const last = undos.pop();
  if (!last) return;
  const [key, list] = last, [, b, n] = key.split('/');
  put(key, list);
  if (key[0] === 'n') return drawNote(), drawTools();
  if (+b !== prefs.b || +n !== prefs.c) toast('다른 장에 쓴 것을 되돌렸어요');
  drawMarks();
  drawInk();
  drawTools();
}

function icon(k) {
  const nib = prefs.nibs[k], col = k === 'marker' ? PALE[nib.c] : INK[nib.c], p = [], f = [];
  let d = '';
  if (k === 'rub') d = '<path d="M17 19l10-13 12 7-7 10H20z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/>';
  else if (k === 'text') d = `<rect x="8" y="4" width="36" height="21" rx="3" fill="${MARKS[nib.c]}"/><path d="M20 9h12M26 9v12" stroke="#14202b" stroke-width="2.2" fill="none"/>`;
  else {
    for (let i = 0; i <= 20; i++) { p.push(5 + i * 2.1, 14 - 6 * Math.sin(i / 20 * 6.28)); f.push(0.12 + 0.7 * Math.sin(i / 20 * 3.14)); }
    const width = nib.z * PENS[k][1];
    d = k === 'marker' ? `<path d="M8 14h36" stroke="${col}" stroke-width="${Math.min(24, width * 0.55)}"/>`
      : k === 'ball' ? `<path d="${strokePath(p)}" fill="none" stroke="${col}" stroke-width="${width}" stroke-linecap="round"/>` : `<path d="${nibPath(p, nibRadii(p, f, width, k === 'brush'))}" fill="${col}"/>`;
  }
  return `<svg width="52" height="28" viewBox="0 0 52 28" aria-hidden="true">${d}</svg>`;
}
let bar = ''; // '' while the row at the top is out of sight, 'main' or 'pens'
function drawTools() {
  const t = prefs.tool, cs = t === 'marker' ? PALE : t === 'text' ? MARKS : t === 'rub' ? [] : INK;
  $('tools').innerHTML = Object.keys(PENS).map(k => `<button class="tool" data-t="${k}" aria-pressed="${t === k}">${icon(k)}${PENS[k][0]}</button>`).join('')
    + `<div id="inks">${cs.map((c, i) => `<button data-c="${i}" aria-label="색 ${i + 1}" aria-pressed="${prefs.nibs[t].c === i}" style="--c:${c}"><i></i></button>`).join('')}</div>`
    + (PENS[t][1] ? `<label id="thick">굵기<input id="nib" type="range" min="0" max="100" step="1" value="${toSlide(prefs.nibs[t].z)}"><span id="sample"></span></label>` : '') + '<button class="key" data-shut>닫기</button>';
  drawSample();
  $('pen').innerHTML = icon(t) + '펜';
  $('pen').setAttribute('aria-label', `필기 도구 열기, 지금 ${PENS[t][0]}`);
  $('undoKey').disabled = !undos.length;
  drawQuick();
}
// The slider is finer at the thin end, where a small change shows more.
const toSlide = z => Math.round(100 * Math.log(z / THIN) / Math.log(THICK / THIN)), toWidth = v => +(THIN * (THICK / THIN) ** (v / 100)).toFixed(2);
function drawSample() { // a stroke as thick as it will be on the paper
  const t = prefs.tool, n = prefs.nibs[t], S = sermon ? pad.s : scale();
  if ($('sample')) $('sample').innerHTML = `<svg viewBox="0 0 72 48" aria-hidden="true"><path d="M10 24h52" fill="none" stroke="${(t === 'marker' ? PALE : INK)[n.c]}" stroke-width="${Math.min(46, n.z * PENS[t][1] * S).toFixed(1)}" stroke-linecap="${t === 'marker' ? 'butt' : 'round'}"/></svg>`;
}
$('tools').oninput = e => {
  const n = prefs.nibs[prefs.tool];
  n.z = toWidth(+e.target.value);
  n.w = WIDTHS.reduce((p, q, i) => Math.abs(q - n.z) < Math.abs(WIDTHS[p] - n.z) ? i : p, 0); // the nearest step, for backups opened by an older version
  drawSample();
  $('tools').querySelector('[aria-pressed=true] svg').outerHTML = icon(prefs.tool);
  $('pen').innerHTML = icon(prefs.tool) + '펜';
  drawQuick();
  savePrefs();
};
// The row at the top stays out of sight. Pulling the page down anywhere brings it out, pushing it up puts it away, and it leaves as soon as the page is touched.
function showBar(what) {
  bar = what;
  $('top').classList.toggle('open', !!what);
  $('top').inert = !what;
  if (what) for (const [id, is] of [['main', 'main'], ['tools', 'pens']]) { $(id).classList.toggle('off', what !== is); $(id).inert = what !== is; }
  $('top').classList.toggle('pens', what === 'pens');
  if (what === 'pens') drawSample();
}
$('grip').onclick = () => showBar('main');
$('pen').onclick = () => showBar('pens');
$('undoKey').onclick = undo;
$('place').onclick = () => slide(!drawerOpen);
$('find').onclick = () => { openOver('find'); $('word').focus(); };
$('menu').onclick = () => openOver('menu');
$('tools').onclick = e => {
  const d = e.target.closest('button')?.dataset;
  if (!d) return;
  if ('shut' in d) return showBar('');
  if (d.t) choose(d.t);
  else if (d.c) prefs.nibs[prefs.tool].c = +d.c;
  savePrefs();
  drawTools();
};

// ---------- touch ----------
const filter = createTouchFilter();
filter.opts.maxSize = FINGER_SIZE.normal;
const tips = new Map();
let pinch = null, pinched = false, penAt = -Infinity;
// One fingertip scrolls, two zoom and drag. The page is moved here and not by the browser, so that a palm or the pen
// never moves it: nothing scrolls while the pen is near.
let drag = null, glide = 0, pulling = null; // pulling: where the finger was when the drawer started to come out
const stopScroll = () => { cancelAnimationFrame(glide); drag = null; };
function fling(v, move) { // v: px per ms; goes on until it is slow or move() reports the end of the sheet
  let t = performance.now();
  const step = now => { const d = Math.min(40, now - t); t = now; v *= Math.exp(-d / 325); if (Math.abs(v) > 0.03 && move(v * d)) glide = requestAnimationFrame(step); };
  glide = requestAnimationFrame(step);
}
const PULL = 56; // CSS px a finger has to go down before the menu comes out
function tugBar(dy) { if (dy > PULL && !bar) showBar('main'); else if (dy < -24 && bar) showBar(''); }
function pull(dx, dy) { // moves the page by screen pixels
  if (!big) left -= dx / view.s;
  const was = prefs.top;
  prefs.top -= dy / scale();
  place();
  return prefs.top !== was;
}
// Sideways strokes: from the left edge they pull out the drawer, over the text (and a little around it) they change the
// chapter. The strip between the two does nothing, so that one is never taken for the other.
const EDGE = 64, GAP = 24, FAR = 60; // CSS px; FAR: how far a stroke has to go to change the chapter
const atEdge = X => X < EDGE, onText = X => X > EDGE + GAP && X < view.x + (660 - left) * view.s;
let leaf = null; // where the finger was when it began to leaf through the chapters
function showLeaf(dx) { // names the chapter that letting go would open
  const to = dx && beside(dx < 0 ? 1 : -1);
  $('leaf').hidden = !to;
  if (!to) return;
  $('leaf').textContent = dx < 0 ? `${name(to.b, to.c)} ›` : `‹ ${name(to.b, to.c)}`;
  $('leaf').className = Math.abs(dx) >= FAR ? 'on' : '';
}
function onFingers(e, type, X, Y) {
  const palm = e.timeStamp - penAt < LIMITS.penGuard || Math.max(e.width, e.height) > filter.opts.maxSize;
  if (type === 'down') {
    if (!tips.size) pinched = false;
    tips.set(e.pointerId, { x: X, y: Y, x0: X, y0: Y, palm });
    stopScroll();
    pinch = tips.size === 2 && !cur ? { on: false } : null;
    if (tips.size === 1 && !cur) drag = { on: false, v: 0, t: e.timeStamp };
  }
  const tip = tips.get(e.pointerId);
  if (!tip) return;
  tip.palm ||= palm;
  if (tip.palm || cur) drag = null;
  if (leaf !== null) {
    const dx = X - leaf;
    if (type === 'move' && !tip.palm) return showLeaf(dx);
    tips.delete(e.pointerId);
    leaf = null;
    showLeaf(0);
    if (type === 'up' && !tip.palm && Math.abs(dx) >= FAR) turn(dx < 0 ? 1 : -1);
    return;
  }
  if (pulling !== null) {
    const out = clamp(e.clientX - pulling, 0, $('drawer').offsetWidth);
    if (type === 'move' && !tip.palm) push(out, true);
    else { tips.delete(e.pointerId); pulling = null; drawerOpen = out > 70 && type === 'up'; slide(drawerOpen); }
    return;
  }
  if (type === 'up' || type === 'cancel') {
    tips.delete(e.pointerId);
    pinch = null;
    if (drag?.on && drag.way !== 'x' && type === 'up' && e.timeStamp - drag.t < 80) {
      fling(drag.v, d => pull(0, d));
    }
    drag = null;
    return;
  }
  const dx = X - tip.x, dy = Y - tip.y;
  tip.x = X;
  tip.y = Y;
  if (type !== 'move') return;
  if (drag) {
    const ax = Math.abs(X - tip.x0), ay = Math.abs(Y - tip.y0);
    if (!drag.on) {
      if (Math.max(ax, ay) <= LIMITS.move) return;
      drag.way = tight() ? '' : ax > ay ? 'x' : 'y'; // the text only slides sideways when it does not fit
      if (ax > ay && !big && !(tight() && (left || !atEdge(tip.x0)))) {
        if (!(X > tip.x0 && atEdge(tip.x0)) && !onText(tip.x0)) { drag.on = true; return; } // the notes margin: on to ink further right
        drag = null;
        if (X > tip.x0 && atEdge(tip.x0)) { pinched = true; pulling = e.clientX; readyDrawer(); }
        else if (onText(tip.x0) && tips.size === 1) { pinched = true; leaf = tip.x0; showLeaf(X - leaf); }
        return;
      }
      drag.on = true;
      hideQuick();
    }
    const ms = Math.max(1, e.timeStamp - drag.t);
    drag.v = 0.7 * dy / ms + 0.3 * drag.v;
    drag.t = e.timeStamp;
    if (drag.way !== 'x') tugBar(Y - tip.y0);
    pull(drag.way === 'y' ? 0 : dx, drag.way === 'x' ? 0 : dy);
    return;
  }
  if (!pinch) return;
  const [a, b] = [...tips.values()], mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, d = Math.hypot(a.x - b.x, a.y - b.y), d0 = Math.hypot(a.x0 - b.x0, a.y0 - b.y0);
  if (!pinch.on) {
    if (a.palm || b.palm || cur || big || d0 < 60) { pinch = null; return; }
    if (![a, b].some(q => Math.hypot(q.x - q.x0, q.y - q.y0) > 2 * LIMITS.move)) return;
    const [px, py] = toPage((a.x0 + b.x0) / 2, (a.y0 + b.y0) / 2);
    pinch = { on: true, d: d0, s: view.s, px, py };
    pinched = true;
  }
  resize(clamp(pinch.s * d / pinch.d, SMALL, LARGE));
  left = pinch.px - (mx - view.x) / view.s;
  if (pinch.px < TEXT || !tight()) left = Math.min(left, Math.max(0, TEXT - view.w / view.s)); // while the text fits, all of it stays in view
  prefs.top = pinch.py - my / view.s;
  place();
}
let dead = null;
function onPointer(e) {
  if (e.target.closest?.('button:not(.n)')) return;
  const type = { pointerdown: 'down', pointermove: 'move', pointerup: 'up', pointercancel: 'cancel' }[e.type];
  const o = $('stage').getBoundingClientRect(), X = e.clientX - o.left, Y = e.clientY - o.top, pen = e.pointerType !== 'touch';
  if (type === 'down' && e.pointerType !== 'touch') showBar(''); // a finger puts it away with a tap or by pushing up
  if (type === 'down' && drawerOpen) { dead = e.pointerId; slide(false); }
  if (e.pointerId === dead) { if (type === 'up' || type === 'cancel') dead = null; return; } // the touch that closed the drawer does nothing else
  if (e.pointerType === 'pen') { penAt = e.timeStamp; stopScroll(); }
  const r = filter.handle({ type, id: e.pointerId, kind: e.pointerType, x: X, y: Y, size: Math.max(e.width, e.height), t: e.timeStamp });
  if (pen) {
    if (type === 'down' && !cur) { try { $('stage').setPointerCapture(e.pointerId); } catch {} startPen(e, X, Y); }
    else if (cur?.id === e.pointerId) type === 'move' ? cur.raw || movePen(e, X, Y) : endPen(e, r?.tap);
    else if (e.pointerType === 'pen') showQuick(); // hovering
    return;
  }
  onFingers(e, type, X, Y);
  if (!r?.tap || pinched) return;
  if (bar) return showBar('');
  const n = document.elementsFromPoint(e.clientX, e.clientY).find(q => q.classList.contains('n'));
  if (n) openWords(prefs.b, +n.dataset.c, +n.dataset.v).catch(failed);
}
for (const t of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) $('stage').addEventListener(t, onPointer);
// The leather, the tabs and the bar of a sermon pull the row down too, and the row itself is pushed back up. There it
// follows the finger. The page and the sheet scroll at the same time, see tugBar.
let tug = null;
function onTug(e) {
  if (e.pointerType !== 'touch') return;
  const y = e.clientY - $('app').getBoundingClientRect().top, high = $('top').offsetHeight;
  if (e.type === 'pointerdown') {
    const palm = cur || e.timeStamp - penAt < LIMITS.penGuard || Math.max(e.width, e.height) > filter.opts.maxSize;
    tug = !tug && !palm && !tips.size && !drawerOpen && !e.target.closest('input') && (bar ? y < high : !e.target.closest('#paper,#nstage,#pan,#over,#overbar')) ? { id: e.pointerId, x: e.clientX, y, on: false } : null;
    return;
  }
  if (tug?.id !== e.pointerId) return;
  const dy = y - tug.y, was = bar;
  if (e.type === 'pointermove') {
    if (!tug.on) {
      if (Math.hypot(e.clientX - tug.x, dy) < 9) return;
      if (Math.abs(dy) < Math.abs(e.clientX - tug.x) || (was ? dy > 0 : dy < 0)) { tug = null; return; }
      tug.on = true;
      tips.delete(e.pointerId);
      drag = pinch = null;
      filter.handle({ type: 'cancel', id: e.pointerId, kind: 'touch', x: 0, y: 0, size: 0, t: e.timeStamp });
      if (!was) for (const id of ['main', 'tools']) $(id).classList.toggle('off', id === 'tools');
    }
    e.stopPropagation();
    $('top').style.cssText = `transition:none;transform:translateY(${clamp((was ? 0 : -high) + dy, -high, 0)}px)`;
    return;
  }
  const on = tug.on;
  tug = null;
  if (!on) return;
  e.stopPropagation();
  $('top').style.cssText = '';
  if (e.type === 'pointerup' && Math.abs(dy) > 20) showBar(was ? '' : 'main');
}
for (const t of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) $('app').addEventListener(t, onTug, true);
let rolled = 0, rollAt = 0;
$('stage').addEventListener('wheel', e => {
  if (e.ctrlKey || cur) return;
  stopScroll();
  const k = e.deltaMode ? 40 : 1;
  if (!big && !tight() && Math.abs(e.deltaX) > 2 * Math.abs(e.deltaY)) {
    const fresh = e.timeStamp - rollAt > 250; // a touchpad keeps sending events after the fingers lift: one stroke, one step
    rollAt = e.timeStamp;
    if (fresh) rolled = 0;
    if (rolled === null || Math.abs(rolled += e.deltaX * k) < 30) return;
    const X = e.clientX - $('stage').getBoundingClientRect().left, d = Math.sign(rolled);
    rolled = null;
    if (drawerOpen || d < 0 && atEdge(X)) slide(d < 0); else if (onText(X)) turn(d);
    return;
  }
  pull(-e.deltaX * k, -e.deltaY * k);
}, { passive: true });
$('lines').onclick = e => { const n = e.target.closest('.n'); if (n && !e.detail) openWords(prefs.b, +n.dataset.c, +n.dataset.v).catch(failed); }; // keyboard only; touch and pen come through onPointer
$('app').addEventListener('contextmenu', e => { if (!e.target.matches?.('input')) e.preventDefault(); });
addEventListener('keydown', e => {
  if (e.key === 'Escape') bar ? showBar('') : drawerOpen ? slide(false) : over ? closeOver() : sheet && closeWords();
  if (e.target.matches?.('input, select')) return;
  if (over || drawerOpen) return;
  if (e.key === 'ArrowRight') turn(1);
  if (e.key === 'ArrowLeft') turn(-1);
  const by = { ArrowDown: 100, ArrowUp: -100, PageDown: view.vh * 0.9, PageUp: -view.vh * 0.9, Home: -1e6, End: 1e6 }[e.key];
  if (by) { stopScroll(); pull(0, -by); place(true); }
  if (e.key === 'z' && (e.ctrlKey || e.metaKey)) undo();
});

// ---------- choosing, searching, backup ----------
let over = '', genre = '', query = '', found = [], shown = 50, flat;
function openOver(what) { slide(false); over = what; showBar(''); $('overbar').hidden = $('over').hidden = false; $('overname').textContent = { find: '찾기', menu: '메뉴', psalms: '시편 분류', text: '본문 불러오기', sermons: '설교', sermon: form?.fresh ? '새 설교' : '설교 정보' }[what]; $('over').dataset.is = what; $('over').scrollTop = 0; drawOver(); layout(true); }
function closeOver() { if (!over) return; over = ''; $('overbar').hidden = $('over').hidden = true; document.activeElement?.blur(); layout(true); }
$('shut').onclick = closeOver;
const notedChapters = b => new Set(shownNotes().map(k => k.split('/')).filter(k => +k[1] === b).map(k => +k[2]));
function drawOver() {
  const box = $('over');
  if (over === 'psalms') {
    const dots = notedChapters(19), cell = n => `<button data-c="${n}" class="${prefs.b === 19 && n === prefs.c ? 'now' : ''} ${dots.has(n) ? 'dot' : ''} ${genreOf[n] === genre ? 'hit' : ''}" style="--g:${GENRES[genreOf[n]][0]}" aria-label="${n}편 ${genreOf[n]}">${n}</button>`;
    box.innerHTML = `<div class="fil">${Object.keys(GENRES).map(g => `<button data-g="${g}" style="--g:${GENRES[g][0]}" aria-pressed="${g === genre}">${g} ${genreOf.filter(q => q === g).length}</button>`).join('')}</div>`
      + BOOKS.map(([a, z], i) => `<h3>제${i + 1}권 (${a}~${z}편)</h3><div class="gr ${genre ? 'dim' : ''}">${Array.from({ length: z - a + 1 }, (_, k) => cell(a + k)).join('')}</div>`).join('')
      + `<p class="quiet">분류는 AI 초안이에요. 학자마다 다르게 나누는 시편이 있어요.${dots.size ? ' 점은 필기나 색칠이 있는 곳이에요.' : ''}</p>`;
  } else if (over === 'find') {
    if (!$('word')) {
      box.innerHTML = '<input id="word" type="search" enterkeyhint="search" autocomplete="off" aria-label="찾을 말" placeholder="낱말이나 구절, 원어 뜻 (예: 기도, 요 3:16)"><div id="found"></div>';
      $('word').value = query;
      let wait;
      $('word').oninput = () => { clearTimeout(wait); wait = setTimeout(() => { query = $('word').value; shown = 50; search(); }, 200); };
      $('word').onkeydown = e => { if (e.key === 'Enter') { query = $('word').value; search(); e.target.blur(); } };
    }
    search();
  } else if (over === 'menu') {
    const n = noted.size + sermons.length, last = prefs.backup ? new Date(prefs.backup).toLocaleDateString('ko-KR') : '없음';
    box.innerHTML = `<div class="menu"><div class="row"><button data-list>설교 모두 보기</button><button data-psalms>시편 분류</button></div><h3>본문</h3><p>지금 본문: ${books === own ? OWN + ' (내 파일)' : '개역한글'}. ${own ? '필기는 본문마다 따로 저장돼요.' : `가지고 있는 ${OWN} 파일(txt, csv)을 불러오면 기본 본문으로 써요. 파일은 이 탭에만 저장되고 인터넷에 올라가지 않아요.`}</p>
      <div class="row">${own ? `<button data-swap>${books === own ? '개역한글로' : OWN + '으로'} 보기</button>` : ''}<button data-text>${own ? '다른 파일 불러오기' : OWN + ' 파일 불러오기'}</button></div>
      <h3>백업</h3><p>필기와 색칠은 이 탭에만 저장돼요. 앱이나 Chrome 데이터를 지우면 함께 사라지니 가끔 파일로 남겨 주세요.</p>
      <div class="row"><button data-save ${n ? '' : 'disabled'}>백업 파일 만들기</button><button data-load>백업 가져오기</button></div><p class="quiet">마지막 백업: ${last}. 가져오기는 지금 필기에 더하기만 하고 지우지 않아요.${own ? ` 백업 파일에는 ${OWN} 본문도 들어 있으니 다른 사람에게 보내지 마세요.` : ''}</p>
      <h3>펜</h3><p>펜 선이 깜박이거나 쓰는 동안 안 보이면 빠른 펜을 꺼 주세요.</p><div class="row"><button data-fast>빠른 펜 ${prefs.fast ? '끄기' : '켜기'}</button></div>
      <h3>쓰는 법</h3><p>종이를 아래로 밀거나 위에 있는 짧은 선을 누르면 책 고르기, 찾기, 펜, 메뉴가 나와요. 위로 밀거나 쓰기 시작하면 다시 들어가요. 펜을 종이에 가까이 대면 왼쪽 아래에 펜, 형광펜, 지우개, 되돌리기가 나와요. 지금 쓰는 펜을 한 번 더 누르면 색과 굵기를 고를 수 있어요. S펜 옆 버튼을 누른 채 문지르면 지우개가 돼요.</p><p>손가락으로 위아래로 밀면 스크롤, 본문 위에서 옆으로 밀면 앞뒤 장으로 가요. 갈 장의 이름이 진해졌을 때 떼면 넘어가고, 되돌아오면 취소돼요. 왼쪽 끝에서 오른쪽으로 밀면 책, 장, 절을 골라요. 두 손가락으로 벌리면 글자가 커지고, 모으면 작아지면서 필기 여백이 넓어져요. 절 번호를 누르면 원어가 열려요.</p><p>종이 옆의 <b>색인 탭</b>으로 내 연구와 설교 필기를 오가요. 같은 본문이라도 설교마다 새 종이에 따로 저장돼요.</p>
      <h3>자료</h3><p class="quiet">본문: 성경전서 개역한글판 (대한성서공회, 1961). 시편 표제는 한글 본문에 들어 있지 않아 원어 칸에서만 보여요.<br>
      히브리어: Westminster Leningrad Codex, 문법 표시는 Open Scriptures Hebrew Bible (CC BY 4.0).<br>헬라어: Robinson-Pierpont 비잔틴 본문 (2018). 개역한글이 따른 본문과 다른 곳이 있어요.<br>
      사전: Strong's Dictionaries, Open Scriptures (CC BY-SA). <br>‘이 절에서’의 영어 뜻: <a href="https://www.stepbible.org" target="_blank" rel="noopener">STEPBible.org</a>, Tyndale House Cambridge (CC BY 4.0). 이 앱의 단어에 맞추고 기호를 정리했어요.<br>한국어 뜻은 AI가 그 영어 뜻과 사전을 옮긴 것이라 틀릴 수 있어요. 한글 발음은 규칙으로 만든 신학교식 읽기예요(히브리어는 ב를 늘 ㅂ으로, 헬라어는 에라스무스식). 실제 발음과 조금 다르고, 드물게 틀릴 수 있어요. 같은 조건(CC BY-SA)으로 나눠요.<br>절 맞춤: Copenhagen Alliance (CC BY-SA 4.0). 모음: crizin/bible-db.<br>글꼴: IBM Plex Sans KR, Noto Serif (SIL OFL 1.1).</p></div>`;
  } else if (over === 'sermons') {
    box.innerHTML = `<div class="menu"><div class="row"><button data-new>새 설교</button><button data-here aria-pressed="${hereOnly}">${name(prefs.b, prefs.c)}만 보기</button></div>
      <input id="sfind" class="field" type="search" autocomplete="off" aria-label="설교 찾기" placeholder="제목, 설교자, 본문, 날짜로 찾기"><div id="slist"></div></div>`;
    $('sfind').oninput = listSermons;
    listSermons();
  } else if (over === 'sermon') {
    const f = form, who = [...new Set(newest(sermons).map(r => r.who).filter(Boolean))].slice(0, 6);
    box.innerHTML = `<div class="menu form"><label>날짜<input id="fdate" class="field" type="date" value="${f.date}"></label><div id="fpass" class="row"></div><div id="fsame"></div><div id="fkinds" class="row"></div>
      <label>제목 (나중에 적어도 돼요)<input id="ftitle" class="field" maxlength="200" autocomplete="off" value="${esc(f.title)}"></label>
      <label>설교자<input id="fwho" class="field" maxlength="200" autocomplete="off" value="${esc(f.who)}"></label>
      ${who.length ? `<div class="row">${who.map(w => `<button class="chip" data-who="${esc(w)}">${esc(w)}</button>`).join('')}</div>` : ''}
      <div class="row main"><button data-begin>${f.fresh ? '필기 시작' : '저장'}</button>${f.fresh ? '' : '<button data-drop>이 설교 지우기</button>'}</div></div>`;
    $('fdate').onchange = () => { if (!$('fdate').value) return; f.date = $('fdate').value; if (f.auto) f.kind = kindFor(f.date); fillForm(); };
    $('ftitle').oninput = () => { f.title = $('ftitle').value; };
    $('fwho').oninput = () => { f.who = $('fwho').value; };
    fillForm();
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

// ---------- the list of sermons ----------
let form = null, hereOnly = false; // form: the sermon being described; fresh: not saved yet, auto: the kind follows the date
const sermonItem = r => `<button class="item" data-open="${r.id}"><b>${dateText(r.date)} ${r.kind} · ${passage(r)}</b>${esc([r.title || '제목 없음', r.who].filter(Boolean).join(' · '))}</button>`;
function listSermons() {
  const q = $('sfind').value.replace(/\s/g, ''), list = newest(sermons).filter(r => (!hereOnly || r.b === prefs.b && r.c === prefs.c)
    && [r.date, dateText(r.date), passage(r), books[r.b - 1].s + r.c + verses(r), r.title, r.who, r.kind].some(t => t.replace(/\s/g, '').includes(q)));
  $('slist').innerHTML = list.map(sermonItem).join('') || `<p class="quiet">${sermons.length ? '맞는 설교가 없어요.' : '아직 설교 필기가 없어요. 같은 본문이라도 설교마다 새 종이에 따로 저장돼요.'}</p>`;
}
function editSermon(r) {
  form = r || { id: newId(), date: today(), b: prefs.b, c: prefs.c, v1: 0, v2: 0, title: '', who: '', kind: kindFor(today()), fresh: true, auto: true };
  openOver('sermon');
}
function fillForm() {
  const f = form, count = books[f.b - 1].ch[f.c - 1].length, some = (n, on, u) => Array.from({ length: n }, (_, i) => `<option value="${i + 1}" ${i + 1 === on ? 'selected' : ''}>${i + 1}${u}</option>`).join('');
  const box = (id, label, html) => `<select id="${id}" class="field" aria-label="${label}">${html}</select>`;
  $('fpass').innerHTML = box('fb', '책', books.map((k, i) => `<option value="${i + 1}" ${i + 1 === f.b ? 'selected' : ''}>${k.n}</option>`).join('')) + box('fc', '장', some(books[f.b - 1].ch.length, f.c, unit(f.b)))
    + box('fv1', '시작 절', `<option value="0">전체</option>` + some(count, f.v1, '절부터')) + (f.v1 ? box('fv2', '끝 절', some(count, f.v2, '절까지')) : '');
  for (const [id, set] of [['fb', n => ({ b: n, c: 1, v1: 0, v2: 0 })], ['fc', n => ({ c: n, v1: 0, v2: 0 })], ['fv1', n => ({ v1: n, v2: n && Math.max(n, f.v2 || count) })], ['fv2', n => ({ v2: n, v1: Math.min(f.v1, n) })]])
    if ($(id)) $(id).onchange = e => { Object.assign(f, set(+e.target.value)); fillForm(); $(id)?.focus(); };
  const same = newest(sermons).filter(r => r.id !== f.id && sameText(r, f));
  $('fsame').innerHTML = same.length ? `<h3>이 본문으로 들은 설교 ${same.length}번</h3>${same.slice(0, 5).map(sermonItem).join('')}${f.fresh ? '<p class="quiet">누르면 예전 필기가 열려요. 필기 시작을 누르면 새 종이에 따로 써요.</p>' : ''}` : '';
  $('fkinds').innerHTML = KINDS.map(k => `<button class="chip" data-kind="${k}" aria-pressed="${k === f.kind}">${k}</button>`).join('');
}
async function keepSermon() {
  const { fresh, auto, ...r } = form;
  Object.assign(r, { title: r.title.trim(), who: r.who.trim() });
  await db('readwrite', s => s.put(r, r.id), 'sermons');
  sermons = [...sermons.filter(q => q.id !== r.id), r];
  if (fresh) return openSermon(r);
  sermon = r;
  drawHead();
  drawTabs();
  closeOver();
}
async function dropSermon(r) {
  if (!confirm(`${dateText(r.date)} ${passage(r)} 설교와 그 필기를 모두 지울까요? 되돌릴 수 없어요.`)) return;
  await flush();
  const tx = (await dbReady).transaction(['sermons', 'notes'], 'readwrite'), gone = [...noted].filter(k => k.endsWith('/' + r.id));
  tx.objectStore('sermons').delete(r.id);
  for (const k of gone) tx.objectStore('notes').delete(k);
  await new Promise((ok, no) => { tx.oncomplete = ok; tx.onerror = tx.onabort = () => no(tx.error); });
  for (const k of gone) { notes.delete(k); noted.delete(k); }
  sermons = sermons.filter(q => q.id !== r.id);
  await openSermon(null);
  toast('설교 필기를 지웠어요');
}

// ---------- the user's own text ----------
let pending = null;
function useText(mine) {
  prefs.own = !!(mine && own);
  books = prefs.own ? own : krv;
  flat = null;
  undos.length = 0;
  sheet = away = null;
  showBack();
  drawTools();
  go(prefs.b, prefs.c, 1, false);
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
const named = list => list.map((k, b) => ({ n: krv[b].n, s: krv[b].s, ch: k.ch, p: k.p, q: sheets(k.p) }));
// Handwriting by page, from the first version or an old backup, becomes handwriting by chapter.
const upgrade = (key, list) => { const [kind, b, p] = key.split('/'), k = (kind === 'i2' ? own : krv)[b - 1]; return Object.entries(regrid(list, k.p[p], k.q)).map(([c, l]) => [`${kind.replace('i', 's')}/${b}/${c}`, l]); };
// ---------- the drawer: book, chapter, verse ----------
// It comes out from the left and pushes the page aside. --push is how far it is out, in pixels.
const GROUPS = [[1, '율법서'], [6, '역사서'], [18, '시가서'], [23, '대선지서'], [28, '소선지서'], [40, '복음서'], [44, '역사서'], [45, '바울서신'], [58, '공동서신'], [66, '예언서']]; // first book of each
let drawerOpen = false, pick = { b: 1, c: 1 }, initials = '';
const KEYS = [...'ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊㅋㅌㅍㅎ'], LEADS = [...'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'];
const leads = w => [...w].map(ch => LEADS[Math.floor((ch.charCodeAt(0) - 0xac00) / 588)]).join('');
const push = (px, still) => { $('app').classList.toggle('still', !!still); $('app').style.setProperty('--push', px + 'px'); };
function readyDrawer() {
  pick = { b: prefs.b, c: prefs.c };
  initials = '';
  drawDrawer(true);
}
function slide(open) {
  if (open && !drawerOpen) { closeOver(); showBar(''); stopScroll(); readyDrawer(); }
  drawerOpen = open;
  $('drawer').inert = !open;
  push(open ? $('drawer').offsetWidth : 0);
}
function drawDrawer(jump) {
  const has = new Set(shownNotes().map(k => +k.split('/')[1])), dots = notedChapters(pick.b), u = unit(pick.b);
  const list = books.map((k, i) => [k, i + 1]).filter(([k]) => leads(k.n).startsWith(initials) || leads(k.s).startsWith(initials));
  const row = ([k, b], i) => {
    const group = b => GROUPS.findLast(g => g[0] <= b), was = i && list[i - 1][1], nt = b > 39;
    return (!was || nt !== was > 39 ? `<h3 class="${nt ? 'nt' : ''}">${nt ? '신약' : '구약'}</h3>` : '') + (!was || group(b) !== group(was) ? `<h4 class="${nt ? 'nt' : ''}">${group(b)[1]}</h4>` : '')
      + `<button data-b="${b}" aria-pressed="${b === pick.b}" class="${nt ? 'nt' : ''} ${has.has(b) ? 'dot' : ''}"><small>${k.s}</small>${k.n}</button>`;
  };
  const column = (id, html, moved) => { const y = $(id).scrollTop; $(id).innerHTML = html; $(id).scrollTop = moved ? 0 : y; if (jump || moved) $(id).querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'center' }); };
  const numbers = (n, key, on, u, dot) => Array.from({ length: n }, (_, i) => `<button data-${key}="${i + 1}" aria-pressed="${i + 1 === on}" class="${dot?.has(i + 1) ? 'dot' : ''}">${i + 1}<small>${u}</small></button>`).join('');
  $('picked').textContent = initials || name(pick.b, pick.c || 1).replace(pick.c ? '' : / \S+$/, '');
  $('genres').hidden = pick.b !== 19;
  column('dbooks', list.map(row).join('') || '<p class="quiet">맞는 책이 없어요</p>', initials);
  column('dchaps', numbers(books[pick.b - 1].ch.length, 'c', pick.c, u, dots), !pick.c);
  column('dverses', pick.c ? numbers(books[pick.b - 1].ch[pick.c - 1].length, 'v', 0, '절') : '', true);
  $('dkeys').innerHTML = KEYS.map(k => `<button data-k="${k}">${k}</button>`).join('') + `<button data-k="" aria-label="지우기" ${initials ? '' : 'disabled'}>⌫</button>`;
}
$('drawer').onclick = e => {
  const t = e.target.closest('button'), d = t?.dataset;
  if (!d) return;
  if (t.id === 'genres') { genre = ''; return openOver('psalms'); }
  const visit = (v, show) => { sheet = away = null; showBack(); go(pick.b, pick.c, v, show); };
  if ('k' in d) {
    initials = d.k ? initials + d.k : initials.slice(0, -1);
    return drawDrawer();
  }
  if (d.b) {
    pick = { b: +d.b, c: books[d.b - 1].ch.length === 1 ? 1 : 0 };
    initials = '';
    if (pick.c) visit(1, false);
    drawDrawer();
    $('dbooks').querySelector('[aria-pressed=true]').scrollIntoView({ block: 'nearest' });
  } else if (d.c) { pick.c = +d.c; visit(1, false); drawDrawer(); }
  else if (d.v) { visit(+d.v, true); slide(false); }
};
// It slides out from the left, so a stroke to the left puts it back.
let wipe = null;
$('drawer').addEventListener('pointerdown', e => { wipe = e.pointerType === 'touch' ? [e.clientX, e.clientY] : null; });
$('drawer').addEventListener('pointermove', e => { if (wipe && e.clientX - wipe[0] < -50 && Math.abs(e.clientY - wipe[1]) < 40) { wipe = null; slide(false); } });
// In the installed app a swipe from the very edge is Android's "back". It closes what is open, or brings out the drawer.
if (matchMedia('(display-mode: standalone)').matches) {
  addEventListener('click', () => { if (history.state !== 'in') history.pushState('in', ''); }, true);
  addEventListener('pointerup', () => { if (history.state !== 'in') history.pushState('in', ''); }, true);
  addEventListener('popstate', () => { if (bar) showBar(''); else if (drawerOpen) slide(false); else if (over) closeOver(); else if (sheet) closeWords(); else slide(true); });
}

function search() {
  const box = $('found'), q = query.replace(/\s+/g, ' ').trim(), solid = q.replace(/ /g, '');
  const ref = q.replace(/요한\s*([123])서/, (_, n) => `요한${'일이삼'[n - 1]}서`).match(/^(\S*?[^\d\s])\s*(\d+)(?:\s*[:장편]\s*(\d+)?\s*절?)?$/);
  let html = '';
  if (ref) {
    const b = books.findIndex(k => k.s === ref[1] || k.n === ref[1]) + 1, c = +ref[2], v = +(ref[3] || 0);
    if (b && books[b - 1].ch[c - 1] && (!v || books[b - 1].ch[c - 1][v - 1])) html += `<button class="item" data-ref="${b},${c},${v}"><b>${name(b, c, v)}로 가기</b>${esc(text(b, c, v || 1))}</button>`;
  }
  html += '<div id="origin"></div>';
  if (solid) searchWords(solid).catch(failed);
  if (solid.length < 2) { box.innerHTML = html + (solid && !ref ? '<p class="quiet">본문은 두 글자부터 찾아요.</p>' : ''); return; }
  flat ??= books.flatMap((k, b) => k.ch.flatMap((ch, c) => ch.map((t, v) => [[b + 1, c + 1, v + 1], t.replace(/\s/g, '')])));
  found = flat.filter(q => q[1].includes(solid)).map(q => q[0]);
  const re = new RegExp([...solid].map(c => c.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join('\\s*'), 'g');
  html += `<h3>${found.length.toLocaleString()}개 절</h3>` + found.slice(0, shown).map(([b, c, v]) => { const t = text(b, c, v); let at = 0, out = ''; for (const m of t.matchAll(re)) { out += esc(t.slice(at, m.index)) + `<mark>${esc(m[0])}</mark>`; at = m.index + m[0].length; } return `<button class="item" data-ref="${b},${c},${v}"><b>${name(b, c, v)}</b>${out + esc(t.slice(at))}</button>`; }).join('');
  if (found.length > shown) html += '<button class="more" data-more>더 보기</button>';
  box.innerHTML = html;
}
// Hebrew and Greek words by their Korean meaning: 기도 finds every word that means to pray or prayer.
async function searchWords(q) {
  const [H, G, oh, og] = await Promise.all(['lexH', 'lexG', 'occH', 'occG'].map(get));
  if (query.replace(/\s/g, '') !== q || !$('origin')) return;
  const list = [['H', H, oh], ['G', G, og]].flatMap(([L, lex, occ]) => Object.entries(lex).filter(([, e]) => e[3].split(', ').some(m => { m = m.replace(/\s/g, ''); return q.length > 1 ? m.startsWith(q) : m === q; })).map(([n, e]) => [L + n, e, occ[n].length])).sort((a, b) => b[2] - a[2]);
  if (list.length) $('origin').innerHTML = `<h3>원어 단어 ${list.length}개</h3><div class="origin">${list.slice(0, 40).map(([k, e, n]) => `<button data-origin="${k}"><span><b lang="${k[0] === 'G' ? 'grc' : 'he'}">${esc(e[0])}</b> ${say([e[0], k, ''])}<br>${esc(e[3])}</span><i>${k[0] === 'G' ? '신약' : '구약'} ${n.toLocaleString()}절</i></button>`).join('')}</div>`;
}
async function openOrigin(k) {
  let i = 0;
  const at = (await get('occ' + k[0]))[k.slice(1)].map(d => refs[i += d]), [b, c, v] = at.find(r => r[0] === prefs.b && r[1] === prefs.c) || at[0];
  leave(); sheet = null; closeOver(); go(b, c, v);
  await openWords(b, c, v, k);
}
$('over').onclick = e => {
  const d = e.target.closest('button')?.dataset;
  if (!d) return;
  if ('fast' in d) { prefs.fast = !prefs.fast; dry = null; savePrefs(); return drawOver(); }
  if ('new' in d) return editSermon();
  if ('list' in d) { hereOnly = false; return openOver('sermons'); }
  if ('psalms' in d) { genre = ''; return openOver('psalms'); }
  if ('here' in d) { hereOnly = !hereOnly; return drawOver(); }
  if (d.open) return void openSermon(sermons.find(r => r.id === d.open)).catch(lost);
  if (d.kind) { form.kind = form.kind === d.kind ? '' : d.kind; form.auto = false; return fillForm(); }
  if (d.who) { form.who = $('fwho').value = d.who; return; }
  if ('begin' in d) return void keepSermon().catch(err => { console.error(err); toast('설교를 저장하지 못했어요. 저장 공간을 확인해 주세요'); });
  if ('drop' in d) return void dropSermon(sermon).catch(err => { console.error(err); toast('지우지 못했어요'); });
  if (d.g) { genre = genre === d.g ? '' : d.g; return drawOver(); }
  if (d.c) { sheet = null; away = null; showBack(); closeOver(); return go(19, +d.c, 1, false); }
  if ('more' in d) { shown += 100; return search(); }
  if (d.origin) return void openOrigin(d.origin).catch(failed);
  if (d.ref) { const [b, c, v] = d.ref.split(',').map(Number); leave(); sheet = null; closeOver(); return go(b, c, v || 1, !!v); }
  if ('save' in d) save().catch(err => { console.error(err); toast('백업 파일을 만들지 못했어요'); });
  if ('load' in d) $('file').click();
  if ('text' in d) $('textfile').click();
  if ('swap' in d) { useText(!prefs.own); drawOver(); }
  if ('cancel' in d) { pending = null; openOver('menu'); }
  if ('keep' in d) keepText().catch(err => { console.error(err); toast('본문을 저장하지 못했어요. 저장 공간을 확인해 주세요'); });
};
async function save() {
  await flush();
  const [keys, values] = await Promise.all([db('readonly', s => s.getAllKeys()), db('readonly', s => s.getAll())]);
  const day = new Date().toLocaleDateString('sv'), a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify({ app: 'bible-notes', layout: layoutVersion, own: own?.map(k => ({ ch: k.ch, p: k.p })), sermons, notes: Object.fromEntries(keys.map((k, i) => [k, values[i]])) })], { type: 'application/json' }));
  a.download = `필기성경-백업-${day}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  prefs.backup = Date.now();
  savePrefs();
  drawOver();
  toast('백업 파일을 다운로드 폴더에 저장했어요');
}
// A backup is a file from outside: check it before it goes into storage. shaped() says whether an entry can be handwriting
// or paint at all; fitting() keeps what has a place here, which depends on the text and the sermons.
function shaped(key, list) {
  const num = x => typeof x === 'number' && isFinite(x), whole = (x, n) => Number.isInteger(x) && x >= 0 && x < n;
  if (!/^([sm]2?\/\d+\/\d+(\/[a-z0-9]{6,24})?|i2?\/\d+\/\d+|n\/[a-z0-9]{6,24})$/.test(key) || !Array.isArray(list)) return false;
  if (key[0] === 'm') return list.every(q => q && whole(q.v, 999) && whole(q.s, 999) && whole(q.e, 999) && q.s < q.e && [1, 2, 3].includes(q.k));
  return list.every(s => s && ['ball', 'fountain', 'brush', 'marker'].includes(s.t) && whole(s.c, 6) && whole(s.w, 5) && Array.isArray(s.p) && Array.isArray(s.f) && s.f.length > 0 && s.p.length === s.f.length * 2 && s.p.every(num) && s.f.every(num) && (s.z === undefined || num(s.z) && s.z >= 0.1 && s.z <= 50));
}
function fitting(key, list, mine, ids) {
  const [kind, b, c, id] = key.split('/'), k = (onOwn(key) ? mine : krv)?.[b - 1];
  if (kind === 'n') return ids.has(b) ? list : [];
  if (!k || id && !ids.has(id)) return [];
  if (kind[0] === 'i') return k.p[c] ? list : [];
  return !k.ch[c - 1] ? [] : kind[0] === 's' ? list : list.filter(q => k.ch[c - 1][q.v - 1]);
}
$('file').onchange = async () => {
  const file = $('file').files[0];
  $('file').value = '';
  if (!file) return;
  try {
    await flush();
    const d = JSON.parse(await file.text()), came = d.sermons || [];
    if (d.app !== 'bible-notes' || d.layout !== layoutVersion || d.own && !sound(d.own, krv) || !Array.isArray(came) || !came.every(r => soundSermon(r, krv))
      || !Object.entries(d.notes).every(([k, l]) => shaped(k, l))) return toast('이 앱의 백업 파일이 아니거나 파일이 손상됐어요');
    if (d.own && !own) { await setOwn(d.own); useText(true); }
    const other = d.own && JSON.stringify(d.own) !== JSON.stringify(own.map(k => ({ ch: k.ch, p: k.p }))); // its lines break elsewhere
    const fresh = came.filter(r => !sermons.some(q => q.id === r.id)).map(({ id, date, b, c, v1, v2, title, who, kind }) => ({ id, date, b, c, v1, v2, title, who, kind }));
    if (fresh.length) await db('readwrite', s => { for (const r of fresh) s.put(r, r.id); }, 'sermons');
    sermons = [...sermons, ...fresh];
    const ids = new Set(sermons.map(r => r.id));
    drawTabs();
    let left = 0;
    const fit = Object.entries(d.notes).map(([k, l]) => { const ok = fitting(k, l, d.own && !other ? own : null, ids); left += l.length - ok.length; return [k, ok]; }).filter(([, l]) => l.length);
    for (const [k, list] of fit.flatMap(([k, l]) => k[0] === 'i' ? upgrade(k, l) : [[k, l]])) {
      let now = await load(k);
      if (k[0] !== 'm') now = merge(now, list);
      else for (const q of list) if (!now.some(m => m.v === q.v && m.s < q.e && m.e > q.s)) now = paint(now, q.v, q.s, q.e, q.k); // what is painted here stays
      await db('readwrite', s => s.put(now, k));
      notes.set(k, now);
      noted.add(k);
    }
    undos.length = 0;
    drawTools();
    drawMarks();
    drawInk();
    drawNote();
    drawOver();
    toast(left ? `백업을 가져왔어요. ${other ? `${OWN} 본문이 지금과 달라서` : '지금 본문에 자리가 없어서'} 필기 ${left}개는 건너뛰었어요` : '백업을 가져왔어요');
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
  krv = data.books;
  krv = books = named(krv);
  layoutVersion = data.layout;
  books.forEach((q, b) => q.ch.forEach((ch, c) => ch.forEach((_, v) => refs.push([b + 1, c + 1, v + 1]))));
  const kept = await db('readonly', s => s.get('own'), 'bible');
  if (kept) own = named(kept);
  if (prefs.own && own) books = own; else prefs.own = false;
  if (!books[prefs.b - 1]?.q[prefs.c - 1]) Object.assign(prefs, { b: 1, c: 1, top: 0 });
  const keys = await db('readonly', s => s.getAllKeys());
  for (const k of keys.filter(k => k[0] === 'i' && (own || !onOwn(k)))) {
    const moved = upgrade(k, await db('readonly', s => s.get(k)));
    const had = await Promise.all(moved.map(([to]) => db('readonly', s => s.get(to))));
    await db('readwrite', s => { moved.forEach(([to, l], i) => s.put(merge(had[i], l), to)); s.delete(k); }); // one transaction: all or nothing
  }
  drawTools();
  drawPage();
  layout();
  new ResizeObserver(() => { big = 0; left = 0; layout(); }).observe($('app'));
  for (const k of await db('readonly', s => s.getAllKeys())) noted.add(k);
  sermons = await db('readonly', s => s.getAll(), 'sermons');
  drawTabs();
  const going = sermons.find(r => r.id === prefs.sermon && r.date === today()); // a sermon from another day does not come back by itself
  if (going) await openSermon(going, true); else prefs.sermon = '';
  navigator.storage?.persist?.().catch(() => {});
} catch (e) { failed(e); }
