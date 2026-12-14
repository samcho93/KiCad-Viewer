// .kicad_pcb / .kicad_mod 파서 → 그릴 수 있는 프리미티브 모델
import { get, all, num, flag, hidden, effects, Box, arc3 } from './sexpr.js';

export const isCopper = n => /\.Cu$/.test(n);
const TAU = Math.PI * 2;

function rotator(fx, fy, deg) {
  const r = deg * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  return (x, y) => [fx + x * c + y * s, fy - x * s + y * c];
}
const xy = (n, k) => { const c = get(n, k); return c ? [num(c[1]), num(c[2])] : [0, 0]; };
const strokeW = (n, d = 0.15) => {
  const w = get(n, 'width') || get(get(n, 'stroke'), 'width');
  return w ? num(w[1], d) : d;
};
const isFilled = n => { const f = get(n, 'fill'); return !!f && ['solid', 'yes', 'filled', 'outline'].includes(f[1]); };

export function parsePCB(root) {
  const single = root[0] === 'footprint' || root[0] === 'module';
  const m = {
    kind: 'pcb', layers: [], copper: [], byLayer: new Map(), footprints: [], pads: [], vias: [], tracks: [],
    nets: new Map(), edge: new Box(), all: new Box(), stats: {},
  };
  const L = get(root, 'layers');
  if (L) for (const e of L.slice(1)) if (Array.isArray(e)) { m.layers.push(e[1]); if (isCopper(e[1])) m.copper.push(e[1]); }
  if (!m.copper.length) m.copper.push('F.Cu', 'B.Cu');
  for (const n of all(root, 'net')) if (n.length >= 3) m.nets.set(n[1], n[2]);
  const netName = v => { if (v == null) return null; const nm = m.nets.has(v) ? m.nets.get(v) : v; return nm === '' ? null : nm; };
  const netOf = n => { const x = get(n, 'net'); if (!x) return null; return x.length >= 3 ? (x[2] || null) : netName(x[1]); };

  let curBox = null;
  const add = (layer, it, b) => {
    it.b = b; it.layer = layer;
    let a = m.byLayer.get(layer);
    if (!a) m.byLayer.set(layer, a = []);
    a.push(it);
    if (layer === 'Edge.Cuts') m.edge.addB(b);
    m.all.addB(b);
    if (curBox) curBox.addB(b);
  };
  const expandLayers = ls => {
    const out = [];
    for (const l of ls) {
      if (l === '*.Cu') out.push(...m.copper);
      else if (l === 'F&B.Cu') out.push('F.Cu', 'B.Cu');
      else if (isCopper(l)) out.push(l);
    }
    return [...new Set(out)];
  };

  function poly(layer, pts, w, fill, extra = {}) {
    const b = new Box();
    for (const p of pts) b.add(p[0], p[1], w / 2);
    add(layer, { k: 'p', pts, w, fill, ...extra }, b.arr());
  }

  function gfx(n, T) {
    const t = n[0].replace(/^(gr|fp)_/, '');
    const layer = get(n, 'layer')?.[1];
    if (!layer) return;
    const w = strokeW(n), net = netOf(n);
    const fill = isFilled(n);
    if (t === 'line') {
      const a = T(...xy(n, 'start')), b = T(...xy(n, 'end'));
      add(layer, { k: 'l', x1: a[0], y1: a[1], x2: b[0], y2: b[1], w, net },
        [Math.min(a[0], b[0]) - w / 2, Math.min(a[1], b[1]) - w / 2, Math.max(a[0], b[0]) + w / 2, Math.max(a[1], b[1]) + w / 2]);
    } else if (t === 'rect') {
      const [x1, y1] = xy(n, 'start'), [x2, y2] = xy(n, 'end');
      poly(layer, [T(x1, y1), T(x2, y1), T(x2, y2), T(x1, y2)], w, fill, { closed: true });
    } else if (t === 'circle') {
      const c = T(...xy(n, 'center')), e = xy(n, 'end'), c0 = xy(n, 'center');
      const r = Math.hypot(e[0] - c0[0], e[1] - c0[1]);
      add(layer, { k: 'c', cx: c[0], cy: c[1], r, w, fill }, [c[0] - r - w / 2, c[1] - r - w / 2, c[0] + r + w / 2, c[1] + r + w / 2]);
    } else if (t === 'arc') {
      let p1, p2, p3;
      if (get(n, 'mid')) { p1 = T(...xy(n, 'start')); p2 = T(...xy(n, 'mid')); p3 = T(...xy(n, 'end')); }
      else { // KiCad 5: start=중심, end=시작점, angle
        const c = xy(n, 'start'), e = xy(n, 'end'), ang = num(get(n, 'angle')?.[1]) * Math.PI / 180;
        const a0 = Math.atan2(e[1] - c[1], e[0] - c[0]), r = Math.hypot(e[0] - c[0], e[1] - c[1]);
        const pt = a => T(c[0] + r * Math.cos(a), c[1] + r * Math.sin(a));
        p1 = pt(a0); p2 = pt(a0 + ang / 2); p3 = pt(a0 + ang);
      }
      const A = arc3(p1, p2, p3);
      const b = new Box(); [p1, p2, p3].forEach(p => b.add(p[0], p[1], w / 2));
      if (A) { b.add(A.cx - A.r, A.cy - A.r); b.add(A.cx + A.r, A.cy + A.r); add(layer, { k: 'a', ...A, w }, b.arr()); }
      else add(layer, { k: 'l', x1: p1[0], y1: p1[1], x2: p3[0], y2: p3[1], w }, b.arr());
    } else if (t === 'poly' || t === 'curve') {
      const pts = all(get(n, 'pts'), 'xy').map(p => T(num(p[1]), num(p[2])));
      if (pts.length > 1) poly(layer, pts, w, fill && t === 'poly', { closed: t === 'poly' });
    }
  }

  function text(txt, at, T, layer, eff, ctx) {
    if (!layer || !txt) return;
    const [x, y] = T(num(at?.[1]), num(at?.[2]));
    let rot = num(at?.[3]);
    const e = effects(eff);
    const size = e.size;
    const mirror = !!e.just.mirror || /^B\./.test(layer);
    const len = Math.max(1, String(txt).length) * size * 0.65;
    add(layer, { k: 't', txt: String(txt), x, y, rot, size, just: e.just, mirror, ctx },
      [x - len, y - len, x + len, y + len]);
  }

  // ---- 푸트프린트 ----
  const fps = single ? [root] : [...all(root, 'footprint'), ...all(root, 'module')];
  for (const fp of fps) {
    const at = get(fp, 'at');
    const fx = at ? num(at[1]) : 0, fy = at ? num(at[2]) : 0, frot = at ? num(at[3]) : 0;
    const T = rotator(fx, fy, frot);
    const side = get(fp, 'layer')?.[1] || 'F.Cu';
    const rec = { ref: '', value: '', name: single ? (fp[1] || '') : (fp[1] || ''), x: fx, y: fy, rot: frot, side, pads: [], box: new Box() };
    let ref = '', value = '';
    for (const p of all(fp, 'property')) { if (p[1] === 'Reference') ref = p[2]; if (p[1] === 'Value') value = p[2]; }
    for (const t of all(fp, 'fp_text')) { if (t[1] === 'reference' && !ref) ref = t[2]; if (t[1] === 'value' && !value) value = t[2]; }
    rec.ref = ref; rec.value = value;
    curBox = rec.box;
    for (const c of fp) {
      if (!Array.isArray(c)) continue;
      const h = c[0];
      if (/^fp_(line|rect|circle|arc|poly|curve)$/.test(h)) gfx(c, T);
      else if (h === 'fp_text') {
        if (hidden(c)) continue;
        const sub = s => String(s).replace(/\$\{REFERENCE\}/g, ref).replace(/\$\{VALUE\}/g, value);
        text(sub(c[2]), get(c, 'at'), T, get(c, 'layer')?.[1], c, rec);
      } else if (h === 'property' && get(c, 'layer') && !hidden(c) && (c[1] === 'Reference' || c[1] === 'Value')) {
        if (c[2]) text(c[2], get(c, 'at'), T, get(c, 'layer')?.[1], c, rec);
      } else if (h === 'pad') parsePad(c, T, rec, side);
    }
    curBox = null;
    if (!rec.box.ok) rec.box.add(fx, fy, 1);
    m.footprints.push(rec);
  }

  function parsePad(c, T, rec, side) {
    const num_ = c[1], type = c[2], shape = c[3];
    const at = get(c, 'at'), sz = get(c, 'size');
    const [x, y] = T(num(at?.[1]), num(at?.[2]));
    const rot = num(at?.[3]);
    const w = num(sz?.[1], 1), h = num(sz?.[2] ?? sz?.[1], w);
    const dr = get(c, 'drill');
    let drill = null;
    if (dr) {
      const off = get(dr, 'offset');
      if (dr[1] === 'oval') drill = { w: num(dr[2]), h: num(dr[3]) };
      else if (!isNaN(parseFloat(dr[1]))) drill = { w: num(dr[1]), h: num(dr[1]) };
      if (drill && off) drill.off = [num(off[1]), num(off[2])];
    }
    const layers = expandLayers((get(c, 'layers') || []).slice(1));
    const pad = {
      k: 'pad', num: num_, type, shape, x, y, w, h, rot, drill, net: netOf(c), fp: rec,
      rr: num(get(c, 'roundrect_rratio')?.[1], 0.25), layers, prims: [],
    };
    if (shape === 'custom') {
      const pr = get(c, 'primitives');
      const a = (rot) * Math.PI / 180, cs = Math.cos(a), sn = Math.sin(a);
      const L2W = (px, py) => [x + px * cs + py * sn, y - px * sn + py * cs];
      if (pr) for (const g of pr.slice(1)) {
        if (!Array.isArray(g)) continue;
        if (g[0] === 'gr_poly') pad.prims.push(all(get(g, 'pts'), 'xy').map(p => L2W(num(p[1]), num(p[2]))));
      }
    }
    const ext = Math.max(w, h) * 0.75 + 0.1;
    const b = [x - ext, y - ext, x + ext, y + ext];
    rec.pads.push(pad); m.pads.push(pad);
    for (const l of layers) add(l, pad, b);
    // 같은 객체를 여러 레이어에 넣었으므로 layer 속성은 첫 값 유지
    pad.layer = layers[0] || side;
    pad.b = b;
    if (!layers.length) { m.all.addB(b); curBox && curBox.addB(b); }
  }

  // ---- 배선/비아/존/그래픽 ----
  if (!single) {
    for (const s of all(root, 'segment')) {
      const a = xy(s, 'start'), b = xy(s, 'end'), w = num(get(s, 'width')?.[1], 0.2), layer = get(s, 'layer')?.[1];
      if (!layer) continue;
      const it = { k: 'l', x1: a[0], y1: a[1], x2: b[0], y2: b[1], w, net: netOf(s), track: true };
      add(layer, it, [Math.min(a[0], b[0]) - w / 2, Math.min(a[1], b[1]) - w / 2, Math.max(a[0], b[0]) + w / 2, Math.max(a[1], b[1]) + w / 2]);
      m.tracks.push(it);
    }
    for (const s of all(root, 'arc')) {
      const w = num(get(s, 'width')?.[1], 0.2), layer = get(s, 'layer')?.[1];
      const p1 = xy(s, 'start'), p2 = xy(s, 'mid'), p3 = xy(s, 'end');
      const A = arc3(p1, p2, p3);
      if (!layer || !A) continue;
      const b = [A.cx - A.r - w, A.cy - A.r - w, A.cx + A.r + w, A.cy + A.r + w];
      const it = { k: 'a', ...A, w, net: netOf(s), track: true };
      add(layer, it, b); m.tracks.push(it);
    }
    for (const v of all(root, 'via')) {
      const [x, y] = xy(v, 'at');
      const size = num(get(v, 'size')?.[1], 0.8), drill = num(get(v, 'drill')?.[1], 0.4);
      const via = { k: 'via', x, y, size, drill, net: netOf(v) };
      via.b = [x - size / 2, y - size / 2, x + size / 2, y + size / 2];
      m.vias.push(via); m.all.addB(via.b);
    }
    for (const z of all(root, 'zone')) {
      const net = netOf(z) || (get(z, 'net_name')?.[1] || null);
      for (const f of all(z, 'filled_polygon')) {
        const layer = get(f, 'layer')?.[1] || get(z, 'layer')?.[1];
        const pts = all(get(f, 'pts'), 'xy').map(p => [num(p[1]), num(p[2])]);
        if (layer && pts.length > 2) poly(layer, pts, 0, true, { net, zone: true, closed: true });
      }
    }
    for (const g of root) if (Array.isArray(g) && /^gr_(line|rect|circle|arc|poly|curve)$/.test(g[0])) gfx(g, (x, y) => [x, y]);
    for (const g of all(root, 'gr_text')) {
      const layer = get(g, 'layer')?.[1];
      text(g[1], get(g, 'at'), (x, y) => [x, y], layer, g, null);
    }
  }
  m.bbox = (m.edge.ok ? m.edge : m.all).arr();
  m.stats = { footprints: m.footprints.length, pads: m.pads.length, vias: m.vias.length, tracks: m.tracks.length, nets: m.nets.size };
  m.parts = m.footprints.map(f => ({ ref: f.ref, value: f.value, sub: f.name, x: f.x, y: f.y, box: f.box.arr(), side: f.side }));
  return m;
}
