// node app.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { grammar } from './grammar.js';
import { genreOf } from './psalms.js';
import { createTouchFilter, merge, nibPath, nibRadii, paint, rubs, zone } from './touch.js';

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

const f = createTouchFilter(), at = (type, id, kind, x, y, size, t) => f.handle({ type, id, kind, x, y, size, t });
at('down', 1, 'touch', 600, 300, 20, 0);
assert.equal(at('up', 1, 'touch', 600, 300, 20, 90).tap, true);
at('down', 2, 'touch', 600, 300, 90, 2000);
assert.equal(at('up', 2, 'touch', 600, 300, 90, 2090).tap, false, 'a palm is not a tap');
at('down', 3, 'pen', 100, 100, 1, 4000); at('up', 3, 'pen', 160, 100, 1, 4300);
at('down', 4, 'touch', 600, 300, 20, 4500);
assert.equal(at('up', 4, 'touch', 600, 300, 20, 4590).tap, false, 'nothing right after the pen');
assert.equal(zone(100, 100, 800, 1000, 'touch'), 'prev');
console.log('ok:', seen.size, 'grammar codes');
