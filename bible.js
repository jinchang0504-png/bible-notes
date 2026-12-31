// Reads a Bible text file the user owns and lays it out in pages. No DOM here, so app.test.mjs can run it in Node.
// ponytail: plain text, CSV and TSV only. A spreadsheet has to be saved as CSV first.

const SIZE = 22, WIDTH = 520, ROWS = 30, HALF = 15; // the same page as build_data.py

export function lines(t, wide) { // breaks only at spaces; the space at a break belongs to neither line
  const res = [];
  let start = 0, end = 0;
  for (const m of t.matchAll(/\S+/g)) {
    const to = m.index + m[0].length;
    if (end && wide(t.slice(start, to)) * SIZE > WIDTH) { res.push([start, end]); start = m.index; }
    end = to;
  }
  return [...res, [start, end]];
}
// Same rules as paginate() in build_data.py; `wide` gives the width of a string at font size 1.
export function paginate(chapters, wide) {
  const pages = [[]];
  let row = 1;
  chapters.forEach((verses, i) => {
    let need = (row === 1 || row === HALF ? 0 : 1) + 2;
    if (row + need + 2 > (row < HALF ? HALF : ROWS - 1)) {
      if (row < HALF) row = HALF; else { pages.push([]); row = 1; }
      need = 2;
    }
    pages.at(-1).push(row + need - 2, i + 1, 0, 0, 0);
    row += need;
    verses.forEach((t, v) => {
      for (const [a, z] of lines(t, wide)) {
        if (row > ROWS - 2) { pages.push([]); row = 1; }
        pages.at(-1).push(row++, i + 1, v + 1, a, z);
      }
    });
  });
  return pages;
}

// The screen shows one sheet per chapter, however long. `pages` (above) stays the stored form of the line breaks: a
// sheet has the same lines one after another, as flat lists [row, chapter, verse, start, end, ...].
export function sheets(pages) {
  const out = [];
  let row = 1;
  for (const p of pages) for (let i = 0; i < p.length; i += 5) {
    if (!p[i + 2]) { out.push([]); row = 1; }
    out.at(-1).push(row, ...p.slice(i + 1, i + 5));
    row += p[i + 2] ? 1 : 2;
  }
  return out;
}
export const rowsOf = sheet => Math.max(ROWS, sheet.at(-5) + 6); // some empty lines to write on after the last verse
// Handwriting from the time of fixed pages: moves every stroke with the line it was on. Returns {chapter: strokes}.
export function regrid(strokes, page, list) {
  const out = {};
  for (const s of strokes) {
    let lo = Infinity, hi = -Infinity, k = 0;
    for (let i = 1; i < s.p.length; i += 2) { lo = Math.min(lo, s.p[i]); hi = Math.max(hi, s.p[i]); }
    const row = Math.floor((lo + hi) / 2 / 46);
    for (let i = 0; i < page.length; i += 5) if (Math.abs(page[i] - row) < Math.abs(page[k] - row)) k = i;
    const [old, c, v, a] = page.slice(k, k + 4), to = list[c - 1];
    let n = 0;
    while (to[n + 2] !== v || to[n + 3] !== a) n += 5;
    const dy = (to[n] - old) * 46;
    (out[c] ??= []).push({ ...s, p: s.p.map((x, i) => i % 2 ? +(x + dy).toFixed(1) : x) });
  }
  return out;
}

export function decode(bytes) {
  const b = new Uint8Array(bytes);
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('euc-kr').decode(b); }
}

const plain = s => s.normalize('NFC').replace(/\s/g, '').replace(/([123])서$/, (_, n) => '일이삼'[n - 1] + '서');
// The 절 after a verse number is dropped, but not the first letter of a verse that begins with 절기.
const NAME = '([가-힣]+(?:\\s?[123]\\s?서)?)', SEP = '\\s*[,\\t|;]\\s*';
const FULL = new RegExp(`^${NAME}\\s*(\\d+)\\s*[:.장편]\\s*(\\d+)(?!\\d)(?:절(?=[\\s.:,|]))?[\\s.:,|]*(.*)$`);
const CELLS = new RegExp(`^(?:${NAME}|(\\d{1,2}))${SEP}(\\d+)${SEP}(\\d+)${SEP}(.*)$`);
const PAIR = /^(\d+)\s*[:장편]\s*(\d+)(?!\d)(?:절(?=[\s.,|]))?[\s.,|]*(.*)$/;
const HEAD = new RegExp(`^${NAME}?\\s*(?:제\\s*)?(\\d+)\\s*[장편]$`);
const VERSE = /^(\d+)(?!\d)(?:\.|절(?=\s))?\s*(.+)$/;

