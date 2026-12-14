import { parse } from './sexpr.js';
import { parsePCB } from './pcb.js';
import { parseSCH } from './sch.js';
import { Viewer } from './viewer.js';
import { layerList, layerColor } from './pcbview.js';
import { isCopper } from './pcb.js';

const $ = id => document.getElementById(id);
const files = new Map();      // key -> {key,name,kind:'pcb'|'sch'|'pro',model}
let projects = [];            // 회로도+PCB 쌍
let split = false, curProj = null, active = null;

const base = k => k.split(/[\\/]/).pop();
const stemOf = k => base(k).replace(/\.kicad_(pro|sch|pcb|mod)$/i, '');
const extOk = n => /\.(kicad_pro|kicad_sch|kicad_pcb|kicad_mod)$/i.test(n) && !/^(~|_autosave)/.test(n);

// ---------- 토스트 ----------
let tt;
function toast(msg, ms = 2600) { const t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), ms); }

// ---------- 뷰어 두 개 (A: 기본/회로도, B: PCB) ----------
const cb = get => ({
  onHover(x, y) { $('hud').textContent = `X ${x.toFixed(2)}  Y ${y.toFixed(2)} mm`; },
  onView(v) { $('zoom').textContent = Math.round(v.scale * 100) / 100 + ' px/mm'; },
  onActivate() { const v = get(); if (v.file && v !== active) setActive(v); },
  onSelect(h) { onSel(get(), h); },
});
const vA = new Viewer($('cvA'), cb(() => vA));
const vB = new Viewer($('cvB'), cb(() => vB));

