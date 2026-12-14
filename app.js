import { parse } from './sexpr.js';
import { parsePCB } from './pcb.js';
import { parseSCH } from './sch.js';
import { Viewer } from './viewer.js';
import { layerList, layerColor, defaultVis } from './pcbview.js';
import { isCopper } from './pcb.js';

const $ = id => document.getElementById(id);
const files = new Map();
let current = null;

// ---------- 토스트 ----------
let tt;
function toast(msg, ms = 2600) { const t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), ms); }

// ---------- 뷰어 ----------
const viewer = new Viewer($('cv'), {
  onHover(x, y) { $('hud').textContent = `X ${x.toFixed(2)}  Y ${y.toFixed(2)} mm`; },
  onView(v) { $('zoom').textContent = Math.round(v.scale * 100) / 100 + ' px/mm'; },
  onSelect: showInfo,
});

// ---------- IndexedDB (오프라인 복원) ----------
const idb = () => new Promise((res, rej) => { const r = indexedDB.open('kicad-viewer', 1); r.onupgradeneeded = () => r.result.createObjectStore('files'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
async function idbPut(name, text) { try { const db = await idb(); db.transaction('files', 'readwrite').objectStore('files').put(text, name); } catch { } }
async function idbDel(name) { try { const db = await idb(); db.transaction('files', 'readwrite').objectStore('files').delete(name); } catch { } }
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
async function loadText(name, text, persist = true) {
  const root = parse(text);
  if (!root) throw new Error('KiCad 파일이 아닙니다');
  const h = root[0];
  let model;
  if (h === 'kicad_pcb' || h === 'footprint' || h === 'module') model = parsePCB(root);
  else if (h === 'kicad_sch') model = parseSCH(root);
  else if (h === 'kicad_pro') throw new Error('프로젝트 파일(.kicad_pro)은 열 수 없어요. .kicad_pcb / .kicad_sch를 선택하세요');
  else throw new Error('지원하지 않는 형식: ' + h);
  files.set(name, { name, model, kind: model.kind });
  if (persist && text.length < 30e6) idbPut(name, text);
  return name;
}
async function addFiles(list, openFirst = true) {
  let first = null;
  for (const f of list) {
    try {
      toast(`${f.name} 불러오는 중…`, 8000); await tick();
      const text = await f.text();
      let t = text;
      if (t.charCodeAt(0) === 0xfeff) t = t.slice(1);
      if (/^\s*\{/.test(t) && /\.kicad_pro$/i.test(f.name)) throw new Error('프로젝트 파일(.kicad_pro)은 열 수 없어요');
      const n = await loadText(f.name, t);
      first = first || n;
    } catch (e) { toast(`${f.name}: ${e.message}`, 4500); console.error(e); }
  }
  refreshFileList();
  $('toast').classList.remove('on');
  if (first && openFirst) openFile(first);
  else if (first) toast('불러왔어요');
}

function refreshFileList() {
  const sel = $('fileSel');
  sel.innerHTML = '';
  for (const f of files.values()) {
    const o = document.createElement('option');
    o.value = f.name; o.textContent = (f.kind === 'pcb' ? '🟥 ' : '📄 ') + f.name; sel.appendChild(o);
  }
  if (current) sel.value = current.name;
  $('fileWrap').hidden = files.size === 0;
}

function openFile(name) {
  const f = files.get(name); if (!f) return;
  current = f; localStorage.setItem('kv-last', name);
  $('empty').hidden = true;
  $('fileSel').value = name;
  $('btnFlip').hidden = f.kind !== 'pcb';
  $('flipHint').hidden = f.kind !== 'pcb';
  viewer.setModel(f.model);
  buildPanels();
  showInfo(null);
  const s = f.model.stats;
  const txt = f.kind === 'pcb' ? `부품 ${s.footprints} · 패드 ${s.pads} · 비아 ${s.vias} · 트랙 ${s.tracks}` : `부품 ${s.symbols} · 와이어 ${s.wires} · 라벨 ${s.labels}`;
  $('stats').textContent = txt;
  document.title = name + ' – KiCad 뷰어';
}

// ---------- 패널 ----------
function buildPanels() {
  const m = current.model;
  // 레이어
  const lw = $('layers'); lw.innerHTML = '';
  if (m.kind === 'pcb') {
    const mk = (key, label, color) => {
      const row = document.createElement('label'); row.className = 'lrow';
      const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = viewer.vis.has(key); cb.dataset.key = key;
      cb.onchange = () => viewer.toggleLayer(key, cb.checked);
      const sw = document.createElement('i'); sw.style.background = color;
      const sp = document.createElement('span'); sp.textContent = label;
      row.append(cb, sw, sp); lw.appendChild(row);
    };
    for (const n of layerList(m)) mk(n, n, layerColor(n));
    mk('$vias', '비아', '#b9c0c9'); mk('$holes', '홀', '#444');
    $('layerBtns').hidden = false;
  } else {
    lw.innerHTML = '<p class="muted">회로도는 레이어 구분이 없어요.<br>와이어를 탭하면 같은 네트가 주황색으로 강조돼요.</p>';
    $('layerBtns').hidden = true;
  }
  renderParts('');
  $('q').value = '';
}
function syncChecks() { $('layers').querySelectorAll('input').forEach(cb => cb.checked = viewer.vis.has(cb.dataset.key)); }
function setPreset(kind) {
  const m = current?.model; if (!m || m.kind !== 'pcb') return;
  const s = new Set(['$vias', '$holes']);
  for (const n of m.byLayer.keys()) {
    const front = /^F\./.test(n), back = /^B\./.test(n), inner = /^In/.test(n);
    if (n === 'Edge.Cuts') s.add(n);
    else if (kind === 'all') s.add(n);
    else if (kind === 'front' && (front || inner && false) && !/Fab|CrtYd/.test(n)) s.add(n);
    else if (kind === 'back' && back && !/Fab|CrtYd/.test(n)) s.add(n);
    else if (kind === 'default' && (isCopper(n) || /SilkS$/.test(n))) s.add(n);
  }
  viewer.setVis(s); syncChecks();
}
function renderParts(filter) {
  const list = $('parts'); list.innerHTML = '';
  const m = current?.model; if (!m) return;
  const q = filter.trim().toLowerCase();
  const arr = m.parts.filter(p => !q || (p.ref + ' ' + p.value + ' ' + p.sub).toLowerCase().includes(q))
    .sort((a, b) => a.ref.localeCompare(b.ref, undefined, { numeric: true }));
  $('partCount').textContent = arr.length + '개';
  const frag = document.createDocumentFragment();
  for (const p of arr.slice(0, 600)) {
    const li = document.createElement('button'); li.className = 'part';
    li.innerHTML = `<b></b><span></span><em></em>`;
    li.children[0].textContent = p.ref || '?'; li.children[1].textContent = p.value; li.children[2].textContent = (p.sub || '').split(':').pop();
    li.onclick = () => focusPart(p);
    frag.appendChild(li);
  }
  list.appendChild(frag);
  if (arr.length > 600) { const d = document.createElement('p'); d.className = 'muted'; d.textContent = '… 검색어로 좁혀보세요'; list.appendChild(d); }
}
function focusPart(p) {
  const m = current.model;
  viewer.zoomTo(p.box);
  if (m.kind === 'pcb') { const fp = m.footprints.find(f => f.ref === p.ref && f.x === p.x && f.y === p.y); viewer.select(fp ? { type: 'fp', fp } : null); }
  else viewer.select({ type: 'sym', inst: p.inst });
  if (matchMedia('(max-width: 800px)').matches) closePanel();
}

// ---------- 정보 ----------
function row(k, v) { return `<div class="kv"><span>${esc(k)}</span><b>${esc(v)}</b></div>`; }
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function showInfo(h) {
  const box = $('info'); const m = current?.model;
  const set = html => { box.innerHTML = html; $('tabInfoDot').hidden = !h; };
  const chip = $('chip');
  if (!h || !m) { chip.hidden = true; set('<p class="muted">화면의 부품, 패드, 배선을 탭하면 정보가 여기에 나와요.</p>'); return; }
  let html = '';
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
      const nm = [...files.keys()].find(k => k.toLowerCase() === (h.sheet.file || '').split(/[\\/]/).pop().toLowerCase());
      html += nm ? `<button class="btn wide" id="openSub">이 시트 열기</button>` : `<p class="hint">이 시트 파일(${esc(h.sheet.file)})도 함께 열어두면 바로 이동할 수 있어요.</p>`;
      setTimeout(() => { const b = $('openSub'); if (b) b.onclick = () => openFile(nm); }, 0);
    } else if (h.type === 'label') html += row('라벨', h.label.txt) + row('종류', h.label.kind);
  }
  chip.textContent = summary(h, m); chip.hidden = false;
  set(html);
  if (!matchMedia('(max-width: 800px)').matches) tab('info');
}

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
$('chip').onclick = () => openPanel('info');

// ---------- 패널 UI ----------
function tab(name) {
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.t === name));
  document.querySelectorAll('.pane').forEach(p => p.hidden = p.id !== 'pane-' + name);
}
function openPanel(name) { $('panel').classList.add('open'); document.body.classList.add('panel-open'); if (name) tab(name); setTimeout(() => viewer.resize(), 260); }
function closePanel() { $('panel').classList.remove('open'); document.body.classList.remove('panel-open'); setTimeout(() => viewer.resize(), 260); }
document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => tab(b.dataset.t));
$('btnPanel').onclick = () => $('panel').classList.contains('open') ? closePanel() : openPanel('layers');
$('btnClose').onclick = closePanel;
$('q').oninput = e => renderParts(e.target.value);
$('btnAll').onclick = () => setPreset('all'); $('btnFront').onclick = () => setPreset('front');
$('btnBack').onclick = () => setPreset('back'); $('btnDef').onclick = () => setPreset('default');
$('btnFit').onclick = () => viewer.fit();
$('btnFlip').onclick = () => { viewer.flip(); $('btnFlip').classList.toggle('on', viewer.flipped); $('flipHint').textContent = viewer.flipped ? '뒷면 보기' : '앞면 보기'; };
$('btnZoomIn').onclick = () => viewer.zoomAt(viewer.W / 2, viewer.H / 2, 1.6);
$('btnZoomOut').onclick = () => viewer.zoomAt(viewer.W / 2, viewer.H / 2, 1 / 1.6);

