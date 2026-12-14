// 회로도 렌더링 + 히트 테스트
import { get, all, num, flag, hidden, effects, arc3 } from './sexpr.js';
import { symTransform, buildNets, PAPER } from './sch.js';
import { drawText } from './pcbview.js';

const C = {
  bg: '#f5f4ef', wire: '#008400', bus: '#000084', junc: '#008400', body: '#840000', fill: '#ffffc2', pin: '#840000',
  pinText: '#006464', ref: '#006464', label: '#0f0f0f', glabel: '#840000', hlabel: '#720e9a', note: '#0000c2', sheet: '#840084', nc: '#000084',
};

function strokeFill(ctx, it, T, scale, inst) {
  const st = get(it, 'stroke');
  let w = st ? num(get(st, 'width')?.[1]) : num(get(it, 'width')?.[1]);
  if (!w) w = 0.254;
  ctx.lineWidth = Math.max(w, 1 / scale);
  const ft = get(get(it, 'fill'), 'type')?.[1] || get(it, 'fill')?.[1];
  const hasFill = ft === 'background' || ft === 'outline' || ft === 'color';
  ctx.strokeStyle = C.body;
  if (ft === 'background') ctx.fillStyle = C.fill; else ctx.fillStyle = C.body;
  return hasFill;
}
function drawShape(ctx, it, T, scale) {
  const h = it[0];
  const fillIt = strokeFill(ctx, it, T, scale);
  ctx.beginPath();
  const pt = (x, y) => T(num(x), num(y));
  if (h === 'rectangle') {
    const s = get(it, 'start'), e = get(it, 'end');
    const p = [pt(s[1], s[2]), pt(e[1], s[2]), pt(e[1], e[2]), pt(s[1], e[2])];
    ctx.moveTo(...p[0]); for (let i = 1; i < 4; i++) ctx.lineTo(...p[i]); ctx.closePath();
  } else if (h === 'polyline') {
    const P = all(get(it, 'pts'), 'xy').map(q => pt(q[1], q[2]));
    P.forEach((q, i) => i ? ctx.lineTo(...q) : ctx.moveTo(...q));
    const closed = P.length > 2 && Math.abs(P[0][0] - P[P.length - 1][0]) < 1e-6 && Math.abs(P[0][1] - P[P.length - 1][1]) < 1e-6;
    if (closed) ctx.closePath();
  } else if (h === 'circle') {
    const c = get(it, 'center'), r = num(get(it, 'radius')?.[1]);
    const q = pt(c[1], c[2]); ctx.arc(q[0], q[1], r, 0, Math.PI * 2);
  } else if (h === 'arc') {
    const s = pt(...get(it, 'start').slice(1, 3)), mid = pt(...get(it, 'mid').slice(1, 3)), e = pt(...get(it, 'end').slice(1, 3));
    const A = arc3(s, mid, e);
    if (A) ctx.arc(A.cx, A.cy, A.r, A.a1, A.a3, A.acw); else { ctx.moveTo(...s); ctx.lineTo(...e); }
  } else if (h === 'bezier') {
    const P = all(get(it, 'pts'), 'xy').map(q => pt(q[1], q[2]));
    if (P.length === 4) { ctx.moveTo(...P[0]); ctx.bezierCurveTo(...P[1], ...P[2], ...P[3]); }
  }
  if (fillIt) ctx.fill();
  ctx.stroke();
}

