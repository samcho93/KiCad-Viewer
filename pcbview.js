// PCB 렌더링 + 히트 테스트
import { isCopper } from './pcb.js';

const LC = {
  'F.Cu': '#c83434', 'B.Cu': '#4d7fc4', 'F.SilkS': '#f2eda1', 'B.SilkS': '#e8b2a7', 'F.Paste': '#b4a29b', 'B.Paste': '#00c2c2',
  'F.Mask': '#d864d8', 'B.Mask': '#02c8c8', 'F.Fab': '#afafaf', 'B.Fab': '#585d84', 'F.CrtYd': '#ff26e2', 'B.CrtYd': '#26e9ff',
  'Edge.Cuts': '#d0d2cd', 'Dwgs.User': '#c2c2c2', 'Cmts.User': '#5990ff', 'Eco1.User': '#00c800', 'Eco2.User': '#c8c800',
  'Margin': '#ff7fe5', 'F.Adhes': '#840084', 'B.Adhes': '#3545a8',
};
const INNER = ['#7fc87f', '#ce7d2c', '#b5a02a', '#a05acc', '#2aa0b5', '#c85a8a'];
export function layerColor(n) {
  if (LC[n]) return LC[n];
  const m = /^In(\d+)\.Cu$/.exec(n);
  if (m) return INNER[(+m[1] - 1) % INNER.length];
  return '#9aa4b2';
}
export function layerPriority(n, flipped) {
  let name = n;
  if (flipped) name = n.replace(/^F\./, '#').replace(/^B\./, 'F.').replace(/^#/, 'B.');
  const m = /^In(\d+)\.Cu$/.exec(n);
  if (m) return flipped ? 20 - (+m[1]) * 0.1 : 10 + (+m[1]) * 0.1;
  const t = { 'B.Fab': 1, 'B.CrtYd': 2, 'B.Adhes': 3, 'B.Paste': 4, 'B.Mask': 5, 'B.SilkS': 8, 'B.Cu': 9, 'F.Cu': 20, 'F.SilkS': 24,
    'F.Mask': 21, 'F.Paste': 22, 'F.Adhes': 23, 'F.CrtYd': 25, 'F.Fab': 26, 'Dwgs.User': 40, 'Cmts.User': 41, 'Eco1.User': 42, 'Eco2.User': 43, 'Edge.Cuts': 50, 'Margin': 51 };
  return t[name] ?? 45;
}
export function defaultVis(m) {
  const s = new Set(['$vias', '$holes']);
  for (const n of m.byLayer.keys()) if (isCopper(n) || /SilkS$/.test(n) || n === 'Edge.Cuts') s.add(n);
  return s;
}
export function layerList(m) {
  return [...m.byLayer.keys()].filter(n => m.byLayer.get(n).length).sort((a, b) => layerPriority(b) - layerPriority(a));
}

function rr(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h - r); ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h); ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r); ctx.arcTo(x, y, x + r, y, r); ctx.closePath();
}
export function drawText(ctx, txt, x, y, size, rotDeg, just = {}, mirror = false) {
  ctx.save();
  ctx.translate(x, y); ctx.rotate(-rotDeg * Math.PI / 180);
  const k = size / 100; ctx.scale(mirror ? -k : k, k);
  ctx.font = '100px "Segoe UI", Roboto, "Noto Sans", sans-serif';
  const left = !!just.left, right = !!just.right;
  ctx.textAlign = mirror ? (left ? 'right' : right ? 'left' : 'center') : (left ? 'left' : right ? 'right' : 'center');
  const lines = String(txt).split('\n'), n = lines.length, lh = 125;
  let base = 'middle', y0 = -(n - 1) * lh / 2;
  if (just.top) { base = 'top'; y0 = 0; } else if (just.bottom) { base = 'bottom'; y0 = -(n - 1) * lh; }
  ctx.textBaseline = base;
  lines.forEach((l, i) => ctx.fillText(l, 0, y0 + i * lh));
  ctx.restore();
}

