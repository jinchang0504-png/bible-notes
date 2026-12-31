// Sermon notes belong to one sermon, never to a passage: two sermons on the same text, even on the same day, stay apart.
// No DOM here, so app.test.mjs can run it in Node.
// A sermon: {id, date: 'YYYY-MM-DD', b: book, c: chapter, v1, v2: verses (0, 0 for the whole chapter), title, who, kind}

export const KINDS = ['주일', '수요', '금요', '새벽', '수련회', '기타'];
const dayOf = date => new Date(date + 'T00:00:00').getDay();
export const kindFor = date => ({ 0: '주일', 3: '수요', 5: '금요' })[dayOf(date)] || '';
export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8).padEnd(6, '0'); // sorts by time
export const newest = list => [...list].sort((p, q) => q.date.localeCompare(p.date) || q.id.localeCompare(p.id));
export const sameText = (p, q) => p.b === q.b && p.c === q.c && (!p.v1 || !q.v1 || p.v1 <= q.v2 && q.v1 <= p.v2);
export const dateText = date => { const [y, m, d] = date.split('-').map(Number); return `${y}.${m}.${d} (${'일월화수목금토'[dayOf(date)]})`; };
export function sound(r, books) { // a record from a backup file: check it before use
  const whole = (x, n) => Number.isInteger(x) && x >= 0 && x <= n, words = x => typeof x === 'string' && x.length <= 200;
  return !!r && /^[a-z0-9]{6,24}$/.test(r.id) && /^\d{4}-\d\d-\d\d$/.test(r.date) && !isNaN(dayOf(r.date)) && !!books[r.b - 1]?.ch[r.c - 1]
    && whole(r.v1, 200) && whole(r.v2, 200) && r.v1 <= r.v2 && !r.v1 === !r.v2 && words(r.title) && words(r.who) && (r.kind === '' || KINDS.includes(r.kind));
}
