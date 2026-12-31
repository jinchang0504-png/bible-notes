// Pure decision logic: which contacts count as a tap, and the shape of a pen line. Copied from the PDF reader.
// No DOM here, so app.test.mjs can run it in Node.

export const LIMITS = {
  penGuard: 800,   // ms after any pen activity during which hands are ignored
  longTouch: 350,  // ms; a resting palm stays longer than a tap
  move: 12,        // CSS px of allowed wobble
  together: 200,   // ms; contacts landing this close together are a palm
  near: 220,       // CSS px; a contact this close to another active one is part of the same hand
};
// Largest contact (CSS px) still read as a fingertip. Hardware reports differ, so the user can change it.
export const FINGER_SIZE = { strong: 35, normal: 50, weak: 80 };

export function createTouchFilter() {
  const live = new Map();
  let lastPen = -Infinity;
  const opts = { penOnly: false, maxSize: FINGER_SIZE.normal };
  const reject = (c, why) => { c.why ||= why; };

  // e: {type:'down'|'move'|'up'|'cancel', id, kind:'pen'|'touch'|'mouse', x, y, size, t}
  // Returns null while undecided, or {tap:boolean, why, kind, x, y, size, ms} when the contact ends.
  function handle(e) {
    if (e.kind === 'pen') {
      lastPen = e.t;
      for (const c of live.values()) if (c.kind === 'touch') reject(c, '펜 사용 중');
    }
    if (e.type === 'down') {
      const c = { kind: e.kind, x: e.x, y: e.y, t: e.t, size: e.size, why: '' };
      if (e.kind === 'touch') {
        if (e.t - lastPen < LIMITS.penGuard) reject(c, '펜 사용 중');
        for (const o of live.values()) {
          if (o.kind !== 'touch') continue;
          if (e.t - o.t < LIMITS.together || Math.hypot(e.x - o.x, e.y - o.y) < LIMITS.near) {
            reject(o, '여러 곳 닿음');
            reject(c, '여러 곳 닿음');
          }
        }
      }
      live.set(e.id, c);
    }
    const c = live.get(e.id);
    if (!c) return null;
    c.size = Math.max(c.size, e.size || 0);
    if (c.kind === 'touch' && c.size > opts.maxSize) reject(c, '넓게 닿음');
    if (Math.hypot(e.x - c.x, e.y - c.y) > LIMITS.move) reject(c, '움직임');
    if (e.type !== 'up' && e.type !== 'cancel') return null;
    live.delete(e.id);
    const ms = e.t - c.t;
    if (e.type === 'cancel') reject(c, '시스템이 취소');
    if (ms > (c.kind === 'touch' ? LIMITS.longTouch : 700)) reject(c, '오래 닿음');
    if (opts.penOnly && c.kind === 'touch') reject(c, '펜 전용');
    return { tap: !c.why, why: c.why, kind: c.kind, x: c.x, y: c.y, size: c.size, ms };
  }
  return { handle, opts };
}