function padPath(ctx, p) {
  const w = p.w, h = p.h;
  ctx.beginPath();
  if (p.shape === 'circle') ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
  else if (p.shape === 'oval') rr(ctx, -w / 2, -h / 2, w, h, Math.min(w, h) / 2);
  else if (p.shape === 'roundrect') rr(ctx, -w / 2, -h / 2, w, h, p.rr * Math.min(w, h));
  else ctx.rect(-w / 2, -h / 2, w, h);
}

export function renderPCB(v) {
  const { ctx, model: m, vis, scale, flipped, sel } = v;
  const R = v.worldRect();
  const hit = b => !(b[2] < R[0] || b[0] > R[2] || b[3] < R[1] || b[1] > R[3]);
  const minW = 1 / scale;
  const order = [...m.byLayer.keys()].filter(n => vis.has(n)).sort((a, b) => layerPriority(a, flipped) - layerPriority(b, flipped));
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const selNet = sel?.net ?? null;
  const dimmed = it => selNet != null && isCopperItem(it) && it.net !== selNet;
  const isCopperItem = it => it.k === 'pad' || it.k === 'via' || it.track || it.zone;
  const showNum = scale > 14;
  for (const ln of order) {
    const col = layerColor(ln), cu = isCopper(ln);
    for (const it of m.byLayer.get(ln)) {
      if (!hit(it.b)) continue;
      const dim = dimmed(it);
      const on = selNet != null && it.net === selNet;
      const c = on ? '#ffffff' : col;
      ctx.globalAlpha = dim ? 0.12 : (cu ? (it.zone ? 0.45 : 0.88) : 0.95);
      ctx.strokeStyle = c; ctx.fillStyle = c;
      switch (it.k) {
        case 'l': ctx.lineWidth = Math.max(it.w, minW); ctx.beginPath(); ctx.moveTo(it.x1, it.y1); ctx.lineTo(it.x2, it.y2); ctx.stroke(); break;
        case 'a': ctx.lineWidth = Math.max(it.w, minW); ctx.beginPath(); ctx.arc(it.cx, it.cy, it.r, it.a1, it.a3, it.acw); ctx.stroke(); break;
        case 'c':
          ctx.lineWidth = Math.max(it.w, minW); ctx.beginPath(); ctx.arc(it.cx, it.cy, it.r, 0, Math.PI * 2);
          it.fill ? ctx.fill() : ctx.stroke(); break;
        case 'p': {
          ctx.beginPath(); const P = it.pts; ctx.moveTo(P[0][0], P[0][1]);
          for (let i = 1; i < P.length; i++) ctx.lineTo(P[i][0], P[i][1]);
          if (it.closed) ctx.closePath();
          if (it.fill) ctx.fill();
          if (!it.fill || it.w > 0) { ctx.lineWidth = Math.max(it.w, it.fill ? 0 : minW); if (ctx.lineWidth > 0) ctx.stroke(); }
          break;
        }
        case 't': if (it.size * scale > 2.5) { ctx.globalAlpha = dim ? 0.1 : 0.95; drawText(ctx, it.txt, it.x, it.y, it.size, it.rot, it.just, it.mirror); } break;
        case 'pad': {
          ctx.save(); ctx.translate(it.x, it.y); ctx.rotate(-it.rot * Math.PI / 180);
          padPath(ctx, it); ctx.fill();
          ctx.restore();
          for (const poly of it.prims) { ctx.beginPath(); poly.forEach((q, i) => i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])); ctx.closePath(); ctx.fill(); }
          break;
        }
      }
    }
  }
  // 패드 번호
  if (showNum) {
    ctx.globalAlpha = 0.9; ctx.fillStyle = '#ffffff';
    for (const p of m.pads) {
      if (!p.num || !hit(p.b)) continue;
      if (!p.layers.some(l => vis.has(l))) continue;
      const s = Math.min(p.w, p.h) * 0.62;
      if (s * scale < 5) continue;
      drawText(ctx, p.num, p.x, p.y, Math.min(s, 1.2), 0, {}, flipped && false);
    }
  }
  // 비아 + 홀
  ctx.globalAlpha = 1;
  if (vis.has('$vias')) for (const via of m.vias) {
    if (!hit(via.b)) continue;
    const dim = selNet != null && via.net !== selNet;
    ctx.globalAlpha = dim ? 0.15 : 0.95;
    ctx.fillStyle = selNet != null && via.net === selNet ? '#fff' : '#b9c0c9';
    ctx.beginPath(); ctx.arc(via.x, via.y, via.size / 2, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#0b0e14'; ctx.beginPath(); ctx.arc(via.x, via.y, via.drill / 2, 0, Math.PI * 2); ctx.fill();
  }
  if (vis.has('$holes')) {
    ctx.fillStyle = '#0b0e14';
    for (const p of m.pads) {
      if (!p.drill || !hit(p.b)) continue;
      const dim = selNet != null && p.net !== selNet;
      ctx.globalAlpha = dim ? 0.2 : 1;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(-p.rot * Math.PI / 180);
      const o = p.drill.off || [0, 0];
      ctx.beginPath(); rr(ctx, o[0] - p.drill.w / 2, o[1] - p.drill.h / 2, p.drill.w, p.drill.h, Math.min(p.drill.w, p.drill.h) / 2);
      ctx.fill(); ctx.restore();
    }
  }
  // 선택한 부품 강조
  ctx.globalAlpha = 1;
  if (sel?.fp) {
    const b = sel.fp.box.arr(), pad = 0.6;
    ctx.strokeStyle = '#ffd84a'; ctx.lineWidth = Math.max(2 / scale, 0.05);
    ctx.setLineDash([4 / scale, 3 / scale]);
    ctx.strokeRect(b[0] - pad, b[1] - pad, b[2] - b[0] + pad * 2, b[3] - b[1] + pad * 2);
    ctx.setLineDash([]);
  }
}

