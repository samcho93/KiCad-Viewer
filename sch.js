// .kicad_sch (KiCad 6+) 파서
import { get, all, num, flag, hidden, effects, Box, arc3 } from './sexpr.js';

export const PAPER = {
  A5: [210, 148], A4: [297, 210], A3: [420, 297], A2: [594, 420], A1: [841, 594], A0: [1189, 841],
  A: [279.4, 215.9], B: [431.8, 279.4], C: [558.8, 431.8], D: [863.6, 558.8], E: [1117.6, 863.6],
};
const at3 = n => { const a = get(n, 'at'); return a ? [num(a[1]), num(a[2]), num(a[3])] : [0, 0, 0]; };

export function symTransform(inst) {
  const a = inst.rot * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  const mx = inst.mirror === 'x', my = inst.mirror === 'y';
  return (x, y) => {
    let X = x, Y = -y;
    if (mx) Y = -Y;
    if (my) X = -X;
    return [inst.x + X * c + Y * s, inst.y - X * s + Y * c];
  };
}

export function parseSCH(root) {
  const m = {
    kind: 'sch', paper: 'A4', wires: [], buses: [], junctions: [], labels: [], texts: [], noconn: [], busEntries: [],
    symbols: [], sheets: [], graphics: [], libs: new Map(), box: new Box(), stats: {},
  };
  const paper = get(root, 'paper');
  if (paper && PAPER[paper[1]]) { m.paper = paper[1]; m.size = PAPER[paper[1]]; } else m.size = PAPER.A4;
  // 라이브러리 심볼
  const libs = m.libs;
  for (const s of all(get(root, 'lib_symbols'), 'symbol')) {
    const e = { name: s[1], ext: get(s, 'extends')?.[1], units: [], pinNames: { offset: 0.508, hide: false }, pinNumbers: { hide: false } };
    const pn = get(s, 'pin_names');
    if (pn) { e.pinNames.offset = num(get(pn, 'offset')?.[1], 0.508); e.pinNames.hide = flag(pn, 'hide'); }
    const pnum = get(s, 'pin_numbers'); if (pnum) e.pinNumbers.hide = flag(pnum, 'hide');
    const own = [];
    for (const c of s) {
      if (!Array.isArray(c)) continue;
      if (c[0] === 'symbol') {
        const mm = /_(\d+)_(\d+)$/.exec(c[1]);
        e.units.push({ unit: mm ? +mm[1] : 0, style: mm ? +mm[2] : 0, items: c.slice(2).filter(Array.isArray) });
      } else if (/^(rectangle|polyline|circle|arc|bezier|pin|text)$/.test(c[0])) own.push(c);
    }
    if (own.length) e.units.push({ unit: 0, style: 0, items: own });
    libs.set(e.name, e);
  }
  const resolve = lib => { let l = lib, g = 0; while (l && !l.units.length && l.ext && g++ < 8) l = libs.get(l.ext) || libs.get((lib.name.split(':')[0] + ':' + l.ext)); return l || lib; };
  m.items = (lib, unit, style) => {
    const l = resolve(lib); if (!l) return [];
    const out = [];
    for (const u of l.units) if ((u.unit === 0 || u.unit === unit) && (u.style === 0 || u.style === style)) out.push(...u.items);
    return out;
  };
  m.libOf = inst => libs.get(inst.libId) || libs.get(inst.libName);
  m.pinCfg = lib => { const l = resolve(lib) === lib ? lib : lib; return { names: (libs.get(lib.name) || lib).pinNames, nums: (libs.get(lib.name) || lib).pinNumbers }; };

  const line = (arr, pts, w) => { for (const p of pts) m.box.add(p[0], p[1]); };
  for (const w of all(root, 'wire')) {
    const p = all(get(w, 'pts'), 'xy').map(q => [num(q[1]), num(q[2])]);
    if (p.length >= 2) { m.wires.push({ a: p[0], b: p[1], w: num(get(get(w, 'stroke'), 'width')?.[1]) }); line(0, p); }
  }
  for (const w of all(root, 'bus')) {
    const p = all(get(w, 'pts'), 'xy').map(q => [num(q[1]), num(q[2])]);
    if (p.length >= 2) { m.buses.push({ a: p[0], b: p[1] }); line(0, p); }
  }
  for (const j of all(root, 'junction')) { const [x, y] = at3(j); m.junctions.push({ x, y, d: num(get(j, 'diameter')?.[1]) }); m.box.add(x, y); }
  for (const j of all(root, 'no_connect')) { const [x, y] = at3(j); m.noconn.push({ x, y }); m.box.add(x, y); }
  for (const j of all(root, 'bus_entry')) { const [x, y] = at3(j); const s = get(j, 'size'); m.busEntries.push({ x, y, dx: num(s?.[1]), dy: num(s?.[2]) }); m.box.add(x, y); }
  for (const k of ['label', 'global_label', 'hierarchical_label', 'directive_label']) {
    for (const l of all(root, k)) {
      const [x, y, r] = at3(l); const e = effects(l);
      m.labels.push({ kind: k, txt: l[1], x, y, rot: ((r % 360) + 360) % 360, size: e.size, shape: get(l, 'shape')?.[1] || '' });
      m.box.add(x, y);
    }
  }
  for (const t of all(root, 'text')) {
    const [x, y, r] = at3(t); const e = effects(t);
    m.texts.push({ txt: t[1], x, y, rot: r, size: e.size, just: e.just }); m.box.add(x, y);
  }
  for (const g of root) if (Array.isArray(g) && /^(rectangle|polyline|circle|arc|bezier)$/.test(g[0])) {
    m.graphics.push(g);
    for (const p of all(get(g, 'pts'), 'xy')) m.box.add(num(p[1]), num(p[2]));
    for (const k of ['start', 'end', 'center']) if (get(g, k)) m.box.add(num(get(g, k)[1]), num(get(g, k)[2]));
  }
  // 심볼 인스턴스
  for (const s of all(root, 'symbol')) {
    const [x, y, r] = at3(s);
    const inst = {
      libId: get(s, 'lib_id')?.[1], libName: get(s, 'lib_name')?.[1], x, y, rot: ((r % 360) + 360) % 360,
      mirror: get(s, 'mirror')?.[1] || '', unit: num(get(s, 'unit')?.[1], 1),
      style: num((get(s, 'convert') || get(s, 'body_style'))?.[1], 1), props: [], propMap: {},
    };
    for (const p of all(s, 'property')) {
      const e = effects(p), a = at3(p);
      const pr = { name: p[1], val: p[2], x: a[0], y: a[1], rot: a[2], size: e.size, just: e.just, hide: hidden(p) };
      inst.props.push(pr); inst.propMap[p[1]] = p[2];
    }
    inst.lib = m.libOf(inst);
    // bbox
    const b = new Box();
    if (inst.lib) {
      const T = symTransform(inst);
      for (const it of m.items(inst.lib, inst.unit, inst.style)) {
        if (it[0] === 'pin') { const a = get(it, 'at'), L = num(get(it, 'length')?.[1]); const px = num(a[1]), py = num(a[2]), an = num(a[3]) * Math.PI / 180; const p0 = T(px, py), p1 = T(px + L * Math.cos(an), py + L * Math.sin(an)); b.add(p0[0], p0[1]); b.add(p1[0], p1[1]); }
        else { for (const p of all(get(it, 'pts'), 'xy')) { const q = T(num(p[1]), num(p[2])); b.add(q[0], q[1]); }
          for (const k of ['start', 'end', 'mid']) if (get(it, k)) { const q = T(num(get(it, k)[1]), num(get(it, k)[2])); b.add(q[0], q[1]); }
          if (get(it, 'center')) { const c = get(it, 'center'), r = num(get(it, 'radius')?.[1]); const q = T(num(c[1]), num(c[2])); b.add(q[0], q[1], r); } }
      }
    }
    if (!b.ok) b.add(x, y, 1);
    inst.box = b.arr();
    m.box.addB(inst.box);
    inst.ref = inst.propMap.Reference || ''; inst.value = inst.propMap.Value || '';
    m.symbols.push(inst);
  }
  // 하위 시트
  for (const s of all(root, 'sheet')) {
    const [x, y] = at3(s), sz = get(s, 'size');
    const sh = { x, y, w: num(sz?.[1]), h: num(sz?.[2]), name: '', file: '', pins: [], props: [] };
    for (const p of all(s, 'property')) {
      const k = p[1].replace(/\s/g, '').toLowerCase(); const e = effects(p), a = at3(p);
      if (k === 'sheetname') sh.name = p[2]; if (k === 'sheetfile') sh.file = p[2];
      sh.props.push({ k, val: p[2], x: a[0], y: a[1], rot: a[2], size: e.size, just: e.just, hide: hidden(p) });
    }
    for (const p of all(s, 'pin')) { const a = at3(p), e = effects(p); sh.pins.push({ name: p[1], io: p[2], x: a[0], y: a[1], rot: a[2], size: e.size }); }
    m.box.add(x, y); m.box.add(x + sh.w, y + sh.h);
    m.sheets.push(sh);
  }
  if (!m.box.ok) { m.box.add(0, 0); m.box.add(m.size[0], m.size[1]); }
  m.bbox = m.box.arr();
  m.parts = m.symbols.filter(s => s.ref && !s.ref.startsWith('#')).map(s => ({ ref: s.ref, value: s.value, sub: s.libId || '', x: (s.box[0] + s.box[2]) / 2, y: (s.box[1] + s.box[3]) / 2, box: s.box, inst: s }));
  m.stats = { symbols: m.parts.length, wires: m.wires.length, labels: m.labels.length, sheets: m.sheets.length };
  return m;
}