// Handwriting: a stroke is a flat list [x, y, x, y, ...]. Drawn as curves through the midpoints, so it looks smooth.
export function strokePath(p) {
  let d = `M${p[0]} ${p[1]}`;
  if (p.length === 2) return d + 'h.01'; // a dot: the round line end draws it
  for (let k = 2; k < p.length - 2; k += 2) d += `Q${p[k]} ${p[k + 1]} ${(p[k] + p[k + 2]) / 2} ${(p[k + 1] + p[k + 3]) / 2}`;
  return d + `L${p.at(-2)} ${p.at(-1)}`;
}
// Takes the shake out of a new stroke before it is kept: every point becomes the average of its neighbours up to `reach`
// away along the line (up to three times that for a fast pen), the pressure always that of three times as far. Near the ends the window shrinks, so a stroke starts and
// stops where the pen did, and a point that far from the end no longer changes while the pen goes on. Points closer
// together than `gap` are dropped. Strokes already saved are never passed through here.
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
// Pass the same `memo` while a stroke grows and only its end is worked out again.
export function tidy(p, f, reach, gap, memo = { d: [0], i: 0, p: [], f: [] }) {
  const n = f.length, d = memo.d, out = { p: [...memo.p], f: [...memo.f] };
  for (let i = d.length; i < n; i++) d.push(d[i - 1] + Math.hypot(p[2 * i] - p[2 * i - 2], p[2 * i + 1] - p[2 * i - 1]));
  const mean = (i, far, at) => {
    const R = Math.min(far, d[i], d[n - 1] - d[i]);
    if (!(R > 0)) return at(i);
    let sum = 0, all = 0;
    const add = j => { const w = (1 - ((d[j] - d[i]) / R) ** 2) * (d[Math.min(n - 1, j + 1)] - d[Math.max(0, j - 1)]); sum += w * at(j); all += w; };
    add(i);
    for (let j = i - 1; j >= 0 && d[i] - d[j] < R; j--) add(j);
    for (let j = i + 1; j < n && d[j] - d[i] < R; j++) add(j);
    return all ? sum / all : at(i);
  };
  for (let i = memo.i; i < n; i++) {
    const wide = clamp(1.5 * Math.min(d[i] - d[Math.max(0, i - 2)], d[Math.min(n - 1, i + 2)] - d[i]), reach, 3 * reach); // a fast pen leaves its points further apart
    const x = mean(i, wide, j => p[2 * j]), y = mean(i, wide, j => p[2 * j + 1]);
    if (!i || i === n - 1 || Math.hypot(x - out.p.at(-2), y - out.p.at(-1)) >= gap) {
      out.p.push(+x.toFixed(2), +y.toFixed(2));
      out.f.push(+mean(i, 3 * reach, j => f[j]).toFixed(3));
    }
    if (memo.i === i && i < n - 3 && d[n - 1] - d[i] > 3 * reach) { // settled
      memo.i++;
      if (out.f.length > memo.f.length) { memo.p.push(...out.p.slice(-2)); memo.f.push(out.f.at(-1)); }
    }
  }
  return out;
}
// Pens whose line follows the pressure: the half width at every point. force: 0 to 1 for each point.
export function nibRadii(p, force, w, brush) {
  const [least, gain] = brush ? [0.1, 2.2] : [0.45, 1.2];
  let f = force[0];
  const r = force.map(q => w / 2 * (least + gain * (f = f * 0.6 + q * 0.4))); // evened out, sensors jump
  if (brush && r.length > 1) for (const step of [1, -1]) { // pointed ends
    for (let i = step > 0 ? 0 : r.length - 1, far = 0; r[i] !== undefined && far < w * 2; i += step) {
      r[i] *= 0.2 + 0.8 * far / (w * 2);
      if (r[i + step] !== undefined) far += Math.hypot(p[2 * (i + step)] - p[2 * i], p[2 * (i + step) + 1] - p[2 * i + 1]);
    }
  }
  return r;
}
// Outline of a stroke with a half width of its own at every point, to be filled.
export function nibPath(p, r) {
  const n = r.length, f = v => +v.toFixed(2), left = [], right = [];
  const round = i => `M${f(p[2 * i] - r[i])} ${f(p[2 * i + 1])}a${f(r[i])} ${f(r[i])} 0 1 0 ${f(2 * r[i])} 0a${f(r[i])} ${f(r[i])} 0 1 0 ${f(-2 * r[i])} 0z`;
  if (n === 1) return round(0);
  let d = round(0) + round(n - 1);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1), x = p[2 * i], y = p[2 * i + 1];
    const dx = p[2 * b] - p[2 * a], dy = p[2 * b + 1] - p[2 * a + 1], len = Math.hypot(dx, dy) || 1;
    left.push(f(x - dy / len * r[i]), f(y + dx / len * r[i]));
    right.unshift(f(x + dy / len * r[i]), f(y - dx / len * r[i]));
    if ((x - p[2 * a]) * (p[2 * b] - x) + (y - p[2 * a + 1]) * (p[2 * b + 1] - y) < 0) d += round(i); // fills the corner of a sharp turn
  }
  return d + strokePath(left) + strokePath(right).replace('M', 'L') + 'z';
}
// Does the eraser at x, y with radius r touch the stroke?
export function rubs(p, x, y, r) {
  if (p.length === 2) return Math.hypot(p[0] - x, p[1] - y) < r;
  for (let k = 0; k < p.length - 2; k += 2) {
    const dx = p[k + 2] - p[k], dy = p[k + 3] - p[k + 1];
    const t = Math.min(1, Math.max(0, ((x - p[k]) * dx + (y - p[k + 1]) * dy) / (dx * dx + dy * dy || 1)));
    if (Math.hypot(p[k] + t * dx - x, p[k + 1] + t * dy - y) < r) return true;
  }
  return false;
}

// Text highlights of one chapter: [{v: verse, s: start, e: end, k: colour}]. Painting over old colour replaces it;
// k = 0 only removes. Lists are never changed in place, so old ones serve as undo steps.
export function paint(list, v, s, e, k) {
  const out = [];
  for (const m of list) {
    if (m.v !== v || m.e < s || m.s > e || m.k !== k && (m.e === s || m.s === e)) { out.push(m); continue; }
    if (m.k === k) { s = Math.min(s, m.s); e = Math.max(e, m.e); continue; }
    if (m.s < s) out.push({ ...m, e: s });
    if (m.e > e) out.push({ ...m, s: e });
  }
  if (k) out.push({ v, s, e, k });
  return out;
}
// Adds what a backup has and this device lacks. Nothing is ever removed.
export function merge(mine, theirs) {
  const have = new Set((mine || []).map(q => JSON.stringify(q)));
  return [...(mine || []), ...theirs.filter(q => !have.has(JSON.stringify(q)))];
}