// files: [{name, text}], base: the built-in books. Nothing is dropped silently: `odd` holds every line that was not
// understood, `twice` every verse that came again with other words, `gone` every chapter without text.
export function parse(files, base) {
  const find = s => { const p = plain(s || ''); return p ? base.findIndex(k => k.n === p || k.s === p) : -1; };
  const got = base.map(k => k.ch.map(() => [])), odd = [], twice = [];
  for (const { name, text } of files) {
    const file = name.normalize('NFC').replace(/\.\w+$/, '');
    let c = 0, b = base.indexOf(base.filter(k => plain(file).includes(k.n)).sort((x, y) => y.n.length - x.n.length)[0]); // 예레미야애가, not 예레미야
    if (b < 0) b = find(file.replace(/[^가-힣]/g, ''));
    const add = (bb, cc, v, t, line) => {
      t = t.normalize('NFC').replace(/<[^<>]*>/g, ' ').replace(/\s+/g, ' ').trim(); // <...> is a section title
      const ch = got[bb]?.[cc - 1];
      if (!ch || v < 1 || v > 200 || !t) return odd.push(line);
      if (ch[v - 1] === undefined) ch[v - 1] = t;
      else if (ch[v - 1] !== t) twice.push(`${base[bb].n} ${cc}:${v}`);
    };
    for (const raw of text.replace(/^\ufeff/, '').split(/\r\n|\r|\n/)) {
      const line = raw.trim().replace(/"((?:[^"]|"")*)"(?=\s*(?:[,\t|;]|$))/g, (_, s) => s.replace(/""/g, '"'));
      if (!line || /^<[^<>]*>$/.test(line)) continue;
      let m;
      if ((m = CELLS.exec(line)) && (m[1] ? find(m[1]) : m[2] - 1) >= 0) add(m[1] ? find(m[1]) : m[2] - 1, +m[3], +m[4], m[5], line);
      else if ((m = FULL.exec(line)) && find(m[1]) >= 0) add(find(m[1]), +m[2], +m[3], m[4], line);
      else if ((m = HEAD.exec(line)) && (m[1] ? find(m[1]) : b) >= 0) { if (m[1]) b = find(m[1]); c = +m[2]; }
      else if (find(line) >= 0) { b = find(line); c = 0; }
      else if (b >= 0 && (m = PAIR.exec(line))) add(b, +m[1], +m[2], m[3], line);
      else if (b >= 0 && c && (m = VERSE.exec(line))) add(b, c, +m[1], m[2], line);
      else odd.push(line);
    }
  }
  const gone = [], uneven = [], empty = [];
  let count = 0, same = 0;
  got.forEach((k, b) => k.forEach((ch, c) => {
    const at = `${base[b].n} ${c + 1}`, own = base[b].ch[c];
    if (!ch.length) return gone.push(at);
    if (ch.length !== own.length) uneven.push(`${at} (${ch.length}절, 개역한글 ${own.length}절)`);
    for (let v = 0; v < ch.length; v++) {
      if (ch[v] === undefined) { ch[v] = '(없음)'; empty.push(`${at}:${v + 1}`); } else count++;
      if (ch[v] === own[v]) same++;
    }
  }));
  return { ch: got, odd, twice, gone, uneven, empty, count, same };
}

// A stored text comes back from a backup file: check it before use.
export function sound(own, base) {
  return Array.isArray(own) && own.length === base.length && own.every((k, b) => k && Array.isArray(k.ch) && Array.isArray(k.p) && k.p.length > 0
    && k.ch.length === base[b].ch.length && k.ch.every(ch => Array.isArray(ch) && ch.length > 0 && ch.every(t => typeof t === 'string' && t))
    && k.p.every(p => Array.isArray(p) && p.length > 0 && p.length % 5 === 0 && p.every(n => Number.isInteger(n) && n >= 0)
      && p.every((_, i) => i % 5 || p[i] < ROWS && k.ch[p[i + 1] - 1] && (!p[i + 2] || p[i + 4] <= k.ch[p[i + 1] - 1][p[i + 2] - 1]?.length))));
}
