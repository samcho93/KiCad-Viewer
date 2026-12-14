// KiCad S-expression 파서 (KiCad 5~10 파일 공통)
export function parse(text) {
  const n = text.length;
  let i = 0;
  const stack = [];
  let cur = [];
  const root = cur;
  while (i < n) {
    const c = text.charCodeAt(i);
    if (c === 40) { const a = []; cur.push(a); stack.push(cur); cur = a; i++; }
    else if (c === 41) { cur = stack.pop() || root; i++; }
    else if (c === 34) {
      let j = i + 1, s = '', start = j;
      while (j < n) {
        const d = text.charCodeAt(j);
        if (d === 92) { const e = text[j + 1]; s += text.slice(start, j) + (e === 'n' ? '\n' : e); j += 2; start = j; continue; }
        if (d === 34) break;
        j++;
      }
      s += text.slice(start, j);
      cur.push(s);
      i = j + 1;
    }
    else if (c <= 32) i++;
    else {
      let j = i;
      while (j < n) { const d = text.charCodeAt(j); if (d <= 32 || d === 40 || d === 41 || d === 34) break; j++; }
      cur.push(text.slice(i, j));
      i = j;
    }
  }
  return root[0];
}
export function get(n, name) {
  if (!n) return null;
  for (let i = 1; i < n.length; i++) { const c = n[i]; if (Array.isArray(c) && c[0] === name) return c; }
  return null;
}
export function all(n, name) {
  const r = [];
  if (!n) return r;
  for (let i = 1; i < n.length; i++) { const c = n[i]; if (Array.isArray(c) && c[0] === name) r.push(c); }
  return r;
}
export const num = (v, d = 0) => { const x = parseFloat(v); return Number.isFinite(x) ? x : d; };
export function flag(n, name) {
  if (!n) return false;
  for (let i = 1; i < n.length; i++) {
    const c = n[i];
    if (c === name) return true;
    if (Array.isArray(c) && c[0] === name && c[1] !== 'no') return true;
  }
  return false;
}
export const hidden = n => flag(n, 'hide') || flag(get(n, 'effects'), 'hide');
export function effects(n, defSize = 1.27) {
  const e = get(n, 'effects');
  const f = get(e, 'font');
  const s = get(f, 'size');
  const size = s ? num(s[2] ?? s[1], defSize) : defSize;
  const just = {};
  const j = get(e, 'justify');
  if (j) for (let i = 1; i < j.length; i++) if (typeof j[i] === 'string') just[j[i]] = true;
  return { size: size || defSize, just, hide: flag(e, 'hide'), bold: flag(f, 'bold'), italic: flag(f, 'italic') };
}
export class Box {
  constructor() { this.x0 = Infinity; this.y0 = Infinity; this.x1 = -Infinity; this.y1 = -Infinity; }
  add(x, y, r = 0) {
    if (x - r < this.x0) this.x0 = x - r; if (y - r < this.y0) this.y0 = y - r;
    if (x + r > this.x1) this.x1 = x + r; if (y + r > this.y1) this.y1 = y + r;
  }
  addB(b) { this.add(b[0], b[1]); this.add(b[2], b[3]); }
  get ok() { return this.x0 <= this.x1; }
  arr() { return [this.x0, this.y0, this.x1, this.y1]; }
}
// 세 점을 지나는 호 (캔버스 arc 인자)
export function arc3(p1, p2, p3) {
  const [x1, y1] = p1, [x2, y2] = p2, [x3, y3] = p3;
  const d = 2 * (x1 * (y2 - y3) + x2 * (y3 - y1) + x3 * (y1 - y2));
  if (Math.abs(d) < 1e-9) return null;
  const s1 = x1 * x1 + y1 * y1, s2 = x2 * x2 + y2 * y2, s3 = x3 * x3 + y3 * y3;
  const cx = (s1 * (y2 - y3) + s2 * (y3 - y1) + s3 * (y1 - y2)) / d;
  const cy = (s1 * (x3 - x2) + s2 * (x1 - x3) + s3 * (x2 - x1)) / d;
  const r = Math.hypot(x1 - cx, y1 - cy);
  const a1 = Math.atan2(y1 - cy, x1 - cx), a2 = Math.atan2(y2 - cy, x2 - cx), a3 = Math.atan2(y3 - cy, x3 - cx);
  const T = 2 * Math.PI, m = v => ((v % T) + T) % T;
  return { cx, cy, r, a1, a3, acw: m(a2 - a1) > m(a3 - a1) };
}