function drawPin(ctx, pin, T, lib, scale, cfg) {
  if (flag(pin, 'hide')) return;
  const a = get(pin, 'at'), L = num(get(pin, 'length')?.[1]);
  const px = num(a[1]), py = num(a[2]), an = num(a[3]) * Math.PI / 180;
  const p0 = T(px, py), p1 = T(px + L * Math.cos(an), py + L * Math.sin(an));
  const ux = p1[0] - p0[0], uy = p1[1] - p0[1], len = Math.hypot(ux, uy) || 1, dx = ux / len, dy = uy / len;
  const style = pin[2];
  ctx.strokeStyle = C.pin; ctx.lineWidth = Math.max(0.15, 1 / scale); ctx.beginPath();
  if (style === 'inverted' || style === 'inverted_clock') {
    ctx.moveTo(...p0); ctx.lineTo(p1[0] - dx * 0.8, p1[1] - dy * 0.8); ctx.stroke();
    ctx.beginPath(); ctx.arc(p1[0] - dx * 0.4, p1[1] - dy * 0.4, 0.4, 0, Math.PI * 2); ctx.stroke();
  } else { ctx.moveTo(...p0); ctx.lineTo(...p1); ctx.stroke(); }
  const horiz = Math.abs(dx) > 0.5;
  const nameN = get(pin, 'name'), numN = get(pin, 'number');
  ctx.fillStyle = C.pinText;
  if (nameN && nameN[1] && nameN[1] !== '~' && !cfg.names.hide) {
    const sz = effects(nameN).size;
    if (sz * scale > 2.5) {
      const off = cfg.names.offset;
      const ax = p1[0] + dx * off, ay = p1[1] + dy * off;
      if (horiz) drawText(ctx, nameN[1], ax, ay, sz, 0, dx > 0 ? { left: true } : { right: true });
      else drawText(ctx, nameN[1], ax, ay, sz, 90, dy < 0 ? { left: true } : { right: true });
    }
  }
  if (numN && numN[1] && !cfg.nums.hide) {
    const sz = effects(numN).size;
    if (sz * scale > 2.5) {
      const mx = (p0[0] + p1[0]) / 2, my = (p0[1] + p1[1]) / 2;
      if (horiz) drawText(ctx, numN[1], mx, my - 0.25, sz * 0.9, 0, { bottom: true });
      else drawText(ctx, numN[1], mx - 0.25, my, sz * 0.9, 90, { bottom: true });
    }
  }
}

function labelBox(ctx, l, scale, col) {
  const ang = l.rot;
  const dir = ang === 0 ? [1, 0] : ang === 90 ? [0, -1] : ang === 180 ? [-1, 0] : [0, 1];
  const vertical = ang === 90 || ang === 270;
  const left = dir[0] > 0 || dir[1] < 0;
  const sz = l.size;
  if (l.kind === 'label') {
    const off = sz * 0.35;
    const x = vertical ? l.x - off : l.x, y = vertical ? l.y : l.y - off;
    ctx.fillStyle = col;
    if (sz * scale > 2) drawText(ctx, l.txt, x, y, sz, vertical ? 90 : 0, left ? { left: true, bottom: true } : { right: true, bottom: true });
    return;
  }
  ctx.font = '100px sans-serif';
  const tw = ctx.measureText(l.txt).width * sz / 100;
  const pad = sz * 0.5, h = sz * 1.3, L = tw + pad * 2 + sz * 0.4;
  ctx.save(); ctx.translate(l.x, l.y); ctx.rotate(-ang * Math.PI / 180);
  ctx.strokeStyle = col; ctx.lineWidth = Math.max(0.15, 1 / scale); ctx.beginPath();
  const tip = h / 2, shape = l.shape;
  if (l.kind === 'directive_label') { ctx.rect(0, -h / 2, L, h); }
  else if (shape === 'input') { ctx.moveTo(0, 0); ctx.lineTo(tip, -h / 2); ctx.lineTo(L, -h / 2); ctx.lineTo(L, h / 2); ctx.lineTo(tip, h / 2); ctx.closePath(); }
  else if (shape === 'output') { ctx.moveTo(0, -h / 2); ctx.lineTo(L - tip, -h / 2); ctx.lineTo(L, 0); ctx.lineTo(L - tip, h / 2); ctx.lineTo(0, h / 2); ctx.closePath(); }
  else if (shape === 'bidirectional') { ctx.moveTo(0, 0); ctx.lineTo(tip, -h / 2); ctx.lineTo(L - tip, -h / 2); ctx.lineTo(L, 0); ctx.lineTo(L - tip, h / 2); ctx.lineTo(tip, h / 2); ctx.closePath(); }
  else ctx.rect(0, -h / 2, L, h);
  ctx.stroke(); ctx.restore();
  const tx = l.x + dir[0] * (pad + (shape === 'input' || shape === 'bidirectional' ? tip * 0.6 : 0.1)), ty = l.y + dir[1] * (pad + (shape === 'input' || shape === 'bidirectional' ? tip * 0.6 : 0.1));
  ctx.fillStyle = col;
  if (sz * scale > 2) drawText(ctx, l.txt, tx, ty, sz, vertical ? 90 : 0, left ? { left: true } : { right: true });
}

