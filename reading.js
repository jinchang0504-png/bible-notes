// How a Hebrew or Greek word sounds, in Hangul. Made by rule, not from a dictionary, the way Korean seminaries usually
// read: Hebrew without the soft forms of ב ג ד כ פ ת, Greek after Erasmus.
// Syllables this makes beyond the usual set, listed so that build_data.py puts them in the font: 솀 셸 슌 륍 뉙
const ONSET = [...'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'], VOWEL = [...'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ'], TAIL = { k: 1, n: 4, l: 8, m: 16, p: 17, ng: 21 };
const HEAD = { '': 'ㅇ', y: 'ㅇ', w: 'ㅇ', b: 'ㅂ', g: 'ㄱ', d: 'ㄷ', h: 'ㅎ', z: 'ㅈ', t: 'ㅌ', k: 'ㅋ', l: 'ㄹ', r: 'ㄹ', m: 'ㅁ', n: 'ㄴ', s: 'ㅅ', sh: 'ㅅ', p: 'ㅍ', c: 'ㅊ' };
const PLAIN = { a: 'ㅏ', e: 'ㅔ', i: 'ㅣ', o: 'ㅗ', u: 'ㅜ', y: 'ㅟ', '-': 'ㅡ' };
const GLIDE = { y: { a: 'ㅑ', e: 'ㅖ', i: 'ㅣ', o: 'ㅛ', u: 'ㅠ' }, w: { a: 'ㅘ', e: 'ㅞ', i: 'ㅟ', o: 'ㅝ', u: 'ㅜ' }, sh: { a: 'ㅑ', e: 'ㅖ', i: 'ㅟ', o: 'ㅛ', u: 'ㅠ', '-': 'ㅟ' } };

class Word { // syllables are added one after another: a consonant without a vowel closes the last one or gets ㅡ
  list = [];
  open() { const s = this.list.at(-1); return s && !s.tail && s.v !== '-' ? s : null; }
  add(on, v) {
    const last = this.list.at(-1);
    if (on === 'l' && last && !last.tail && !(last.on === 'sh' && last.v === '-')) last.tail = 'l'; // 엘로힘, not 에로힘
    this.list.push({ on, v });
  }
  close(c, tail = 'lmn'.includes(c) || c === 'ng') { const s = this.open(); if (tail && s) s.tail = c; else this.add(c === 'ng' ? 'n' : c, '-'); }
  toString() {
    return this.list.map(({ on, v, tail }) => String.fromCharCode(0xac00 + (ONSET.indexOf(HEAD[on]) * 21 + VOWEL.indexOf(GLIDE[on]?.[v] || PLAIN[v])) * 28 + (TAIL[tail] || 0))).join('');
  }
}

const HEB = { א: '', ב: 'b', ג: 'g', ד: 'd', ה: 'h', ו: 'w', ז: 'z', ח: 'h', ט: 't', י: 'y', כ: 'k', ך: 'k', ל: 'l', מ: 'm', ם: 'm', נ: 'n', ן: 'n', ס: 's', ע: '', פ: 'p', ף: 'p', צ: 'c', ץ: 'c', ק: 'k', ר: 'r', ש: 'sh', ת: 't' };
const POINT = { 'ְ': ':', 'ֱ': 'e', 'ֲ': 'a', 'ֳ': 'o', 'ִ': 'i', 'ֵ': 'e', 'ֶ': 'e', 'ַ': 'a', 'ָ': 'a', 'ֹ': 'o', 'ֺ': 'o', 'ֻ': 'u', 'ׇ': 'o' };
const QAMATS = 'ָ', PATAH = 'ַ', DAGESH = 'ּ', METEG = 'ֽ';