// ---------- 열기 / 드롭 ----------
const fileIn = $('fileIn');
const pick = () => fileIn.click();
$('btnOpen').onclick = pick; $('btnOpen2').onclick = pick;
fileIn.onchange = async () => { await addFiles([...fileIn.files]); fileIn.value = ''; };
$('fileSel').onchange = e => openFile(e.target.value);
$('btnRemove').onclick = () => {
  if (!current) return;
  const n = current.name; files.delete(n); idbDel(n); current = null;
  refreshFileList();
  const next = files.keys().next().value;
  if (next) openFile(next); else { viewer.setModel(null); $('empty').hidden = false; $('btnFlip').hidden = true; $('stats').textContent = ''; document.title = 'KiCad 뷰어'; }
};
addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('drag'); });
addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('drag'); });
addEventListener('drop', async e => { e.preventDefault(); document.body.classList.remove('drag'); if (e.dataTransfer?.files?.length) await addFiles([...e.dataTransfer.files]); });
addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT') return;
  if (e.key === 'f') viewer.fit(); else if (e.key === '+' || e.key === '=') $('btnZoomIn').click(); else if (e.key === '-') $('btnZoomOut').click();
  else if (e.key === 'Escape') viewer.select(null);
});

// 샘플
async function loadSample(kind) {
  const urls = kind === 'pcb' ? ['samples/demo.kicad_pcb'] : ['samples/demo.kicad_sch'];
  for (const u of urls) {
    try { const r = await fetch(u); const t = await r.text(); await loadText(u.split('/').pop(), t, false); refreshFileList(); openFile(u.split('/').pop()); }
    catch (e) { toast('샘플을 불러오지 못했어요 (오프라인?)'); }
  }
}
$('samplePcb').onclick = () => loadSample('pcb');
$('sampleSch').onclick = () => loadSample('sch');