export function renderSCH(v) {
  const { ctx, model: m, scale, sel } = v;
  const R = v.worldRect();
  const hit = b => !(b[2] < R[0] || b[0] > R[2] || b[3] < R[1] || b[1] > R[3]);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  // 용지
  ctx.fillStyle = '#fffffe'; ctx.fillRect(0, 0, m.size[0], m.size[1]);
  ctx.strokeStyle = '#c9c6bb'; ctx.lineWidth = Math.max(0.3, 1 / scale); ctx.strokeRect(0, 0, m.size[0], m.size[1]);
  const minW = 1 / scale;
  const groups = sel?.group != null ? buildNets(m) : null;
  // 그래픽
  for (const g of m.graphics) drawShape(ctx, g, (x, y) => [x, y], scale);
  // 버스
  ctx.strokeStyle = C.bus; ctx.lineWidth = Math.max(0.5, minW);
  for (const b of m.buses) { ctx.beginPath(); ctx.moveTo(...b.a); ctx.lineTo(...b.b); ctx.stroke(); }
  ctx.lineWidth = Math.max(0.254, minW);
  for (const e of m.busEntries) { ctx.beginPath(); ctx.moveTo(e.x, e.y); ctx.lineTo(e.x + e.dx, e.y + e.dy); ctx.stroke(); }
  // 와이어
  m.wires.forEach((w, i) => {
    const bx0 = Math.min(w.a[0], w.b[0]), by0 = Math.min(w.a[1], w.b[1]), bx1 = Math.max(w.a[0], w.b[0]), by1 = Math.max(w.a[1], w.b[1]);
    if (!hit([bx0, by0, bx1, by1])) return;
    const on = groups && groups[i] === sel.group;
    ctx.globalAlpha = groups && !on ? 0.35 : 1;
    ctx.strokeStyle = on ? '#ff6a00' : C.wire; ctx.lineWidth = Math.max(w.w || 0.152, minW) * (on ? 1.8 : 1);
    ctx.beginPath(); ctx.moveTo(...w.a); ctx.lineTo(...w.b); ctx.stroke();
  });
  ctx.globalAlpha = 1;
  ctx.fillStyle = C.junc;
  for (const j of m.junctions) { ctx.beginPath(); ctx.arc(j.x, j.y, (j.d || 1.0) / 2, 0, Math.PI * 2); ctx.fill(); }
  ctx.strokeStyle = C.nc; ctx.lineWidth = Math.max(0.15, minW);
  for (const n of m.noconn) { const s = 0.6; ctx.beginPath(); ctx.moveTo(n.x - s, n.y - s); ctx.lineTo(n.x + s, n.y + s); ctx.moveTo(n.x - s, n.y + s); ctx.lineTo(n.x + s, n.y - s); ctx.stroke(); }
  // 심볼
  for (const inst of m.symbols) {
    if (!hit(inst.box)) continue;
    const lib = inst.lib;
    if (lib) {
      const T = symTransform(inst), cfg = m.pinCfg(lib);
      const items = m.items(lib, inst.unit, inst.style);
      for (const it of items) if (it[0] !== 'pin' && it[0] !== 'text') drawShape(ctx, it, T, scale);
      for (const it of items) if (it[0] === 'pin') drawPin(ctx, it, T, lib, scale, cfg);
    } else {
      ctx.strokeStyle = '#c00'; ctx.lineWidth = minW * 2; ctx.strokeRect(inst.box[0], inst.box[1], inst.box[2] - inst.box[0], inst.box[3] - inst.box[1]);
    }
    for (const p of inst.props) {
      if (p.hide || !p.val || p.size * scale < 2.5) continue;
      if (p.name !== 'Reference' && p.name !== 'Value' && !/^Field/.test(p.name)) continue;
      ctx.fillStyle = C.ref;
      const ang = ((p.rot % 180) + 180) % 180;
      drawText(ctx, p.val, p.x, p.y, p.size, ang, p.just);
    }
  }
  // 시트
  for (const s of m.sheets) {
    ctx.strokeStyle = C.sheet; ctx.lineWidth = Math.max(0.15, minW); ctx.fillStyle = 'rgba(255,255,194,0.5)';
    ctx.fillRect(s.x, s.y, s.w, s.h); ctx.strokeRect(s.x, s.y, s.w, s.h);
    for (const p of s.props) {
      if (p.hide || p.size * scale < 2.5) continue;
      ctx.fillStyle = C.sheet;
      const txt = (p.k === 'sheetname' ? '시트: ' : '파일: ') + p.val;
      drawText(ctx, p.k === 'sheetname' ? p.val : 'File: ' + p.val, p.x, p.y, p.size, 0, p.k === 'sheetname' ? { left: true, bottom: true } : { left: true, top: true });
    }
    for (const p of s.pins) {
      ctx.fillStyle = C.sheet; ctx.fillRect(p.x - 0.5, p.y - 0.5, 1, 1);
      const left = Math.abs(p.x - s.x) < Math.abs(p.x - (s.x + s.w));
      if (p.size * scale > 2.5) drawText(ctx, p.name, p.x + (left ? 1.2 : -1.2), p.y, p.size, 0, left ? { left: true } : { right: true });
    }
  }
  // 라벨, 텍스트
  for (const l of m.labels) {
    if (l.x < R[0] - 40 || l.x > R[2] + 40 || l.y < R[1] - 40 || l.y > R[3] + 40) continue;
    labelBox(ctx, l, scale, l.kind === 'global_label' ? C.glabel : l.kind === 'hierarchical_label' ? C.hlabel : C.label);
  }
  ctx.fillStyle = C.note;
  for (const t of m.texts) if (t.size * scale > 2.5) drawText(ctx, t.txt, t.x, t.y, t.size, t.rot, { left: true, ...t.just });
  // 선택 강조
  if (sel?.inst) {
    const b = sel.inst.box, pad = 1;
    ctx.strokeStyle = '#ff6a00'; ctx.lineWidth = Math.max(2 / scale, 0.1); ctx.setLineDash([4 / scale, 3 / scale]);
    ctx.strokeRect(b[0] - pad, b[1] - pad, b[2] - b[0] + 2 * pad, b[3] - b[1] + 2 * pad); ctx.setLineDash([]);
  }
}

