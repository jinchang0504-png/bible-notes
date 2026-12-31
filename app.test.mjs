// node app.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { grammar } from './grammar.js';
import { genreOf } from './psalms.js';
import { greek, hebrew } from './reading.js';
import { decode, parse, regrid, rowsOf, sheets, sound } from './bible.js';
import { kindFor, newest, newId, sameText, sound as soundSermon } from './sermons.js';
import { createTouchFilter, merge, nibPath, nibRadii, paint, rubs, tidy } from './touch.js';

const codes = { HNcmpc: '명사 남성 복수 연계형', 'HR/Ncfsc': '전치사 + 명사 여성 단수 연계형', HVqp3ms: '동사 칼 완료 3인칭 남성 단수', 'HC/Vqw3ms': '접속사 + 동사 칼 연속 미완료 3인칭 남성 단수',
  HVqrmsa: '동사 칼 분사 남성 단수', 'HR/Sp3ms': '전치사 + 접미 대명사 3인칭 남성 단수', HTo: '목적어 표시', HNp: '고유명사', HAcfsa: '기수 여성 단수', AVqp3ms: '동사 페알 완료 3인칭 남성 단수',
  'N-NSF': '명사 주격 여성 단수', 'V-AAI-3S': '동사 부정과거 능동 직설법 3인칭 단수', 'V-2AAP-NSM': '동사 제2 부정과거 능동 분사 주격 남성 단수', 'V-PAN': '동사 현재 능동 부정사', 'P-1GS': '인칭대명사 1인칭 속격 단수',
  'N-PRI': '고유명사 (격 변화 없음)', CONJ: '접속사', ADV: '부사', ARAM: '아람어 음역', HEB: '히브리어 음역', 'PRT-N': '불변화사 (부정)', 'A-ASM-S': '형용사 대격 남성 단수 (최상급)', 'S-1SNSM': '소유대명사 1인칭 단수 주격 남성 단수' };
for (const c in codes) assert.equal(grammar(c), codes[c], c);
const seen = new Set(), odd = new Set();
for (let b = 1; b <= 66; b++) for (const ws of Object.values(JSON.parse(readFileSync(new URL(`data/w${b}.json`, import.meta.url)))))
  for (const [, , m] of ws) if (!seen.has(m)) { seen.add(m); const g = grammar(m); if (!g || /undefined|NaN/.test(g) || /^동사( \S+)?$/.test(g)) odd.add(m + ' ' + g); }
assert.deepEqual([...odd], []);

for (let n = 1; n <= 150; n++) assert.ok(['탄식', '찬양', '감사', '지혜', '제왕', '신뢰'].includes(genreOf[n]), 'psalm ' + n);
assert.equal(genreOf.length, 151);

let l = paint([], 1, 5, 10, 1);
assert.deepEqual(l = paint(l, 1, 8, 14, 1), [{ v: 1, s: 5, e: 14, k: 1 }]);
assert.deepEqual(l = paint(l, 1, 8, 10, 2), [{ v: 1, s: 5, e: 8, k: 1 }, { v: 1, s: 10, e: 14, k: 1 }, { v: 1, s: 8, e: 10, k: 2 }]);
assert.deepEqual(paint(l, 1, 0, 99, 0), []);
assert.equal(paint(l, 2, 0, 99, 0).length, 3);
assert.deepEqual(merge([{ a: 1 }], [{ a: 1 }, { a: 2 }]), [{ a: 1 }, { a: 2 }]);
assert.deepEqual(merge(undefined, [{ a: 1 }]), [{ a: 1 }]);

const p = [0, 0, 20, 0, 40, 0, 60, 0], light = nibRadii(p, [.2, .2, .2, .2], 4, false), hard = nibRadii(p, [.9, .9, .9, .9], 4, false);
assert.ok(hard[2] > light[2] * 1.5);
assert.match(nibPath(p, hard), /^M[^N]+z$/);
assert.ok(rubs(p, 30, 3, 5) && !rubs(p, 30, 30, 5));