// ---------- IndexedDB ----------
const idb = () => new Promise((res, rej) => { const r = indexedDB.open('kicad-viewer', 1); r.onupgradeneeded = () => r.result.createObjectStore('files'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
async function idbPut(k, v) { try { const db = await idb(); db.transaction('files', 'readwrite').objectStore('files').put(v, k); } catch { } }
async function idbDel(k) { try { const db = await idb(); db.transaction('files', 'readwrite').objectStore('files').delete(k); } catch { } }
async function idbAll() {
  try {
    const db = await idb();
    return await new Promise(res => {
      const out = [], q = db.transaction('files').objectStore('files').openCursor();
      q.onsuccess = () => { const c = q.result; if (c) { out.push([c.key, c.value]); c.continue(); } else res(out); };
      q.onerror = () => res(out);
    });
  } catch { return []; }
}

// ---------- 파일 로딩 ----------
const tick = () => new Promise(r => setTimeout(r, 16));
async function loadText(key, text, persist = true) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  if (/\.kicad_pro$/i.test(key)) {
    JSON.parse(text);
    files.set(key, { key, name: base(key), kind: 'pro', model: null });
  } else {
    const root = parse(text);
    if (!root) throw new Error('KiCad 파일이 아닙니다');
    const h = root[0];
    let model;
    if (h === 'kicad_pcb' || h === 'footprint' || h === 'module') model = parsePCB(root);
    else if (h === 'kicad_sch') model = parseSCH(root);
    else throw new Error('지원하지 않는 형식: ' + h + ' (KiCad 6 이상만 지원)');
    files.set(key, { key, name: base(key), kind: model.kind, model });
  }
  if (persist && text.length < 30e6) idbPut(key, text);
  return key;
}

// entries: [{file, key}]
async function addEntries(list) {
  const loaded = [];
  let n = 0;
  for (const { file, key } of list) {
    try {
      toast(`불러오는 중… (${++n}/${list.length}) ${base(key)}`, 8000); await tick();
      loaded.push(await loadText(key, await file.text()));
    } catch (e) { toast(`${base(key)}: ${e.message}`, 4500); console.error(e); }
  }
  $('toast').classList.remove('on');
  if (!loaded.length) return;
  deriveProjects(); refreshFileList();
  autoOpen(loaded);
}
function autoOpen(loaded) {
  const pro = loaded.find(k => files.get(k)?.kind === 'pro');
  let p = null;
  if (pro) p = projects.find(x => x.stem.toLowerCase() === stemOf(pro).toLowerCase());
  if (!p && loaded.length >= 2) p = projects.find(x => loaded.includes(x.pcb.key) && loaded.includes(x.sch.key));
  if (p) return openProject(p.stem);
  const first = loaded.find(k => files.get(k).kind !== 'pro');
  if (first) openFile(first); else toast('프로젝트 폴더의 .kicad_sch / .kicad_pcb도 함께 선택해 주세요');
}

// 폴더 읽기
const SKIP_DIR = /(-backups|\.git|\.history|fp-info-cache|3dmodels|node_modules|__MACOSX)$|^_autosave|^\./i;
async function readDir(dh, prefix = '', out = [], depth = 0) {
  for await (const [name, h] of dh.entries()) {
    if (out.length >= 300) break;
    if (h.kind === 'directory') { if (depth < 4 && !SKIP_DIR.test(name)) await readDir(h, prefix + name + '/', out, depth + 1); }
    else if (extOk(name)) out.push({ file: await h.getFile(), key: prefix + name });
  }
  return out;
}
async function openFolder() {
  if (window.showDirectoryPicker) {
    try {
      const dh = await showDirectoryPicker({ mode: 'read' });
      toast('폴더 읽는 중…', 8000);
      const list = await readDir(dh);
      if (!list.length) return toast('이 폴더에서 KiCad 파일을 찾지 못했어요');
      return addEntries(list);
    } catch (e) { if (e.name === 'AbortError') return; console.warn(e); }
  }
  $('fileDir').click();
}

// ---------- 프로젝트 ----------
function findByBase(b) { b = b.toLowerCase(); for (const f of files.values()) if (f.kind !== 'pro' && base(f.key).toLowerCase() === b) return f; return null; }
function collectSheets(root) {
  const out = [], seen = new Set();
  const walk = f => { if (seen.has(f.key)) return; seen.add(f.key); out.push(f); for (const s of f.model.sheets) { const t = findByBase(base(s.file || '')); if (t && t.kind === 'sch') walk(t); } };
  walk(root); return out;
}
function deriveProjects() {
  const m = new Map();
  const ent = s => { const k = s.toLowerCase(); if (!m.has(k)) m.set(k, { stem: s, pro: null, pcb: null, sch: null }); return m.get(k); };
  for (const f of files.values()) {
    const p = ent(stemOf(f.key));
    if (f.kind === 'pro') p.pro = f;
    else if (f.kind === 'pcb' && /\.kicad_pcb$/i.test(f.key)) p.pcb = p.pcb || f;
    else if (f.kind === 'sch') p.sch = p.sch || f;
  }
  let list = [...m.values()].filter(p => p.pcb && p.sch);
  if (!list.length) { // 이름이 다른 경우: 최상위 시트 1개 + PCB 1개
    const pcbs = [...files.values()].filter(f => f.kind === 'pcb' && /\.kicad_pcb$/i.test(f.key));
    const sch = [...files.values()].filter(f => f.kind === 'sch');
    const ref = new Set(); sch.forEach(f => f.model.sheets.forEach(s => ref.add(base(s.file || '').toLowerCase())));
    const tops = sch.filter(f => !ref.has(base(f.key).toLowerCase()));
    if (pcbs.length && tops.length) list = [{ stem: stemOf(pcbs[0].key), pro: null, pcb: pcbs[0], sch: tops[0] }];
  }
  projects = list;
  $('btnSplit').hidden = !projects.length;
}

// ---------- 화면 배치 ----------
function setSplit(on) {
  split = on; $('views').classList.toggle('split', on);
  if (!on) { vB.file = null; vB.setModel(null); curProj = null; }
  vA.resize(); vB.resize();
  $('btnSplit').classList.toggle('on', on);
}
function show(v, f) {
  v.file = f; v.setModel(f.model);
  $('tag' + (v === vA ? 'A' : 'B')).textContent = (f.kind === 'pcb' ? 'PCB' : '회로도') + ' · ' + f.name;
}
function openFile(key) {
  const f = files.get(key); if (!f || f.kind === 'pro') return;
  $('empty').hidden = true; setSplit(false); show(vA, f);
  setActive(vA, true); showInfo(null, f.model); syncSel();
  localStorage.setItem('kv-last', 'f:' + key); document.title = f.name + ' – KiCad 뷰어';
}
function openProject(stem) {
  const p = projects.find(x => x.stem === stem); if (!p) return;
  $('empty').hidden = true;
  setSplit(true); curProj = p; p.schFiles = collectSheets(p.sch);
  show(vA, p.sch); show(vB, p.pcb);
  setActive(vA, true); showInfo(null, p.sch.model); syncSel();
  localStorage.setItem('kv-last', 'p:' + stem); document.title = p.stem + ' – KiCad 뷰어';
}
function openSheet(key) {
  const f = files.get(key); if (!f) return;
  if (!split) return openFile(key);
  show(vA, f); setActive(vA, true); syncSel();
}
function setActive(v, force) {
  if (!v.file) return;
  const changed = active !== v || force;
  active = v;
  $('vpA').classList.toggle('act', v === vA); $('vpB').classList.toggle('act', v === vB);
  $('btnFlip').hidden = v.file.kind !== 'pcb'; syncFlip();
  const s = v.model.stats;
  $('stats').textContent = v.file.kind === 'pcb' ? `부품 ${s.footprints} · 패드 ${s.pads} · 비아 ${s.vias} · 트랙 ${s.tracks}` : `부품 ${s.symbols} · 와이어 ${s.wires} · 라벨 ${s.labels}`;
  if (changed) buildPanels();
}
function syncFlip() { $('btnFlip').classList.toggle('on', !!active?.flipped); $('flipHint').textContent = active?.flipped ? '뒷면 보기' : '앞면 보기'; }

// ---------- 연동 (크로스 프로빙) ----------
function crossProbe(v, h) {
  if (!split || !curProj) return;
  if (v === vB) {
    const ref = h.fp?.ref; if (!ref) return;
    const order = [vA.file, ...curProj.schFiles.filter(f => f !== vA.file)];
    for (const f of order) {
      const p = f.model.parts.find(q => q.ref === ref);
      if (!p) continue;
      if (f !== vA.file) show(vA, f);
      vA.reveal(p.box); vA.select({ type: 'sym', inst: p.inst }, { silent: true });
      return;
    }
    toast(`${ref}: 회로도에서 찾지 못했어요`);
  } else if (h.type === 'sym') {
    const ref = h.inst.ref; if (!ref || ref.startsWith('#')) return;
    const fp = vB.model.footprints.find(f => f.ref === ref);
    if (!fp) return toast(`${ref}: PCB에서 찾지 못했어요`);
    vB.reveal(fp.box.arr()); vB.select({ type: 'fp', fp }, { silent: true });
  }
}
function onSel(v, h) {
  if (v !== active) setActive(v);
  showInfo(h, v.model);
  if (h) crossProbe(v, h);
}

// ---------- 파일 목록 ----------
function refreshFileList() {
  const sel = $('fileSel'); sel.innerHTML = '';
  const add = (v, t) => { const o = document.createElement('option'); o.value = v; o.textContent = t; sel.appendChild(o); };
  for (const p of projects) add('p:' + p.stem, `📁 ${p.stem}  (회로도+PCB)`);
  for (const f of files.values()) if (f.kind !== 'pro') add('f:' + f.key, (f.kind === 'pcb' ? '🟥 ' : '📄 ') + f.key);
  syncSel();
  $('fileWrap').hidden = !sel.options.length;
}
function syncSel() {
  if (!active?.file) return;
  const v = split && curProj ? 'p:' + curProj.stem : 'f:' + active.file.key;
  if ([...$('fileSel').options].some(o => o.value === v)) $('fileSel').value = v;
}
$('fileSel').onchange = e => { const v = e.target.value; v.startsWith('p:') ? openProject(v.slice(2)) : openFile(v.slice(2)); };
$('btnRemove').onclick = () => {
  if (!active?.file) return;
  const keys = split && curProj ? [curProj.pcb.key, curProj.sch.key, ...(curProj.schFiles || []).map(f => f.key), ...(curProj.pro ? [curProj.pro.key] : [])] : [active.file.key];
  for (const k of new Set(keys)) { files.delete(k); idbDel(k); }
  active = null; deriveProjects(); refreshFileList();
  setSplit(false); vA.file = null; vA.setModel(null);
  const nk = [...files.values()].find(f => f.kind !== 'pro');
  if (nk) openFile(nk.key); else { $('empty').hidden = false; $('btnFlip').hidden = true; $('stats').textContent = ''; $('fileWrap').hidden = true; document.title = 'KiCad 뷰어'; }
};
$('btnSplit').onclick = () => {
  if (split) return openFile(active.file.key === vB.file?.key ? vB.file.key : (vA.file?.key));
  const cur = active?.file ? stemOf(active.file.key).toLowerCase() : '';
  const p = projects.find(x => x.stem.toLowerCase() === cur) || projects[0];
  if (p) openProject(p.stem);
};

// ---------- 패널 ----------
function buildPanels() {
  const v = active, m = v.model;
  const lw = $('layers'); lw.innerHTML = '';
  if (m.kind === 'pcb') {
    const mk = (key, label, color) => {
      const row = document.createElement('label'); row.className = 'lrow';
      const c = document.createElement('input'); c.type = 'checkbox'; c.checked = v.vis.has(key); c.dataset.key = key;
      c.onchange = () => v.toggleLayer(key, c.checked);
      const sw = document.createElement('i'); sw.style.background = color;
      const sp = document.createElement('span'); sp.textContent = label;
      row.append(c, sw, sp); lw.appendChild(row);
    };
    for (const n of layerList(m)) mk(n, n, layerColor(n));
    mk('$vias', '비아', '#b9c0c9'); mk('$holes', '홀', '#444');
    $('layerBtns').hidden = false;
  } else {
    lw.innerHTML = '<p class="muted">회로도는 레이어 구분이 없어요.<br>와이어를 탭하면 같은 네트가 주황색으로 강조돼요.<br>레이어 설정은 PCB 화면을 탭한 뒤 열어보세요.</p>';
    $('layerBtns').hidden = true;
  }
  renderParts(''); $('q').value = '';
}
function syncChecks() { $('layers').querySelectorAll('input').forEach(c => c.checked = active.vis.has(c.dataset.key)); }
function setPreset(kind) {
  const m = active?.model; if (!m || m.kind !== 'pcb') return;
  const s = new Set(['$vias', '$holes']);
  for (const n of m.byLayer.keys()) {
    const front = /^F\./.test(n), back = /^B\./.test(n);
    if (n === 'Edge.Cuts') s.add(n);
    else if (kind === 'all') s.add(n);
    else if (kind === 'front' && front && !/Fab|CrtYd/.test(n)) s.add(n);
    else if (kind === 'back' && back && !/Fab|CrtYd/.test(n)) s.add(n);
    else if (kind === 'default' && (isCopper(n) || /SilkS$/.test(n))) s.add(n);
  }
  active.setVis(s); syncChecks();
}
function renderParts(filter) {
  const list = $('parts'); list.innerHTML = '';
  const m = active?.model; if (!m) return;
  const q = filter.trim().toLowerCase();
  const arr = m.parts.filter(p => !q || (p.ref + ' ' + p.value + ' ' + p.sub).toLowerCase().includes(q)).sort((a, b) => a.ref.localeCompare(b.ref, undefined, { numeric: true }));
  $('partCount').textContent = arr.length + '개';
  const frag = document.createDocumentFragment();
  for (const p of arr.slice(0, 600)) {
    const li = document.createElement('button'); li.className = 'part';
    li.innerHTML = '<b></b><span></span><em></em>';
    li.children[0].textContent = p.ref || '?'; li.children[1].textContent = p.value; li.children[2].textContent = (p.sub || '').split(':').pop();
    li.onclick = () => focusPart(p);
    frag.appendChild(li);
  }
  list.appendChild(frag);
  if (arr.length > 600) { const d = document.createElement('p'); d.className = 'muted'; d.textContent = '… 검색어로 좁혀보세요'; list.appendChild(d); }
}
function focusPart(p) {
  const v = active, m = v.model;
  v.zoomTo(p.box);
  if (m.kind === 'pcb') { const fp = m.footprints.find(f => f.ref === p.ref && f.x === p.x && f.y === p.y); v.select(fp ? { type: 'fp', fp } : null); }
  else v.select({ type: 'sym', inst: p.inst });
  if (matchMedia('(max-width: 800px)').matches) closePanel();
}

// ---------- 정보 ----------
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const row = (k, v) => `<div class="kv"><span>${esc(k)}</span><b>${esc(v)}</b></div>`;
function summary(h, m) {
  if (m.kind === 'pcb') {
    if (h.type === 'pad') return `${h.fp.ref} · 패드 ${h.pad.num || '-'} · ${h.pad.net || '네트 없음'}`;
    if (h.type === 'via') return `비아 · ${h.via.net || '네트 없음'}`;
    if (h.type === 'track') return `트랙 · ${h.track.net || '네트 없음'} · ${h.track.layer}`;
    return `${h.fp.ref} · ${h.fp.value}`;
  }
  if (h.type === 'sym') return `${h.inst.ref} · ${h.inst.value}`;
  if (h.type === 'net') return '와이어 · ' + (h.netNames.length ? h.netNames.join(', ') : '라벨 없음');
  if (h.type === 'sheet') return '하위 시트 · ' + h.sheet.name;
  return h.label?.txt || '';
}
function showInfo(h, m) {
  const chip = $('chip'), box = $('info');
  if (!h || !m) { chip.hidden = true; box.innerHTML = '<p class="muted">화면의 부품, 패드, 배선을 탭하면 정보가 여기에 나와요.</p>'; $('tabInfoDot').hidden = true; return; }
  let html = '';
  let linked = '';
  if (m.kind === 'pcb') {
    if (h.type === 'pad') {
      html += row('부품', h.fp.ref) + row('값', h.fp.value) + row('패드', h.pad.num || '-') + row('네트', h.pad.net || '(없음)') + row('종류', h.pad.type + ' / ' + h.pad.shape) + row('크기', h.pad.w + ' × ' + h.pad.h + ' mm');
      if (h.pad.drill) html += row('드릴', h.pad.drill.w + ' mm');
    } else if (h.type === 'via') html += row('종류', '비아') + row('네트', h.via.net || '(없음)') + row('크기', h.via.size + ' mm') + row('드릴', h.via.drill + ' mm');
    else if (h.type === 'track') html += row('종류', '트랙') + row('네트', h.track.net || '(없음)') + row('레이어', h.track.layer) + row('폭', h.track.w + ' mm');
    else if (h.type === 'fp') html += row('부품', h.fp.ref) + row('값', h.fp.value) + row('풋프린트', h.fp.name) + row('면', h.fp.side) + row('위치', h.fp.x.toFixed(2) + ', ' + h.fp.y.toFixed(2)) + row('회전', h.fp.rot + '°');
    if (h.net) html += `<p class="hint">네트 <b>${esc(h.net)}</b> 강조 중 — 빈 곳을 탭하면 해제돼요.</p>`;
  } else {
    if (h.type === 'sym') { const s = h.inst; html += row('부품', s.ref) + row('값', s.value) + row('심볼', s.libId || '') + row('풋프린트', s.propMap.Footprint || '-') + row('회전', s.rot + '°'); if (s.propMap.Datasheet && s.propMap.Datasheet !== '~') html += row('데이터시트', s.propMap.Datasheet); }
    else if (h.type === 'net') html += row('종류', '와이어') + row('라벨', h.netNames.length ? h.netNames.join(', ') : '(라벨 없음)') + '<p class="hint">같은 네트를 주황색으로 강조했어요.</p>';
    else if (h.type === 'sheet') {
      html += row('하위 시트', h.sheet.name) + row('파일', h.sheet.file);
      const t = findByBase(base(h.sheet.file || ''));
      html += t ? '<button class="btn wide" id="openSub">이 시트 열기</button>' : `<p class="hint">이 시트 파일(${esc(h.sheet.file)})도 함께 열어두면 바로 이동할 수 있어요.</p>`;
      setTimeout(() => { const b = $('openSub'); if (b) b.onclick = () => openSheet(t.key); }, 0);
    } else if (h.type === 'label') html += row('라벨', h.label.txt) + row('종류', h.label.kind);
  }
  box.innerHTML = html;
  chip.textContent = summary(h, m); chip.hidden = false; $('tabInfoDot').hidden = false;
  if (!matchMedia('(max-width: 800px)').matches) tab('info');
}
$('chip').onclick = () => openPanel('info');

// ---------- 패널 UI ----------
function tab(name) {
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.t === name));
  document.querySelectorAll('.pane').forEach(p => p.hidden = p.id !== 'pane-' + name);
}
function openPanel(name) { $('panel').classList.add('open'); document.body.classList.add('panel-open'); if (name) tab(name); setTimeout(() => { vA.resize(); vB.resize(); }, 260); }
function closePanel() { $('panel').classList.remove('open'); document.body.classList.remove('panel-open'); setTimeout(() => { vA.resize(); vB.resize(); }, 260); }
document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => tab(b.dataset.t));
$('btnPanel').onclick = () => $('panel').classList.contains('open') ? closePanel() : openPanel('layers');
$('btnClose').onclick = closePanel;
$('q').oninput = e => renderParts(e.target.value);
$('btnAll').onclick = () => setPreset('all'); $('btnFront').onclick = () => setPreset('front');
$('btnBack').onclick = () => setPreset('back'); $('btnDef').onclick = () => setPreset('default');
$('btnFit').onclick = () => { vA.fit(); if (split) vB.fit(); };
$('btnFlip').onclick = () => { if (active?.file?.kind === 'pcb') { active.flip(); syncFlip(); } };
$('btnZoomIn').onclick = () => active && active.zoomAt(active.W / 2, active.H / 2, 1.6);
$('btnZoomOut').onclick = () => active && active.zoomAt(active.W / 2, active.H / 2, 1 / 1.6);