// 와이어 연결 그룹 (탭 시 네트 강조)
export function buildNets(m) {
  if (m.netGroup) return m.netGroup;
  const W = m.wires, n = W.length, par = Array.from({ length: n }, (_, i) => i);
  const find = i => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
  const uni = (a, b) => { a = find(a); b = find(b); if (a !== b) par[a] = b; };
  const eq = (p, q) => Math.abs(p[0] - q[0]) < 0.02 && Math.abs(p[1] - q[1]) < 0.02;
  const on = (p, w) => {
    const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1], L2 = dx * dx + dy * dy;
    if (L2 < 1e-9) return eq(p, w.a);
    const u = ((p[0] - w.a[0]) * dx + (p[1] - w.a[1]) * dy) / L2;
    if (u < -1e-6 || u > 1 + 1e-6) return false;
    return Math.hypot(p[0] - (w.a[0] + u * dx), p[1] - (w.a[1] + u * dy)) < 0.02;
  };
  const bucket = new Map(), key = p => Math.round(p[0] / 2.54) + ',' + Math.round(p[1] / 2.54);
  for (let i = 0; i < n; i++) for (const p of [W[i].a, W[i].b]) { const k = key(p); (bucket.get(k) || bucket.set(k, []).get(k)).push(i); }
  for (let i = 0; i < n; i++) {
    for (const p of [W[i].a, W[i].b]) for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const lst = bucket.get((Math.round(p[0] / 2.54) + dx) + ',' + (Math.round(p[1] / 2.54) + dy)); if (!lst) continue;
      for (const j of lst) if (j !== i && (eq(p, W[j].a) || eq(p, W[j].b))) uni(i, j);
    }
  }
  // 정션: 와이어 중간에 닿는 끝점/정션
  for (const j of m.junctions) { const p = [j.x, j.y]; const hit = []; for (let i = 0; i < n; i++) if (on(p, W[i])) hit.push(i); for (let k = 1; k < hit.length; k++) uni(hit[0], hit[k]); }
  // 같은 이름 라벨 묶기
  const byName = new Map();
  for (const l of m.labels) { const p = [l.x, l.y]; for (let i = 0; i < n; i++) if (on(p, W[i])) { const key2 = l.txt; if (byName.has(key2)) uni(byName.get(key2), i); else byName.set(key2, i); break; } }
  m.netGroup = W.map((_, i) => find(i));
  return m.netGroup;
}
