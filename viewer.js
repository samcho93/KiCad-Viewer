// 캔버스 뷰어: 팬/줌/핀치/탭 선택
import { renderPCB, hitPCB, defaultVis } from './pcbview.js';
import { renderSCH, hitSCH } from './schview.js';

export class Viewer {
  constructor(canvas, cb) {
    this.cv = canvas; this.ctx = canvas.getContext('2d'); this.cb = cb || {};
    this.model = null; this.cx = 0; this.cy = 0; this.scale = 1; this.flipped = false;
    this.vis = new Set(); this.sel = null; this.W = 1; this.H = 1; this.dpr = 1; this._raf = 0;
    this.ptrs = new Map(); this.down = null;
    const ro = new ResizeObserver(() => this.resize()); ro.observe(canvas.parentElement);
    canvas.addEventListener('pointerdown', e => this.onDown(e));
    canvas.addEventListener('pointermove', e => this.onMove(e));
    canvas.addEventListener('pointerup', e => this.onUp(e));
    canvas.addEventListener('pointercancel', e => { this.ptrs.delete(e.pointerId); this.down = null; });
    canvas.addEventListener('wheel', e => { e.preventDefault(); this.zoomAt(e.offsetX, e.offsetY, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015))); }, { passive: false });
    canvas.addEventListener('dblclick', e => this.zoomAt(e.offsetX, e.offsetY, 2));
    this.resize();
  }
  get sgn() { return this.flipped ? -1 : 1; }
  resize() {
    const p = this.cv.parentElement, r = p.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.W = Math.max(1, r.width); this.H = Math.max(1, r.height);
    this.cv.width = Math.round(this.W * this.dpr); this.cv.height = Math.round(this.H * this.dpr);
    this.cv.style.width = this.W + 'px'; this.cv.style.height = this.H + 'px';
    this.draw();
  }
  setModel(m) {
    this.model = m; this.flipped = false; this.sel = null;
    this.vis = m && m.kind === 'pcb' ? defaultVis(m) : new Set();
    this.fit();
  }
  fit() {
    const m = this.model; if (!m) return this.draw();
    const b = m.bbox, w = Math.max(b[2] - b[0], 1), h = Math.max(b[3] - b[1], 1);
    this.scale = Math.min(this.W / w, this.H / h) * 0.9;
    this.cx = (b[0] + b[2]) / 2; this.cy = (b[1] + b[3]) / 2;
    this.draw(); this.cb.onView && this.cb.onView(this);
  }
  zoomTo(box, minSize = 6) {
    const w = Math.max(box[2] - box[0], minSize), h = Math.max(box[3] - box[1], minSize);
    this.scale = Math.min(this.W / w, this.H / h) * 0.55;
    this.cx = (box[0] + box[2]) / 2; this.cy = (box[1] + box[3]) / 2;
    this.draw(); this.cb.onView && this.cb.onView(this);
  }
  flip() { this.flipped = !this.flipped; this.draw(); }
  w2s(x, y) { return [this.W / 2 + this.sgn * (x - this.cx) * this.scale, this.H / 2 + (y - this.cy) * this.scale]; }
  s2w(sx, sy) { return [this.cx + this.sgn * (sx - this.W / 2) / this.scale, this.cy + (sy - this.H / 2) / this.scale]; }
  worldRect() {
    const a = this.s2w(0, 0), b = this.s2w(this.W, this.H);
    return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
  }
  zoomAt(sx, sy, k) {
    const [wx, wy] = this.s2w(sx, sy);
    this.scale = Math.max(0.05, Math.min(this.scale * k, 20000));
    this.cx = wx - this.sgn * (sx - this.W / 2) / this.scale;
    this.cy = wy - (sy - this.H / 2) / this.scale;
    this.draw(); this.cb.onView && this.cb.onView(this);
  }
  onDown(e) {
    if (this.cb.onActivate) this.cb.onActivate();
    this.cv.setPointerCapture(e.pointerId);
    this.ptrs.set(e.pointerId, [e.offsetX, e.offsetY]);
    this.down = { x: e.offsetX, y: e.offsetY, t: performance.now(), moved: 0, n: this.ptrs.size };
  }
  onMove(e) {
    const prev = this.ptrs.get(e.pointerId);
    if (this.model && !prev && this.cb.onHover) { const [wx, wy] = this.s2w(e.offsetX, e.offsetY); this.cb.onHover(wx, wy); }
    if (!prev) return;
    const cur = [e.offsetX, e.offsetY];
    if (this.ptrs.size === 1) {
      const dx = cur[0] - prev[0], dy = cur[1] - prev[1];
      this.cx -= this.sgn * dx / this.scale; this.cy -= dy / this.scale;
      if (this.down) this.down.moved += Math.abs(dx) + Math.abs(dy);
      this.ptrs.set(e.pointerId, cur); this.draw();
      if (this.cb.onHover) { const [wx, wy] = this.s2w(cur[0], cur[1]); this.cb.onHover(wx, wy); }
    } else if (this.ptrs.size === 2) {
      const ids = [...this.ptrs.keys()], other = ids.find(i => i !== e.pointerId);
      const o = this.ptrs.get(other);
      const d0 = Math.hypot(prev[0] - o[0], prev[1] - o[1]), d1 = Math.hypot(cur[0] - o[0], cur[1] - o[1]);
      this.ptrs.set(e.pointerId, cur);
      if (this.down) this.down.moved += 100;
      if (d0 > 5) this.zoomAt((cur[0] + o[0]) / 2, (cur[1] + o[1]) / 2, d1 / d0);
    }
  }
  onUp(e) {
    const was = this.ptrs.has(e.pointerId);
    this.ptrs.delete(e.pointerId);
    const d = this.down;
    if (was && d && d.n === 1 && d.moved < 6 && performance.now() - d.t < 600) this.tap(e.offsetX, e.offsetY);
    if (!this.ptrs.size) this.down = null;
  }
  tap(sx, sy) {
    if (!this.model) return;
    const [wx, wy] = this.s2w(sx, sy);
    const h = this.model.kind === 'pcb' ? hitPCB(this, wx, wy) : hitSCH(this, wx, wy);
    this.select(h);
  }
  select(h, opts = {}) {
    if (!h) this.sel = null;
    else if (this.model.kind === 'pcb') this.sel = { hit: h, net: h.net ?? null, fp: h.fp || null };
    else this.sel = { hit: h, group: h.group ?? null, inst: h.inst || null };
    this.draw(); if (!opts.silent && this.cb.onSelect) this.cb.onSelect(h);
  }
  // 선택 항목이 화면 밖이거나 너무 작으면 이동/확대
  reveal(box) {
    const size = Math.max(box[2] - box[0], box[3] - box[1]) * this.scale;
    const r = this.worldRect(), cx = (box[0] + box[2]) / 2, cy = (box[1] + box[3]) / 2;
    const inside = cx > r[0] && cx < r[2] && cy > r[1] && cy < r[3];
    if (size < 60 || !inside) { if (size < 60) this.zoomTo(box, 14); else { this.cx = cx; this.cy = cy; this.draw(); } }
  }
  draw() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => { this._raf = 0; this._draw(); });
  }
  _draw() {
    const { ctx, dpr } = this;
    const m = this.model;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = m && m.kind === 'sch' ? '#d9d8d2' : '#0b0e14';
    ctx.fillRect(0, 0, this.cv.width, this.cv.height);
    if (!m) return;
    const s = this.scale * dpr, sg = this.sgn;
    ctx.setTransform(sg * s, 0, 0, s, dpr * (this.W / 2 - sg * this.cx * this.scale), dpr * (this.H / 2 - this.cy * this.scale));
    ctx.globalAlpha = 1;
    if (m.kind === 'pcb') renderPCB(this); else renderSCH(this);
    ctx.globalAlpha = 1;
  }
  toggleLayer(name, on) { on ? this.vis.add(name) : this.vis.delete(name); this.draw(); }
  setVis(set) { this.vis = set; this.draw(); }
}