// ---------- 열기 / 드롭 ----------
$('btnOpen').onclick = () => $('fileIn').click(); $('btnOpen2').onclick = () => $('fileIn').click();
$('btnDir').onclick = openFolder; $('btnDir2').onclick = openFolder;
$('fileIn').onchange = async e => { await addEntries([...e.target.files].filter(f => extOk(f.name)).map(f => ({ file: f, key: f.name }))); e.target.value = ''; };
$('fileDir').onchange = async e => {
  const fs = [...e.target.files].filter(f => extOk(f.name));
  const list = [];
  for (const f of fs) {
    const rel = (f.webkitRelativePath || f.name).split('/'); rel.shift();
    if (rel.slice(0, -1).some(d => SKIP_DIR.test(d))) continue;
    list.push({ file: f, key: rel.join('/') || f.name });
  }
  e.target.value = '';
  if (!list.length) return toast('이 폴더에서 KiCad 파일을 찾지 못했어요');
  addEntries(list);
};
addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('drag'); });
addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('drag'); });
addEventListener('drop', async e => {
  e.preventDefault(); document.body.classList.remove('drag');
  const items = [...(e.dataTransfer?.items || [])];
  const list = [];
  const walk = async (en, prefix = '') => {
    if (en.isFile) { const f = await new Promise(r => en.file(r)); if (extOk(f.name)) list.push({ file: f, key: prefix + f.name }); }
    else if (en.isDirectory && !SKIP_DIR.test(en.name) && prefix.split('/').length < 6) {
      const rd = en.createReader();
      for (;;) { const ch = await new Promise(r => rd.readEntries(r)); if (!ch.length) break; for (const c of ch) await walk(c, prefix + en.name + '/'); }
    }
  };
  const ents = items.map(i => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
  if (ents.length) { for (const en of ents) await walk(en, ''); }
  else for (const f of e.dataTransfer.files) if (extOk(f.name)) list.push({ file: f, key: f.name });
  // 폴더 이름 접두사 제거 (최상위 폴더)
  if (ents.length === 1 && ents[0].isDirectory) for (const l of list) l.key = l.key.split('/').slice(1).join('/') || l.key;
  if (list.length) addEntries(list);
});
addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT') return;
  if (e.key === 'f') $('btnFit').click(); else if (e.key === '+' || e.key === '=') $('btnZoomIn').click(); else if (e.key === '-') $('btnZoomOut').click();
  else if (e.key === 'Escape') { vA.select(null); vB.select(null); }
});