// 설치형 PWA: 파일 연결로 열기
if ('launchQueue' in window) {
  launchQueue.setConsumer(async lp => {
    if (!lp.files?.length) return;
    const fs = []; for (const h of lp.files) fs.push(await h.getFile());
    addFiles(fs);
  });
}
// 설치 버튼
let deferred = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; $('btnInstall').hidden = false; });
$('btnInstall').onclick = async () => { if (!deferred) return; deferred.prompt(); await deferred.userChoice; deferred = null; $('btnInstall').hidden = true; };
addEventListener('appinstalled', () => { $('btnInstall').hidden = true; toast('설치 완료!'); });

// 오프라인 표시
const net = () => $('offline').hidden = navigator.onLine; addEventListener('online', net); addEventListener('offline', net); net();

// 서비스 워커
if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => { }));

// 시작: 지난번 파일 복원
(async () => {
  tab('layers');
  const saved = await idbAll();
  for (const [name, text] of saved) { try { await loadText(name, text, false); } catch { idbDel(name); } }
  refreshFileList();
  const last = localStorage.getItem('kv-last');
  if (files.size) openFile(files.has(last) ? last : files.keys().next().value);
  const q = new URLSearchParams(location.search).get('sample');
  if (q) loadSample(q);
})();
window.__kv = { viewer, files, openFile, loadText, refreshFileList };
