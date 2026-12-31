// Grammar codes in Korean. Hebrew and Aramaic: Open Scriptures codes (HVqp3ms). Greek: Robinson codes (V-AAI-3S).
const PERSON = { 1: '1인칭', 2: '2인칭', 3: '3인칭' };
const GENDER = { m: '남성', f: '여성', n: '중성', c: '남녀 공통', b: '남녀 공통' };
const NUMBER = { s: '단수', p: '복수', d: '쌍수' };
const STATE = { c: '연계형', d: '한정형' }; // the absolute state is the ordinary form and is left out
const join = (...parts) => parts.filter(Boolean).join(' ');

const STEM = {
  H: { q: '칼', N: '니팔', p: '피엘', P: '푸알', h: '히필', H: '호팔', t: '히트파엘', o: '폴렐', O: '폴랄', r: '히트폴렐', m: '포엘', M: '포알', k: '팔렐', K: '풀랄', Q: '칼 수동', l: '필펠', L: '폴팔', f: '히트팔펠', D: '니트파엘', j: '페알알', i: '필렐', u: '호트파알', c: '티필', v: '히쉬타펠', w: '니트팔렐', y: '니트포엘', z: '히트포엘' },
  A: { q: '페알', Q: '페일', u: '히트페엘', p: '파엘', P: '이트파알', M: '히트파알', a: '아펠', h: '하펠', s: '사펠', e: '샤펠', H: '호팔', i: '이트페엘', t: '히쉬타펠', v: '이쉬타펠', w: '히타펠', o: '폴렐', z: '이트포엘', r: '히트폴렐', f: '히트팔펠', b: '헤팔', c: '티펠', m: '포엘', l: '팔펠', L: '이트팔펠', O: '이트폴렐', G: '이타팔' },
};
const ASPECT = { p: '완료', q: '연속 완료', i: '미완료', w: '연속 미완료', h: '청유형', j: '간접 명령', v: '명령', r: '분사', s: '수동 분사', a: '부정사 절대형', c: '부정사 연계형' };
const PART = { a: '강조 불변화사', d: '관사', e: '권유 불변화사', i: '의문사', j: '감탄사', m: '지시 불변화사', n: '부정어', o: '목적어 표시', r: '관계사' };
const NOUN = { c: '명사', g: '민족 이름', p: '고유명사', x: '명사' };
const ADJ = { a: '형용사', c: '기수', g: '민족 이름', o: '서수' };
const PRON = { d: '지시대명사', f: '부정대명사', i: '의문대명사', p: '인칭대명사', r: '관계대명사' };

function hebrewPart(p, lang) {
  const [a, b = '', ...rest] = p, tail = rest.join('');
  const gns = t => join(GENDER[t[0]], NUMBER[t[1]], STATE[t[2]]), pgn = t => join(PERSON[t[0]], GENDER[t[1]], NUMBER[t[2]]);
  if (a === 'R') return b === 'd' ? '전치사 + 관사' : '전치사';
  if (a === 'C') return '접속사';
  if (a === 'D') return '부사';
  if (a === 'T') return PART[b] || '불변화사';
  if (a === 'S') return b === 'p' ? `접미 대명사 ${pgn(tail)}` : b === 'd' ? '방향의 헤' : b === 'h' ? '덧붙은 헤' : '덧붙은 눈';
  if (a === 'N') return join(NOUN[b], b === 'p' ? '' : gns(tail));
  if (a === 'A') return join(ADJ[b], gns(tail));
  if (a === 'P') return join(PRON[b], b === 'p' ? pgn(tail) : b === 'd' ? gns(tail.replace(/^\d/, '')) : '');
  if (a === 'V') {
    const t = tail[0], more = tail.slice(1);
    return join('동사', STEM[lang][b], ASPECT[t], 'rs'.includes(t) ? gns(more) : 'ac'.includes(t) ? '' : pgn(more));
  }
  return '';
}
const hebrew = code => code.slice(1).split('/').map(p => hebrewPart(p, code[0])).filter(Boolean).join(' + ');

const CASE = { N: '주격', G: '속격', D: '여격', A: '대격', V: '호격' };
const G_GENDER = { M: '남성', F: '여성', N: '중성' }, G_NUMBER = { S: '단수', P: '복수' };
const TENSE = { P: '현재', I: '미완료', F: '미래', A: '부정과거', R: '현재완료', L: '과거완료', X: '시제 없음' };
const VOICE = { A: '능동', M: '중간', P: '수동', E: '중간·수동', D: '중간 디포넌트', O: '수동 디포넌트', N: '중간·수동 디포넌트', Q: '비인칭 능동', X: '' };
const MOOD = { I: '직설법', S: '가정법', O: '희구법', M: '명령법', N: '부정사', P: '분사', R: '명령의 분사' };
const WORD = { N: '명사', A: '형용사', T: '관사', P: '인칭대명사', D: '지시대명사', R: '관계대명사', K: '상관대명사', I: '의문대명사', X: '부정대명사', S: '소유대명사', F: '재귀대명사', Q: '상관의문사', C: '상호대명사',
  ADV: '부사', CONJ: '접속사', COND: '조건 접속사', PRT: '불변화사', PREP: '전치사', HEB: '히브리어 음역', ARAM: '아람어 음역', INJ: '감탄사' };
const EXTRA = { S: '최상급', C: '비교급', N: '부정', I: '의문', K: '축약' };
const cng = t => join(CASE[t[0]], G_GENDER[t[2]], G_NUMBER[t[1]]);
function greek(code) {
  const [kind, a = '', b = ''] = code.split('-');
  if (kind === 'V') {
    const [, second, tense, voice, mood] = a.match(/^(2?)(.)(.)(.)/) || [];
    return join('동사', second && '제2', TENSE[tense], VOICE[voice], MOOD[mood], /^\d/.test(b) ? join(PERSON[b[0]], G_NUMBER[b[1]]) : cng(b));
  }
  if (a === 'PRI') return '고유명사 (격 변화 없음)';
  if (a === 'NUI') return '수사 (격 변화 없음)';
  if (a === 'LI') return '글자 이름';
  if (a === 'OI') return `${WORD[kind]} (격 변화 없음)`;
  let person = '', rest = a;
  if (/^\d/.test(rest)) { person = PERSON[rest[0]]; rest = rest.slice(1); }
  if (kind === 'S') { person = join(person, G_NUMBER[rest[0]]); rest = rest.slice(1); } // the owner comes first
  const form = !(rest[0] in CASE) || rest.length < 2 ? '' : join(CASE[rest[0]], G_GENDER[rest[2]], G_NUMBER[rest[1]]);
  return join(WORD[kind], person, form, EXTRA[form || !a ? b : a] && `(${EXTRA[form || !a ? b : a]})`);
}
export const grammar = code => /^[HA][A-Z]/.test(code) && !code.includes('-') && !WORD[code] ? hebrew(code) : greek(code);