// 월드 좌표에서 히트 테스트: pad > via > track > footprint
export function hitPCB(v, wx, wy) {
  const { model: m, vis, scale } = v;
  const tol = 5 / scale;
  const padHit = p => {
    const a = p.rot * Math.PI / 180, dx = wx - p.x, dy = wy - p.y;
    const lx = dx * Math.cos(a) - dy * Math.sin(a), ly = dx * Math.sin(a) + dy * Math.cos(a);
    return Math.abs(lx) <= p.w / 2 + tol * 0.4 && Math.abs(ly) <= p.h / 2 + tol * 0.4;
  };
  for (const p of m.pads) if (p.layers.some(l => vis.has(l)) && padHit(p)) return { type: 'pad', pad: p, fp: p.fp, net: p.net };
  for (const via of m.vias) if (vis.has('$vias') && Math.hypot(wx - via.x, wy - via.y) <= via.size / 2 + tol * 0.4) return { type: 'via', via, net: via.net };
  for (const t of m.tracks) {
    if (!vis.has(t.layer)) continue;
    if (wx < t.b[0] - tol || wx > t.b[2] + tol || wy < t.b[1] - tol || wy > t.b[3] + tol) continue;
    if (t.k === 'l') {
      const dx = t.x2 - t.x1, dy = t.y2 - t.y1, L2 = dx * dx + dy * dy || 1e-9;
      let u = ((wx - t.x1) * dx + (wy - t.y1) * dy) / L2; u = Math.max(0, Math.min(1, u));
      if (Math.hypot(wx - (t.x1 + u * dx), wy - (t.y1 + u * dy)) <= t.w / 2 + tol * 0.4) return { type: 'track', track: t, net: t.net };
    } else if (Math.abs(Math.hypot(wx - t.cx, wy - t.cy) - t.r) <= t.w / 2 + tol * 0.4) return { type: 'track', track: t, net: t.net };
  }
  let best = null, ba = Infinity;
  for (const f of m.footprints) {
    const b = f.box.arr();
    if (wx >= b[0] && wx <= b[2] && wy >= b[1] && wy <= b[3]) { const a = (b[2] - b[0]) * (b[3] - b[1]); if (a < ba) { ba = a; best = f; } }
  }
  return best ? { type: 'fp', fp: best } : null;
}
