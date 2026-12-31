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
    // A quick straight stroke of one fingertip; the caller decides whether it means anything.
    const dx = e.x - c.x, dy = e.y - c.y;
    const swipe = c.kind === 'touch' && c.why === '움직임' && c.size <= opts.maxSize && ms < 800
      ? Math.abs(dy) > 60 && Math.abs(dy) > Math.abs(dx) * 1.5 ? (dy > 0 ? 'down' : 'up')
        : Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5 ? (dx > 0 ? 'right' : 'left') : '' : '';
    if (opts.penOnly && c.kind === 'touch') reject(c, '펜 전용');
    return { tap: !c.why, swipe, why: c.why, kind: c.kind, x: c.x, y: c.y, size: c.size, ms };
  }
  return { handle, opts };
}

// The left half goes back, the right half goes on. Bottom corners are dead for fingers: palms land there.
export function zone(x, y, w, h, kind) {
  if (kind === 'touch' && y > h * 0.8 && (x < w * 0.3 || x > w * 0.7)) return null;
  return x < w / 2 ? 'prev' : 'next';
}

// Handwriting: a stroke is a flat list [x, y, x, y, ...]. Drawn as curves through the midpoints, so it looks smooth.
export function strokePath(p) {
  let d = `M${p[0]} ${p[1]}`;
  if (p.length === 2) return d + 'h.01'; // a dot: the round line end draws it
  for (let k = 2; k < p.length - 2; k += 2) d += `Q${p[k]} ${p[k + 1]} ${(p[k] + p[k + 2]) / 2} ${(p[k + 1] + p[k + 3]) / 2}`;
  return d + `L${p.at(-2)} ${p.at(-1)}`;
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
  const n = r.length, f = v => +v.toFixed(1), left = [], right = [];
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