// ---------- 샘플 ----------
async function loadSamples(names, open) {
  try {
    for (const n of names) { const r = await fetch('samples/' + n); if (!r.ok) throw 0; await loadText(n, await r.text(), false); }
    deriveProjects(); refreshFileList(); open();
  } catch { toast('샘플을 불러오지 못했어요 (오프라인?)'); }
}
$('samplePcb').onclick = () => loadSamples(['demo.kicad_pcb'], () => openFile('demo.kicad_pcb'));
$('sampleSch').onclick = () => loadSamples(['demo.kicad_sch'], () => openFile('demo.kicad_sch'));
$('sampleProj').onclick = () => loadSamples(['demo.kicad_pro', 'demo.kicad_sch', 'demo.kicad_pcb'], () => openProject('demo'));

// ---------- PWA ----------
if ('launchQueue' in window) {
  launchQueue.setConsumer(async lp => {
    if (!lp.files?.length) return;
    const list = []; for (const h of lp.files) { const f = await h.getFile(); list.push({ file: f, key: f.name }); }
    addEntries(list);
  });
}
let deferred = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; $('btnInstall').hidden = false; });
$('btnInstall').onclick = async () => { if (!deferred) return; deferred.prompt(); await deferred.userChoice; deferred = null; $('btnInstall').hidden = true; };
addEventListener('appinstalled', () => { $('btnInstall').hidden = true; toast('설치 완료!'); });
const net = () => $('offline').hidden = navigator.onLine; addEventListener('online', net); addEventListener('offline', net); net();
if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => { }));

// ---------- 시작: 지난번 복원 ----------
(async () => {
  tab('layers');
  const saved = await idbAll();
  for (const [k, text] of saved) { try { await loadText(k, text, false); } catch { idbDel(k); } }
  deriveProjects(); refreshFileList();
  const last = localStorage.getItem('kv-last') || '';
  if (last.startsWith('p:') && projects.some(p => p.stem === last.slice(2))) openProject(last.slice(2));
  else if (last.startsWith('f:') && files.has(last.slice(2))) openFile(last.slice(2));
  else if (projects.length) openProject(projects[0].stem);
  else { const f = [...files.values()].find(x => x.kind !== 'pro'); if (f) openFile(f.key); }
  const q = new URLSearchParams(location.search).get('sample');
  if (q === 'pcb') $('samplePcb').click(); else if (q === 'sch') $('sampleSch').click(); else if (q === 'project') $('sampleProj').click();
})();
window.__kv = { vA, vB, files, openFile, openProject, loadText };