export function hebrew(word, strong = '', morph = '') {
  let ls = [];
  for (const ch of word.normalize('NFD')) {
    if (ch in HEB) ls.push({ ch, c: HEB[ch], v: '', marks: '' });
    else if (/[֑-ׇ]/.test(ch) && ls.length) ls.at(-1).marks += ch;
  }
  if (!ls.some(l => [...l.marks].some(m => m in POINT || l.ch === 'ו' && m === DAGESH))) return ''; // written without vowels: the margin has another word
  // The name of God is read as another word.
  const name = ls.length - 4;
  if (/^H306[89]$/.test(strong) && ls.slice(-4).map(l => l.ch).join('') === 'יהוה') {
    const god = ls[name + 2].marks.includes('ִ') ? '엘로힘' : '아도나이', before = name ? hebrew(word.normalize('NFD').slice(0, [...word.normalize('NFD')].findLastIndex(ch => ch === 'י'))) : '';
    return before && god === '아도나이' && ls[name - 1].marks.includes(PATAH) ? before + '도나이' : before + god;
  }
  for (const l of ls) {
    const vs = [...l.marks].filter(m => m in POINT);
    if (l.ch === 'ש' && l.marks.includes('ׂ')) l.c = 's';
    l.dot = l.marks.includes(DAGESH);
    l.stress = /[\u0591-\u05ae]/.test(l.marks.replace(/[\u0592\u0599\u059a\u059d\u05a0\u05a9\u05ad\u05ae]/g, '')); // those stand at the edge of a word, wherever the stress is
    l.qamats = vs.includes(QAMATS);
    l.long = vs.some(m => 'ֵֹֺ'.includes(m)) || l.qamats;
    l.v = vs.length > 1 && vs.includes('ִ') ? 'ai' : vs.length ? POINT[vs[0]] : ''; // two vowels: ירושלם
  }
  // ו as the vowel o or u of the letter before it
  ls = ls.filter((l, i) => {
    const p = ls[i - 1], o = l.ch === 'ו' && l.v === 'o', u = l.ch === 'ו' && !l.v && l.dot;
    if (!o && !u) return true;
    if (!p) { if (u) Object.assign(l, { c: '', v: 'u', dot: false }); return true; }
    if (p.v) return true;
    Object.assign(p, { v: o ? 'o' : 'u', long: true, stress: p.stress || l.stress, marks: p.marks + l.marks.replace(/[ֹֺּ]/g, '') });
    return false;
  });
  // silent letters
  ls = ls.filter((l, i) => {
    const p = ls[i - 1], end = i === ls.length - 1;
    if (l.v) return true;
    if (l.ch === 'א' || l.ch === 'ע' || l.ch === 'ה' && !(end && l.dot)) return false;
    if (l.ch === 'י' && !l.dot && p) {
      if (p.v === 'i' || p.v === 'e') { p.long = true; return false; }
      if (p.qamats && ls[i + 1]?.ch === 'ו' && i === ls.length - 2) return false;
    }
    return end || l.ch === 'י' || l.ch === 'ו';
  });
  // a short o written like a
  const kind = morph.split('/').find(m => /^H?[VNA]/.test(m)) || '', part = kind.replace(/^H(?=[VNA])/, '');
  const shortO = !part || /^[NA]/.test(part) || /^Vq[cv]/.test(part) || /^VH/.test(part);
  ls.forEach((l, i) => {
    if (!l.qamats) return;
    const n = ls[i + 1], end = i + 2 === ls.length;
    if (strong === 'H3605' && l.ch === 'כ' || n?.marks.includes('ֳ') && !/T[dD]?\//.test(morph)
      || n?.v === ':' && !end && !l.stress && !l.marks.includes(METEG) && shortO && !(ls[i + 2].ch === 'ך' && i + 3 === ls.length)
      || end && !n.v && n.c && !l.stress && /^Vq[wj]/.test(part) && ls.slice(0, i).some(q => q.stress)) Object.assign(l, { v: 'o', long: false });
  });
  const w = new Word();
  ls.forEach((l, i) => {
    const p = ls[i - 1], n = ls[i + 1], end = !n, double = l.dot && p && p.v && p.v !== ':';
    if (end && p && p.v && p.v !== ':' && l.v === 'a' && l.marks.includes(PATAH) && (l.ch === 'ח' || l.ch === 'ע' || l.ch === 'ה')) { // 루아흐
      w.add('', 'a');
      if (l.c) w.close(l.c);
      return;
    }
    if (double && 'lmn'.includes(l.c) && l.v) w.close(l.c);
    if (l.v === 'ai') { w.add(l.c, 'a'); return w.add('', 'i'); }
    if (l.v && l.v !== ':') return w.add(l.c, l.v);
    if (!l.v && l.ch === 'י' && p) return w.add('', 'i');
    if (!l.v && l.ch === 'ו' && p) return w.add('', 'u');
    const loud = l.v === ':' && !end && !(n.v === ':' && i + 2 === ls.length)
      && (!p || p.v === ':' && !p.loud || double || n.c === l.c && l.c || p.v !== ':' && p.long && !p.stress && !(i === 1 && p.ch === 'ו' && p.v === 'u'));
    l.loud = loud;
    if (loud) w.add(l.c, 'e');
    else if (l.c === 'y') w.add('', 'i');
    else if (l.c === 'w') w.add('', 'u');
    else if (l.c) w.close(l.c);
  });
  return String(w);
}

const GRK = { β: 'b', γ: 'g', δ: 'd', ζ: 'z', θ: 't', κ: 'k', λ: 'l', μ: 'm', ν: 'n', ξ: 'ks', π: 'p', ρ: 'r', σ: 's', ς: 's', τ: 't', φ: 'p', χ: 'k', ψ: 'ps' };
const SOUND = { α: 'a', ε: 'e', η: 'e', ι: 'i', ο: 'o', υ: 'y', ω: 'o' }, PAIR = { αι: 'ai', ει: 'ei', οι: 'oi', υι: 'y', αυ: 'au', ευ: 'eu', ηυ: 'eu', ου: 'u', ωυ: 'ou' };

export function greek(word) {
  const ls = [];
  for (const ch of word.normalize('NFD').toLowerCase()) {
    if (ch in GRK || ch in SOUND) ls.push({ ch, marks: '' });
    else if (/[̀-ͯ]/.test(ch) && ls.length) ls.at(-1).marks += ch;
  }
  const w = new Word();
  let on = '';
  for (let i = 0; i < ls.length; i++) {
    const { ch, marks } = ls[i], n = ls[i + 1];
    if (ch in SOUND) {
      const pair = n && !/[̓̔̀́͂]/.test(marks) && !n.marks.includes('̈') && PAIR[ch + n.ch], v = pair || SOUND[ch];
      if ((marks + (pair ? n.marks : '')).includes('̔')) on = 'h';
      if (pair) i++;
      w.add(on, v[0]);
      if (v[1]) w.add('', v[1]);
      on = '';
      continue;
    }
    if (n?.ch === ch && !(ch === 'γ' || 'μνλ'.includes(ch) && ls[i + 2]?.ch in SOUND)) continue; // a doubled letter sounds once
    const c = GRK[ch], vowel = n && n.ch in SOUND;
    if (ch === 'γ' && n && 'γκχξ'.includes(n.ch)) w.close('ng');
    else if (c.length > 1) { w.close(c[0], true); vowel ? on = 's' : w.close('s'); }
    else if (vowel) on = c;
    else w.close(c);
  }
  return String(w);
}