// A shaky line gets smooth, keeps its ends, and what is settled stays when the pen goes on.
const jag = Array.from({ length: 200 }, (_, i) => [i * 0.7, i % 2 ? 0.6 : -0.6]).flat(), push = Array.from({ length: 200 }, (_, i) => 0.4 + (i % 2) * 0.2);
const smooth = tidy(jag, push, 4, 1.2), part = tidy(jag.slice(0, 300), push.slice(0, 150), 4, 1.2);
assert.deepEqual([smooth.p.slice(0, 2), smooth.p.slice(-2)], [[0, -0.6], [139.3, 0.6]]);
for (let i = 5; i < smooth.f.length - 5; i++) assert.ok(Math.abs(smooth.p[2 * i + 1]) < 0.12 && Math.abs(smooth.f[i] - 0.5) < 0.02);
assert.deepEqual(part.p.slice(0, 100), smooth.p.slice(0, 100));
const memo = { d: [0], i: 0, p: [], f: [] };
for (let n = 1; n <= 200; n++) assert.deepEqual(tidy(jag.slice(0, 2 * n), push.slice(0, n), 4, 1.2, memo), tidy(jag.slice(0, 2 * n), push.slice(0, n), 4, 1.2), 'the same worked out bit by bit');
assert.deepEqual(tidy([5, 6], [0.3], 4, 1), { p: [5, 6], f: [0.3] });
assert.ok(tidy([5, 6, 5, 6, 5, 6], [0.3, 0.3, 0.3], 4, 1).p.every(v => v > 4));