export function hitSCH(v, wx, wy) {
  const m = v.model, tol = 6 / v.scale;
  // 와이어
  for (let i = 0; i < m.wires.length; i++) {
    const w = m.wires[i], dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1], L2 = dx * dx + dy * dy || 1e-9;
    let u = ((wx - w.a[0]) * dx + (wy - w.a[1]) * dy) / L2; u = Math.max(0, Math.min(1, u));
    if (Math.hypot(wx - (w.a[0] + u * dx), wy - (w.a[1] + u * dy)) <= tol * 0.5 + 0.2) {
      const g = buildNets(m)[i];
      const names = [...new Set(m.labels.filter(l => m.wires.some((ww, k) => buildNets(m)[k] === g && onSeg([l.x, l.y], ww)) ).map(l => l.txt))];
      return { type: 'net', group: g, netNames: names };
    }
  }
  let best = null, ba = Infinity;
  for (const s of m.symbols) {
    const b = s.box;
    if (wx >= b[0] - 0.5 && wx <= b[2] + 0.5 && wy >= b[1] - 0.5 && wy <= b[3] + 0.5) { const a = (b[2] - b[0]) * (b[3] - b[1]); if (a < ba) { ba = a; best = s; } }
  }
  if (best) return { type: 'sym', inst: best };
  for (const s of m.sheets) if (wx >= s.x && wx <= s.x + s.w && wy >= s.y && wy <= s.y + s.h) return { type: 'sheet', sheet: s };
  for (const l of m.labels) if (Math.hypot(wx - l.x, wy - l.y) < tol + l.size * 2) return { type: 'label', label: l };
  return null;
}
function onSeg(p, w) {
  const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1], L2 = dx * dx + dy * dy || 1e-9;
  let u = ((p[0] - w.a[0]) * dx + (p[1] - w.a[1]) * dy) / L2; if (u < 0 || u > 1) return false;
  return Math.hypot(p[0] - (w.a[0] + u * dx), p[1] - (w.a[1] + u * dy)) < 0.05;
}