const f = createTouchFilter(), at = (type, id, kind, x, y, size, t) => f.handle({ type, id, kind, x, y, size, t });
at('down', 1, 'touch', 600, 300, 20, 0);
assert.equal(at('up', 1, 'touch', 600, 300, 20, 90).tap, true);
at('down', 2, 'touch', 600, 300, 90, 2000);
assert.equal(at('up', 2, 'touch', 600, 300, 90, 2090).tap, false, 'a palm is not a tap');
at('down', 3, 'pen', 100, 100, 1, 4000); at('up', 3, 'pen', 160, 100, 1, 4300);
at('down', 4, 'touch', 600, 300, 20, 4500);
assert.equal(at('up', 4, 'touch', 600, 300, 20, 4590).tap, false, 'nothing right after the pen');
// The user's own text: every file style gives the same verses, and nothing unreadable goes unnoticed.
const base = JSON.parse(readFileSync(new URL('data/text.json', import.meta.url))).books;
const all = (book, head = () => []) => base.flatMap((k, b) => k.ch.flatMap((ch, c) => [...head(k, c), ...ch.map((t, v) => book(k, b, c + 1, v + 1, t))])).join('\r\n');
const styles = {
  short: [{ name: 'a.txt', text: '\ufeff' + all((k, b, c, v, t) => `${k.s}${c}:${v} ${v === 1 ? '<제목> ' : ''}${t}`) }],
  long: [{ name: 'a.txt', text: all((k, b, c, v, t) => `${k.n} ${c}장 ${v}절 ${t}`) }],
  heads: [{ name: 'a.txt', text: all((k, b, c, v, t) => `${v} ${t}`, (k, c) => [`${k.n} ${c + 1}${k.n === '시편' ? '편' : '장'}`, '']) }],
  csv: [{ name: 'a.csv', text: all((k, b, c, v, t) => `${b + 1},${c},${v},"${t}"`) }],
  files: base.map((k, b) => ({ name: `${b + 1}_${k.n}.txt`, text: k.ch.flatMap((ch, c) => ch.map((t, v) => `${c + 1}:${v + 1} ${t}`)).join('\n') })),
};
for (const [style, files] of Object.entries(styles)) {
  const r = parse(files, base);
  assert.deepEqual([r.odd, r.twice, r.gone, r.uneven, r.empty].map(q => q.slice(0, 3)), [[], [], [], [], []], style);
  const wrong = base.flatMap((k, b) => k.ch.flatMap((ch, c) => ch.filter((t, v) => r.ch[b][c][v] !== t.replace(/\s+/g, ' ').trim()).map(t => k.n + (c + 1) + t)));
  assert.deepEqual(wrong.slice(0, 3), [], style);
}
const r = parse([{ name: 'x.txt', text: '창1:1 가\n창1:1 나\n창1:3 다\n이어지는 줄\n요한1서 1:1 라\n창99:1 마' }], base);
assert.deepEqual([r.odd, r.twice, r.empty, r.ch[61][0], r.gone.length], [['이어지는 줄', '창99:1 마'], ['창세기 1:1'], ['창세기 1:2'], ['라'], 1187]);
assert.equal(decode(new Uint8Array([0xc3, 0xa2])), 'â');
assert.equal(decode(new Uint8Array([0xc3, 0xa2, 0x31])), 'â1');
assert.equal(decode(new Uint8Array([0xc5, 0xc2, 0xc3, 0xca])), '태초');
assert.ok(sound(base, base) && !sound(base.slice(1), base) && !sound(base.map(k => ({ ...k, p: [[1, 999, 1, 0, 1]] })), base));
// One sheet per chapter with every line in order, and old handwriting stays on its line.
for (const k of base) {
  const q = sheets(k.p), flat = l => l.flatMap(p => p.filter((_, i) => i % 5));
  assert.equal(q.length, k.ch.length);
  assert.deepEqual(flat(q), flat(k.p));
  q.forEach((p, c) => { for (let i = 0; i < p.length; i += 5) assert.ok(p[i + 1] === c + 1 && p[i] === (i ? i / 5 + 2 : 1)); assert.ok(rowsOf(p) >= 30 && rowsOf(p) > p.at(-5) + 4); });
}
const ps = base[18], qs = sheets(ps.p);
ps.p.forEach(page => { for (let i = 0; i < page.length; i += 5) {
  const y = page[i] * 46 + 20, got = Object.entries(regrid([{ p: [700, y, 720, y + 4], f: [1, 1] }], page, qs));
  assert.equal(got.length, 1);
  const [c, [s]] = got[0], to = qs[c - 1], n = (Math.floor(s.p[1] / 46) - (page[i + 2] ? 2 : 1)) * 5;
  assert.deepEqual([...to.slice(n + 1, n + 5), s.p[1] % 46], [...page.slice(i + 1, i + 5), 20]);
} });
// Sermons
const one = { id: 'abc123', date: '2027-01-03', b: 19, c: 23, v1: 1, v2: 3, title: '', who: '', kind: '주일' };
assert.deepEqual(['2027-01-03', '2027-01-06', '2027-01-08', '2027-01-04'].map(kindFor), ['주일', '수요', '금요', '']);
assert.ok(sameText(one, { ...one, id: 'other1', date: '2027-02-07' }) && sameText(one, { ...one, v1: 0, v2: 0 }) && sameText(one, { ...one, v1: 3, v2: 6 }));
assert.ok(!sameText(one, { ...one, v1: 4, v2: 6 }) && !sameText(one, { ...one, c: 24 }));
assert.ok(soundSermon(one, base) && /^[a-z0-9]{6,24}$/.test(newId()) && newId() !== newId());
for (const bad of [{ id: '"><img' }, { date: '2027-13-40' }, { c: 151 }, { v1: 5 }, { v1: 0 }, { title: 7 }, { kind: '<b>' }]) assert.ok(!soundSermon({ ...one, ...bad }, base), JSON.stringify(bad));
assert.deepEqual(newest([one, { ...one, id: 'abc124' }, { ...one, id: 'aaaaaa', date: '2027-02-07' }]).map(r => r.id), ['aaaaaa', 'abc124', 'abc123']);
// Readings, including the name that is read as another word and the closing ayin of the Shema.
const verse = (b, at) => JSON.parse(readFileSync(new URL(`./data/w${b}.json`, import.meta.url)))[at].map(q => b > 39 ? greek(q[0]) : hebrew(...q)).join(' ');
assert.equal(verse(5, '6:4'), '셰마 이스라엘 아도나이 엘로헤누 아도나이 에하드');
assert.ok(verse(1, '1:1').startsWith('베레쉬트 바라 엘로힘'));
assert.ok(verse(43, '1:1').startsWith('엔 아르케 엔 호 로고스'));
console.log('ok:', seen.size, 'grammar codes');
