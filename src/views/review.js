// 3D review workspace: federated plot plan + contractor models, Navisworks-style tools.
import * as THREE from 'three';
import { h, icon, toast, modal, formDialog, confirmDialog, pickFiles, download, fmt, uid, inlineConfirm } from '../core/ui.js';
import { db } from '../core/db.js';
import { MATERIALS, UNIT_SCALE, CATS, guessMaterial } from '../core/domain.js';
import { buildXlsx } from '../core/xlsx.js';
import { state } from '../core/app.js';
import { Viewer } from '../engine/viewer.js';
import { buildPlotModel } from '../engine/plotbuild.js';
import { getGround } from '../engine/ground.js';
import { loadModelFiles, guessUnits, guessZUp, ACCEPT, NATIVE_FORMATS, ext } from '../engine/loaders.js';
import { readObjects } from '../engine/objects.js';
import { setActivity, clearActivity } from '../core/island.js';
import { runClash } from '../engine/clash.js';
import { runMTO } from '../engine/mto.js';
import { mtoResult } from './mto-view.js';
import { playBuildUp, playOrbit, playTour } from '../engine/motion.js';
import { NATIVE_EXT, getConverter, startConversion, projectJobs, retryJob, removeJob, repoClient, importOutput } from '../core/jobs.js';
import { openConverterSetup } from './converter-setup.js';
import { createProgress4D } from './progress4d.js';

const STATUS = ['New', 'Active', 'Reviewed', 'Approved', 'Resolved'];
const MODE_L = { select: 'Select', measure: 'Measure' };
const STATUS_C = { New: 'var(--red)', Active: 'var(--orange)', Reviewed: 'var(--cyan)', Approved: 'var(--violet)', Resolved: 'var(--green)' };

export async function renderReview(main, project) {
  const viewer = state.viewer ||= new Viewer();
  // the viewer's status line lives in the Dynamic Island (top centre) instead of its own overlay
  if (!viewer._islandHud) {
    viewer._islandHud = true;
    viewer.setHud = (title, sub = '') => { if (title) setActivity('hud', { title, detail: sub }); else clearActivity('hud'); };
  }
  try { const r = localStorage.getItem('r3d-selres'); if (['part', 'component', 'item'].includes(r)) viewer.selectRes = r; } catch { /* storage blocked */ }
  const root = h('div', { class: 'v3' });
  try { const w = +localStorage.getItem('r3d-drawer-w'); if (w >= 320 && w <= 720) root.style.setProperty('--drawer-w', `${w}px`); } catch { /* storage blocked */ }
  main.append(root);
  viewer.mount(root);
  let panel = null;
  let motion = null;
  let lastClash = null;
  const offs = [];

  // ---------- layer sync ----------
  async function syncLayers() {
    if (state.viewerProject !== project.id) { viewer.clear(); state.viewerProject = project.id; viewer.layersVer = {}; }
    viewer.layersVer ||= {};
    const plans = (await db.byProject('plotplans', project.id)).filter((p) => p.objects?.length);
    const models = await db.byProject('models', project.id);
    const want = new Map();
    plans.forEach((p) => want.set(`pp_${p.id}`, { rec: p, kind: 'plotplan' }));
    models.forEach((m) => want.set(m.id, { rec: m, kind: 'import' }));
    for (const id of [...viewer.layers.keys()]) if (!want.has(id)) { viewer.removeLayer(id); delete viewer.layersVer[id]; }
    let i = 0;
    const todo = [...want.entries()].filter(([id, w]) => viewer.layersVer[id] !== w.rec.updated || !viewer.layers.has(id));
    for (const [id, w] of todo) {
      i++;
      viewer.setHud('Loading models', `${i} / ${todo.length} · ${w.rec.name}`);
      try {
        if (w.kind === 'plotplan') {
          let ground = null;
          try { ground = await getGround(w.rec); } catch (e) { console.warn('ground', e); }
          viewer.addLayer({ id, name: w.rec.name, kind: 'plotplan', object: buildPlotModel(w.rec, { groundCanvas: ground }) });
        } else {
          const { object } = await loadModelFiles(w.rec.files);
          const objects = await readObjects(w.rec.files); // names of the single objects inside a merged heavy model
          viewer.addLayer({ id, name: w.rec.name, kind: 'import', object, units: UNIT_SCALE[w.rec.units] || 1, zUp: !!w.rec.zUp, transform: w.rec.transform || {}, objects });
          viewer.setLayerVisible(id, w.rec.visible !== false);
          await autoPlace(viewer.layers.get(id), w.rec);
        }
        viewer.layersVer[id] = w.rec.updated;
      } catch (e) {
        console.error(e);
        toast(`${w.rec.name}: ${e.message}`, 'err', 'Load failed');
      }
    }
    viewer.setHud('');
    return todo.length;
  }

  const corner = () => {
    let n = 0;
    for (const L of viewer.layers.values()) n += L.objectCount ?? L.meshes.length;
    viewer.setCorner([['Layers', String(viewer.layers.size)], ['Objects', fmt.int(n)], ['Grid', `${viewer.gridStep ?? '—'} m`], ['Mode', MODE_L[viewer.mode] || viewer.mode]]);
  };

  // ---------- tool rail & drawer ----------
  const p4d = createProgress4D({ viewer, project, shell: (...a) => shell(...a), refresh: () => { if (panel === 'prog') p4d.render(); }, hasPanel: () => panel === 'prog' });
  const rail = h('div', { class: 'tool-rail', role: 'toolbar', 'aria-label': '3D tools' });
  const drawer = h('section', { class: 'panel drawer', hidden: true });
  root.append(rail, drawer);
  const TOOLS = [
    ['layers', 'layers', 'Models'], ['info', 'info', 'Properties'], ['measure', 'ruler', 'Measure'], ['section', 'section', 'Section box'],
    ['xray', 'xray', 'X-ray'], '-', ['views', 'camera', 'Viewpoints'], ['clash', 'zap', 'Clash detective'], ['mto', 'calc', 'MTO quantities'], ['prog', 'timeline', '4D progress'], ['motion', 'film', 'Motion & video'], '-', ['fit', 'focus', 'Fit all'], ['top', 'map', 'Plan view'],
  ];
  function renderRail() {
    rail.innerHTML = '';
    for (const t of TOOLS) {
      if (t === '-') { rail.append(h('div', { class: 'tool-sep' })); continue; }
      const [id, ic, tip] = t;
      const on = id === panel || (id === 'xray' && viewer.xray && !viewer.overrides.size) || (id === 'measure' && viewer.mode === 'measure');
      rail.append(h('button', { class: `tool ${id === 'clash' || id === 'motion' ? 'mag' : ''} ${on ? 'on' : ''}`, 'data-tip': tip, 'aria-label': tip, 'aria-pressed': on, onclick: () => toolClick(id) }, icon(ic), h('span', { class: 'tl', 'aria-hidden': 'true' }, tip)));
    }
  }
  function toolClick(id) {
    if (id === 'fit') return viewer.fit(null, { dir: new THREE.Vector3(1, 0.8, 1) });
    if (id === 'top') return viewer.view('top');
    if (id === 'xray') { viewer.overrides.clear(); viewer.setXray(!viewer.xray); return renderRail(); }
    if (id === 'measure') {
      const on = viewer.mode !== 'measure';
      viewer.setMode(on ? 'measure' : 'select');
      if (on) openPanel('measure'); else if (panel === 'measure') openPanel(null);
      return renderRail();
    }
    openPanel(panel === id ? null : id);
  }
  function openPanel(id) {
    if (panel === 'prog' && id !== 'prog') p4d.leave();
    if (panel === 'clash' && id !== 'clash') viewer.clearHighlights();
    if (panel === 'measure' && id !== 'measure' && viewer.mode === 'measure') viewer.setMode('select');
    panel = id;
    renderRail();
    drawer.hidden = !id;
    root.classList.toggle('has-drawer', !!id);
    if (!id) { drawer.style.removeProperty('--sheet-h'); drawer.classList.remove('min'); }
    if (id) renderPanel();
    corner();
    updateInset();
  }
  // keep the 3D view centred in the visible area next to / above the drawer
  const updateInset = () => requestAnimationFrame(() => {
    if (drawer.hidden) return viewer.setInset({});
    const phone = window.innerWidth <= 760;
    const r = drawer.getBoundingClientRect(), host = viewer.host.getBoundingClientRect();
    if (phone) viewer.setInset({ bottom: Math.max(0, host.bottom - r.top) });
    else viewer.setInset({ right: Math.max(0, host.right - r.left) });
  });
  const ro = new ResizeObserver(updateInset);
  ro.observe(drawer);
  offs.push(() => ro.disconnect());
  const SNAPS = [0.3, 0.56, 0.88];
  function sheetDrag(head) {
    let y0 = 0, h0 = 0, dragging = false, moved = false;
    head.addEventListener('pointerdown', (e) => {
      if (window.innerWidth > 760 || e.target.closest('button:not(.drawer-grip)')) return;
      dragging = true; moved = false; y0 = e.clientY; h0 = drawer.getBoundingClientRect().height;
      drawer.classList.add('dragging');
      head.setPointerCapture(e.pointerId);
    });
    head.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dy = y0 - e.clientY;
      if (Math.abs(dy) > 4) moved = true;
      if (!moved) return;
      drawer.classList.remove('min');
      drawer.style.setProperty('--sheet-h', `${Math.max(64, Math.min(window.innerHeight * 0.9, h0 + dy))}px`);
    });
    const end = (e) => {
      if (!dragging) return;
      dragging = false;
      drawer.classList.remove('dragging');
      if (!moved) return;
      e.preventDefault();
      const host = root.getBoundingClientRect().height;
      const hNow = drawer.getBoundingClientRect().height / host;
      if (hNow < 0.2) { drawer.classList.add('min'); drawer.style.removeProperty('--sheet-h'); }
      else drawer.style.setProperty('--sheet-h', `${Math.round(SNAPS.reduce((a, b) => (Math.abs(b - hNow) < Math.abs(a - hNow) ? b : a)) * host)}px`);
      updateInset();
      head.dataset.dragged = '1';
      setTimeout(() => delete head.dataset.dragged, 50);
    };
    head.addEventListener('pointerup', end);
    head.addEventListener('pointercancel', end);
  }
  function shell(title, eyebrow, ...body) {
    drawer.innerHTML = '';
    const toggle = () => { if (drawer.querySelector('.drawer-head')?.dataset.dragged) return; drawer.classList.toggle('min'); updateInset(); };
    drawer.append(
      h('div', { class: 'drawer-head' },
        h('button', { type: 'button', class: 'drawer-grip', 'aria-label': 'Collapse panel', onclick: toggle }),
        h('div', { class: 'drawer-title', onclick: () => { if (window.innerWidth <= 760) toggle(); } }, h('h3', {}, title), eyebrow ? h('p', { class: 'sub' }, eyebrow) : null),
        h('button', { class: 'btn sm icon ghost', 'aria-label': 'Close panel', onclick: () => { drawer.classList.remove('min'); openPanel(null); } }, icon('x'))),
      h('div', { class: 'drawer-body' }, body),
      sizeHandle());
    sheetDrag(drawer.querySelector('.drawer-head'));
  }
  // side sheet width (Bencho resizable panels): drag the left edge, or use the arrow keys on it
  function sizeHandle() {
    const b = h('button', { type: 'button', class: 'drawer-size', 'aria-label': 'Resize panel', title: 'Resize panel' });
    const setW = (w, save) => {
      const host = root.getBoundingClientRect().width;
      w = Math.round(Math.max(320, Math.min(720, host - 200, w)));
      root.style.setProperty('--drawer-w', `${w}px`);
      updateInset();
      if (save) try { localStorage.setItem('r3d-drawer-w', String(w)); } catch { /* storage blocked */ }
    };
    let x0 = 0, w0 = 0, on = false;
    b.addEventListener('pointerdown', (e) => { on = true; x0 = e.clientX; w0 = drawer.getBoundingClientRect().width; drawer.classList.add('sizing'); b.setPointerCapture(e.pointerId); e.preventDefault(); });
    b.addEventListener('pointermove', (e) => { if (on) setW(w0 + (x0 - e.clientX)); });
    const end = () => { if (!on) return; on = false; drawer.classList.remove('sizing'); setW(drawer.getBoundingClientRect().width, true); };
    b.addEventListener('pointerup', end);
    b.addEventListener('pointercancel', end);
    b.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      setW(drawer.getBoundingClientRect().width + (e.key === 'ArrowLeft' ? 24 : -24), true);
    });
    return b;
  }
  function renderPanel() {
    ({ layers: pLayers, info: pInfo, measure: pMeasure, section: pSection, views: pViews, clash: pClash, mto: pMTO, prog: () => p4d.render(), motion: pMotion }[panel] || (() => {}))();
  }

  // ---------- Models / layers ----------
  async function importFiles() {
    const picked = await pickFiles({ accept: ACCEPT + ',.gz', multiple: true });
    const okExt = ACCEPT.split(',').map((x) => x.slice(1));
    const files = picked.filter((f) => okExt.includes(ext(f.name)) || /\.objects\.json\.gz$/i.test(f.name)); // + object list of a merged model
    if (picked.length && !files.length) return toast(`Unsupported file type: .${ext(picked[0].name)}`, 'warn');
    if (!files.length) return;
    const natives = files.filter((f) => NATIVE_EXT.includes(ext(f.name)));
    if (natives.length && natives.length === files.length) return convertFiles(natives);
    const recFiles = files.map((f) => ({ name: f.name, blob: f }));
    const nat = natives[0];
    let object, format;
    try {
      viewer.setHud('Reading model', files.map((f) => f.name).join(', '));
      ({ object, format } = await loadModelFiles(recFiles));
    } catch (e) {
      viewer.setHud('');
      if (e.native || nat) return convertFiles(natives.length ? natives : null);
      return toast(e.message, 'err');
    }
    viewer.setHud('');
    const units = guessUnits(object), zUp = guessZUp(format);
    const v = await formDialog({ title: 'Model import', eyebrow: files[0].name, submitLabel: 'Add to project', fields: [
      { id: 'name', label: 'Layer name', value: files[0].name.replace(/\.[^.]+$/, ''), required: true, span: true },
      { id: 'units', label: 'Model units', type: 'select', options: Object.keys(UNIT_SCALE), value: units },
      { id: 'zUp', label: 'Up axis', type: 'select', options: [{ v: '0', l: 'Y-up (glTF/FBX/DAE)' }, { v: '1', l: 'Z-up (CAD / STL)' }], value: zUp ? '1' : '0' },
    ] });
    if (!v) return;
    const rec = { id: uid('m'), projectId: project.id, name: v.name, files: recFiles, units: v.units, zUp: v.zUp === '1', transform: { dx: 0, dy: 0, dz: 0, rotY: 0 }, visible: true, created: Date.now() };
    await db.put('models', rec);
    const objects = await readObjects(recFiles); // merged heavy model: keep its single objects searchable
    viewer.addLayer({ id: rec.id, name: rec.name, kind: 'import', object, units: UNIT_SCALE[rec.units], zUp: rec.zUp, objects });
    viewer.layersVer[rec.id] = rec.updated;
    await autoPlace(viewer.layers.get(rec.id), rec);
    viewer.fit();
    toast(`${rec.name} added (${fmt.int(viewer.layers.get(rec.id).meshes.length)} objects).`, 'ok');
    renderPanel(); corner();
  }
  async function convertFiles(list) {
    const cfg = await getConverter();
    if (!cfg?.repo || !cfg?.token) return converterHelp(list?.[0]?.name || 'model.nwd');
    if (!list) list = (await pickFiles({ accept: NATIVE_EXT.map((x) => `.${x}`).join(','), multiple: true })).filter((f) => NATIVE_EXT.includes(ext(f.name)));
    if (!list?.length) return;
    openPanel('layers');
    for (const f of list) {
      toast(`Uploading ${f.name} (${fmt.bytes(f.size)}) to the converter…`, 'info', 'Converter');
      try {
        const job = await startConversion(project.id, f, { onExisting: askExisting });
        if (!job) continue;
        if (job.existing) toast(`${f.name} was already converted: added from the repository.`, 'ok', 'Model ready');
        else if (job.status === 'failed') toast(job.message, 'err', 'Upload failed');
        else toast(`${f.name} is converting on GitHub. It appears here automatically when ready: you can keep working.`, 'ok', 'Converting');
      } catch (e) { toast(e.message, 'err'); }
    }
  }
  /** A converted copy of this exact file is already in the repository: reuse it, or convert again on purpose. */
  function askExisting(outs) {
    return new Promise((resolve) => {
      const when = outs[0]?.converted ? fmt.date(outs[0].converted) : '';
      modal({
        title: 'Already converted',
        body: h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
          h('p', { style: { margin: 0 }, class: 'dim2' }, 'This exact file was converted before. Using that result skips the upload and the wait.'),
          when ? h('p', { class: 'dim', style: { margin: 0 } }, 'Converted ', h('span', { class: 'no-i18n' }, when)) : null),
        actions: [{ label: 'Convert again', kind: 'ghost', value: 'again' }, { label: 'Use existing result', kind: 'primary', value: 'use' }],
        onClose: (v) => resolve(v || 'cancel'),
      });
    });
  }
  function converterHelp(name) {
    const e = ext(name);
    modal({
      title: `${NATIVE_FORMATS[e] || e.toUpperCase()} needs the converter`, wide: true,
      body: h('div', { style: { display: 'flex', flexDirection: 'column', gap: '12px' } },
        h('p', { class: 'dim2', style: { margin: 0 } }, `.${e} is a closed Autodesk/Trimble format, so it is translated by Autodesk first. Set up the converter once (about 10 minutes), then NWD, NWC, DWFx, DWF, SKP, RVT and IFC files convert from this button and land in the 3D review automatically.`),
        h('div', { class: 'note' }, h('b', {}, 'No setup? '), 'Navisworks Manage/Simulate: Output → Export Scene → FBX, then import the FBX here. SketchUp: File → Export → 3D Model → glTF/DAE/FBX.'),
        h('p', { class: 'mono dim', style: { margin: 0, fontSize: '12px' } }, 'Direct formats: GLB · glTF(+bin) · FBX · OBJ(+mtl) · DAE · STL · PLY')),
      actions: [{ label: 'Later' }, { label: 'Set up converter', kind: 'primary', icon: 'gear', onClick: () => { setTimeout(openConverterSetup, 50); } }],
    });
  }
  async function fromRepo() {
    let list = [], gh = null;
    try {
      gh = await repoClient();
      if (gh) list = await gh.listOutputs();
    } catch (e) { toast(`GitHub: ${e.message}`, 'warn'); }
    if (!gh) {
      try { const r = await fetch('./models/index.json', { cache: 'no-store' }); if (r.ok) list = ((await r.json()).models || []).map((m) => ({ ...m, path: null })); } catch { /* none */ }
    }
    if (!list.length) return toast(gh ? 'No converted models in the repository yet.' : 'No converted models found. Set up the converter (⚙) to list models from your repository.', 'warn');
    const label = (m) => `${m.name || m.source || m.file} · ${m.objects ? `${Number(m.objects).toLocaleString()} obj · ` : ''}${fmt.bytes(m.size)}${m.converted ? ` · ${String(m.converted).slice(0, 16).replace('T', ' ')}` : ''}`;
    const v = await formDialog({ title: 'Model from repository', eyebrow: 'Converted on GitHub', submitLabel: 'Load', fields: [{ id: 'f', label: 'Model', type: 'select', options: list.map((m, i) => ({ v: String(i), l: label(m) })), span: true }] });
    if (!v) return;
    const meta = list[Number(v.f)];
    viewer.setHud('Downloading', meta.name || meta.file);
    try {
      if (meta.path) {
        await importOutput(project.id, meta);
      } else {
        const blob = await (await fetch(`./models/${meta.file}`)).blob();
        await db.put('models', { id: uid('m'), projectId: project.id, name: meta.name, files: [{ name: meta.file.split('/').pop(), blob }], units: meta.units || 'm', zUp: !!meta.zUp, transform: { dx: 0, dy: 0, dz: 0, rotY: 0 }, visible: true, created: Date.now() });
      }
      await syncLayers();
      viewer.fit();
      renderPanel(); corner();
      toast('Model added to the 3D review.', 'ok');
    } catch (e) { toast(e.message, 'err'); } finally { viewer.setHud(''); }
  }
  async function layerSettings(L) {
    const rec = await db.get('models', L.id);
    const v = await formDialog({ title: 'Layer settings', eyebrow: L.name, fields: [
      { id: 'name', label: 'Name', value: rec.name, span: true },
      { id: 'units', label: 'Units', type: 'select', options: Object.keys(UNIT_SCALE), value: rec.units },
      { id: 'zUp', label: 'Up axis', type: 'select', options: [{ v: '0', l: 'Y-up' }, { v: '1', l: 'Z-up' }], value: rec.zUp ? '1' : '0' },
      { id: 'dx', label: 'Offset East X (m)', type: 'number', value: rec.transform?.dx || 0 },
      { id: 'dz', label: 'Offset North (m)', type: 'number', value: -(rec.transform?.dz || 0) },
      { id: 'dy', label: 'Offset Elevation (m)', type: 'number', value: rec.transform?.dy || 0 },
      { id: 'rotY', label: 'Rotation about vertical (°)', type: 'number', value: rec.transform?.rotY || 0 },
    ] });
    if (!v) return;
    Object.assign(rec, { name: v.name, units: v.units, zUp: v.zUp === '1', transform: { dx: v.dx || 0, dy: v.dy || 0, dz: -(v.dz || 0), rotY: v.rotY || 0 } });
    await db.put('models', rec);
    L.name = rec.name;
    viewer.applyLayerTransform(L.id, { units: UNIT_SCALE[rec.units], zUp: rec.zUp, transform: rec.transform });
    viewer.layersVer[L.id] = rec.updated;
    renderPanel();
  }
  // A model whose main body sits far from the plot plan (converter origin pulled off by stray objects, or real
  // site coordinates) is moved once so its main body — not the strays — lands on the plot plan origin.
  async function autoPlace(L, rec) {
    if (!L || !rec || rec.autoPlaced) return;
    const t = rec.transform || {};
    if (t.dx || t.dz || t.rotY) { rec.autoPlaced = true; await db.put('models', rec); viewer.layersVer[L.id] = rec.updated; return; }
    const box = viewer.boundsOf(L.meshes, { robust: true });
    if (box.isEmpty()) return;
    const c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
    rec.autoPlaced = true;
    if (Math.hypot(c.x, c.z) > Math.max(25, 0.25 * Math.max(size.x, size.z))) {
      rec.transform = { dx: -Math.round(c.x), dy: t.dy || 0, dz: -Math.round(c.z), rotY: 0 };
      viewer.applyLayerTransform(L.id, { transform: rec.transform });
      toast(`${rec.name} was ${fmt.int(Math.hypot(c.x, c.z))} m from the plot plan, so it was moved onto it. Fine-tune in layer settings.`, 'info', 'Auto-placed');
    }
    await db.put('models', rec);
    viewer.layersVer[L.id] = rec.updated;
  }
  async function centerLayer(L) {
    const rec = await db.get('models', L.id);
    const c = viewer.boundsOf(L.meshes, { robust: true }).getCenter(new THREE.Vector3());
    const t = rec.transform || { dx: 0, dy: 0, dz: 0, rotY: 0 };
    t.dx = (t.dx || 0) - c.x; t.dz = (t.dz || 0) - c.z;
    rec.transform = t;
    await db.put('models', rec);
    viewer.applyLayerTransform(L.id, { transform: t });
    viewer.layersVer[L.id] = rec.updated;
    viewer.fit();
    toast('Layer moved so its centre sits at the plot plan origin. Fine-tune with the offsets.', 'ok');
  }
  const JOB_C = { uploading: 'var(--cyan)', queued: 'var(--yellow)', running: 'var(--cyan)', downloading: 'var(--cyan)', done: 'var(--green)', failed: 'var(--red)' };
  const ago = (t) => { const s = Math.round((Date.now() - t) / 1000); return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h`; };
  async function pLayers() {
    const jobs = await projectJobs(project.id);
    const list = [...viewer.layers.values()];
    const tree = h('div', { class: 'tree' });
    const open = (pLayers.open ||= new Set());
    const drawTree = (q = '') => {
      tree.innerHTML = '';
      const ql = q.trim().toLowerCase();
      const selComp = viewer.selected?.userData.comp, selItem = viewer.selected?.userData.item;
      const pickGroup = (meshes) => { viewer.selectMeshes(meshes.filter((m) => m.visible)); viewer.fit(meshes); };
      const row = (label, sub, meshes, cls = '', extra = null) => h('button', { class: `${cls}`, title: label, onclick: () => pickGroup(meshes) }, extra, h('span', { class: 'tn no-i18n' }, label), sub ? h('small', {}, sub) : null);
      let shown = 0;
      const LIMIT = 400;
      for (const L of viewer.layers.values()) {
        if (!L.items?.size) continue;
        const items = [...L.items.values()];
        if (ql) {
          if (L.objects) continue; // merged model: its single objects are listed below
          const hits = [];
          for (const c of L.comps.values()) if (c.name.toLowerCase().includes(ql) || (c.owner || '').toLowerCase().includes(ql)) hits.push(c);
          if (!hits.length) continue;
          tree.append(h('div', { class: 'tree-h' }, h('span', { class: 'no-i18n' }, L.name), h('small', {}, fmt.int(hits.length))));
          for (const c of hits.slice(0, Math.max(0, LIMIT - shown))) tree.append(row(c.owner ? c.name.slice(0, c.name.indexOf(' of ')) : c.name, c.owner || `${c.meshes.length} part${c.meshes.length > 1 ? 's' : ''}`, c.meshes, `hit ${c.key === selComp ? 'on' : ''}`));
          shown += hits.length;
          continue;
        }
        tree.append(h('div', { class: 'tree-h' }, h('span', { class: 'no-i18n' }, L.name), h('small', {}, `${fmt.int(items.length)} items`)));
        items.sort((a, b) => a.name.localeCompare(b.name));
        for (const it of items.slice(0, LIMIT)) {
          const isOpen = open.has(it.key);
          const multi = it.comps.size > 1;
          tree.append(row(it.name, multi ? `${fmt.int(it.comps.size)} comp.` : null, it.meshes, `item ${it.key === selItem ? 'on' : ''}`,
            multi ? h('i', { class: `tw ${isOpen ? 'open' : ''}`, onclick: (e) => { e.stopPropagation(); if (isOpen) open.delete(it.key); else open.add(it.key); drawTree(q); } }) : h('i', { class: 'tw none' })));
          if (isOpen) for (const ck of it.comps) { const c = L.comps.get(ck); tree.append(row(c.name.replace(/ of .*$/, ''), `${c.meshes.length} part${c.meshes.length > 1 ? 's' : ''}`, c.meshes, `leaf ${ck === selComp ? 'on' : ''}`)); }
        }
        if (items.length > LIMIT) tree.append(h('div', { class: 'tree-more' }, `+${items.length - LIMIT} more: refine the search`));
      }
      if (ql) {
        const found = viewer.findObjects(ql, 60);
        if (found.total) {
          const cur = viewer.pickedObj;
          tree.append(h('div', { class: 'tree-h' }, h('span', {}, 'Objects'), h('small', {}, fmt.int(found.total))));
          for (const x of found.items) {
            tree.append(h('button', { class: `hit ${cur && cur.mesh === x.mesh && cur.k === x.k ? 'on' : ''}`, title: x.name, onclick: () => { viewer.selectObject(x.mesh, x.k); viewer.fit(viewer.selectionTargets()); } },
              h('span', { class: 'tn no-i18n' }, x.name), h('small', { class: 'no-i18n' }, x.layer)));
          }
          if (found.total > found.items.length) tree.append(h('div', { class: 'tree-more' }, `+${fmt.int(found.total - found.items.length)} more: refine the search`));
        }
      }
      if (!tree.childNodes.length) tree.append(h('div', { class: 'tree-more' }, 'No objects.'));
    };
    shell('Models', 'Federated model',
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn sm primary', onclick: importFiles }, icon('upload'), 'Import model'),
        h('button', { class: 'btn sm mag', onclick: () => convertFiles(null) }, icon('zap'), 'Convert NWD · DWFx · SKP'),
        h('button', { class: 'btn sm icon ghost', 'aria-label': 'Converter settings', title: 'Converter settings', onclick: openConverterSetup }, icon('gear')),
        h('button', { class: 'btn sm ghost', onclick: fromRepo }, icon('github'), 'From repository')),
      jobs.length ? h('div', { class: 'clist' }, h('div', { class: 'lbl' }, 'Conversions'), jobs.slice(0, 8).map((j) => h('div', { class: 'citem', style: { cursor: 'default', gridTemplateColumns: 'auto 1fr', borderColor: j.status === 'failed' ? 'var(--red)' : null } },
        h('span', { class: `chip ${['done', 'failed'].includes(j.status) ? '' : 'dot'}`, style: { '--c': JOB_C[j.status] } }, j.status === 'running' || j.status === 'queued' ? 'converting' : j.status),
        h('div', { class: 'nm' }, j.file,
          h('small', { style: { whiteSpace: 'normal' } }, j.status === 'failed' ? j.message : j.status === 'done' ? `Added · ${fmt.bytes(j.sizeOut || 0)} GLB · ${ago(j.created)} ago` : `${j.step || '…'} · ${ago(j.created)}`),
          h('div', { class: 'btn-row', style: { marginTop: '6px', gap: '6px' } },
            j.runUrl ? h('a', { class: 'btn sm ghost', href: j.runUrl, target: '_blank', rel: 'noopener' }, 'GitHub run') : null,
            j.status === 'failed' && j.sha ? h('button', { class: 'btn sm', onclick: () => retryJob(j) }, 'Retry') : null,
            ['done', 'failed'].includes(j.status) ? h('button', { class: 'btn sm ghost', onclick: () => removeJob(j) }, 'Clear') : null))))) : null,
      list.length ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } }, list.map((L) => h('div', { class: 'layer' },
        h('button', { class: 'btn sm icon ghost', 'aria-label': L.visible ? 'Hide layer' : 'Show layer', onclick: async () => {
          viewer.setLayerVisible(L.id, !L.visible);
          if (L.kind === 'import') { const r = await db.get('models', L.id); if (r) { r.visible = L.visible; await db.put('models', r); viewer.layersVer[L.id] = r.updated; } }
          pLayers();
        } }, icon(L.visible ? 'eye' : 'eyeoff')),
        h('div', { class: 'nm' }, h('b', {}, L.name), h('span', {}, `${L.kind === 'plotplan' ? 'Plot plan' : 'Model'} · ${fmt.int(L.objectCount ?? L.meshes.length)} obj${L.kind === 'import' ? ` · ${Object.keys(UNIT_SCALE).find((k) => UNIT_SCALE[k] === L.units) || ''}` : ''}`)),
        L.kind === 'import' ? h('div', { class: 'btn-row', style: { flexWrap: 'nowrap', gap: '4px' } },
          h('button', { class: 'btn sm icon ghost', 'aria-label': 'Layer settings', onclick: () => layerSettings(L) }, icon('gear')),
          h('button', { class: 'btn sm icon ghost', 'aria-label': 'Centre on origin', title: 'Centre on plot plan origin', onclick: () => centerLayer(L) }, icon('target')),
          inlineConfirm({ aria: 'Remove model', question: 'Remove?', yes: 'Remove', onConfirm: async () => {
            await db.del('models', L.id); viewer.removeLayer(L.id); pLayers(); corner();
          } })) : h('span', { class: 'chip' }, 'PDF')))) : h('p', { class: 'dim2', style: { margin: 0 } }, 'No layers yet. Generate a plot plan or import a contractor model.'),
      h('div', { class: 'field' }, h('label', { for: 'tq' }, 'Find object'), h('input', { class: 'inp', id: 'tq', type: 'search', placeholder: 'Tag, line number or name…', value: pLayers.q || '', oninput: (e) => { pLayers.q = e.target.value; drawTree(e.target.value); } })),
      tree);
    drawTree(pLayers.q || '');
  }

  // ---------- Properties ----------
  const RES = [['part', 'Part'], ['component', 'Component'], ['item', 'Item']];
  const resSeg = () => h('div', { class: 'seg', role: 'group', 'aria-label': 'Selection level' }, RES.map(([k, l]) => h('button', { type: 'button', class: viewer.selectRes === k ? 'on' : '', onclick: () => {
    viewer.selectRes = k;
    try { localStorage.setItem('r3d-selres', k); } catch { /* storage blocked */ }
    if (viewer.selected) viewer.select(viewer.selected); else renderPanel();
  } }, l)));
  function pInfo() {
    const sel = viewer.selection;
    const hidden = viewer.hiddenCount();
    const showAllBtn = hidden ? h('button', { class: 'btn sm ghost', onclick: () => { viewer.showAll(); renderPanel(); } }, icon('eye'), `Show all (${fmt.int(hidden)} hidden)`) : null;
    if (!sel.length) return shell('Properties', 'Selection', h('div', { class: 'field' }, h('span', { class: 'lbl' }, 'Select by'), resSeg()), h('p', { class: 'dim2', style: { margin: 0 } }, 'Tap an object in the 3D view. Double-tap zooms to it. Shift/Ctrl-click adds to the selection.'), h('p', { class: 'sub' }, 'Long-press or right-click an object for quick actions.'), showAllBtn ? h('div', { class: 'btn-row' }, showAllBtn) : null);
    const i = viewer.info(sel);
    const one = !!i.block; // a single object inside a merged block
    const targets = viewer.selectionTargets();
    const comp = viewer.selected.userData.comp || viewer.selected.userData.key;
    const mtoMat = project.mtoMat?.[comp] || project.mtoMat?.[viewer.selected.userData.key] || viewer.selected.userData.material || guessMaterial(i.name, i.cat);
    const n3 = (x) => fmt.num(x, 3);
    shell(!one && viewer.selectRes === 'item' && i.owner ? i.owner : i.name, 'Properties',
      one ? null : h('div', { class: 'field' }, h('span', { class: 'lbl' }, 'Select by'), resSeg()),
      h('dl', { class: 'kv' },
        i.type ? [h('dt', {}, 'Type'), h('dd', { class: 'no-i18n' }, i.type)] : null,
        i.owner ? [h('dt', {}, 'Item'), h('dd', { class: 'no-i18n' }, i.owner)] : null,
        h('dt', {}, 'Layer'), h('dd', { class: 'no-i18n' }, i.layer),
        i.block ? [h('dt', {}, 'Block'), h('dd', {}, h('span', { class: 'no-i18n' }, i.block.name), h('small', { style: { marginLeft: '6px' } }, `${fmt.int(i.block.objects)} objects in block`))] : null,
        i.source && i.source !== i.name ? [h('dt', {}, 'Source'), h('dd', { class: 'no-i18n' }, i.source)] : null,
        i.cat ? [h('dt', {}, 'Category'), h('dd', {}, CATS[i.cat]?.label || i.cat)] : null,
        h('dt', {}, 'Parts'), h('dd', {}, fmt.int(i.parts)),
        h('dt', {}, 'Size L×W×H'), h('dd', {}, `${n3(i.size.x)} × ${n3(i.size.z)} × ${n3(i.size.y)} m`),
        h('dt', {}, 'Centre E / N'), h('dd', {}, `${n3(i.center.e)} / ${n3(i.center.n)}`),
        h('dt', {}, 'Elev. bottom / top'), h('dd', {}, `${n3(i.bottom.el)} / ${n3(i.top.el)}`),
        h('dt', {}, 'Volume'), h('dd', {}, i.closed ? `${n3(i.volume)} m³` : h('span', { class: 'dim2' }, 'open surface: no volume')),
        h('dt', {}, 'Surface'), h('dd', {}, `${fmt.num(i.area, 2)} m²`),
        h('dt', {}, 'Triangles'), h('dd', {}, fmt.int(i.tris))),
      one ? null : h('div', { class: 'field' }, h('label', { for: 'mm' }, 'MTO material'), h('select', { class: 'inp', id: 'mm', onchange: async (e) => {
        project.mtoMat = { ...(project.mtoMat || {}), [comp]: e.target.value };
        await db.put('projects', project);
      } }, Object.entries(MATERIALS).map(([k, v]) => h('option', { value: k, selected: k === mtoMat }, v.label)))),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn sm', onclick: () => viewer.fit(targets) }, icon('focus'), 'Zoom'),
        h('button', { class: 'btn sm ghost', onclick: () => { viewer.isolate(sel); renderPanel(); } }, one ? 'Isolate block' : 'Isolate'),
        h('button', { class: 'btn sm ghost', onclick: () => { viewer.setVisible(sel, false); renderPanel(); } }, icon('eyeoff'), one ? 'Hide block' : 'Hide'),
        h('button', { class: 'btn sm ghost', onclick: () => { const b = viewer.boundsOf(targets); b.expandByScalar(Math.max(0.5, b.getSize(new THREE.Vector3()).length() * 0.15)); viewer.setSection(true, b); viewer.fit(targets); toast('Section box set around the selection.', 'ok'); } }, icon('section'), 'Section'),
        showAllBtn));
  }
  offs.push(viewer.on('select', () => { if (panel === 'info' || panel === 'layers') renderPanel(); else if (viewer.selected && window.innerWidth > 760 && !panel) openPanel('info'); }));
  offs.push(viewer.on('visibility', () => { if (panel === 'info') renderPanel(); }));
  let strayShown = 0;
  offs.push(viewer.on('stragglers', (n) => { if (n !== strayShown) { strayShown = n; toast(`Ignored ${n} far-away object${n === 1 ? '' : 's'} when framing the view.`, 'info'); } }));

  // ---------- Measure ----------
  const M = viewer.measure;
  const MODES = [['distance', 'Distance', 'ruler'], ['point', 'Point', 'target'], ['min', 'Shortest', 'zap']];
  const HINT = {
    distance: 'Tap the first point, then the second. Points snap to corners (■), edges (▲) and faces (●). Result: true distance, horizontal H, vertical V and ΔE / ΔN.',
    point: 'Tap a point to read its coordinates (E, N, Elevation) in the model’s site system.',
    min: 'Tap the first object, then the second. Shows the shortest clear distance between them.',
  };
  function pMeasure() {
    const items = M.items;
    const u = (d, signed) => M.fmt(d, signed);
    shell('Measure', 'Distance',
      h('div', { class: 'seg seg-wide', role: 'group', 'aria-label': 'Measure mode' }, MODES.map(([k, l, ic]) => h('button', { type: 'button', class: M.mode === k ? 'on' : '', onclick: () => { M.setMode(k); pMeasure(); } }, icon(ic), l))),
      h('div', { class: 'note' }, HINT[M.mode], M.pending ? h('b', { style: { display: 'block', marginTop: '6px' } }, M.mode === 'min' ? 'First object picked: tap the second.' : 'First point placed: tap the second.') : null),
      h('div', { class: 'm-opts' },
        h('div', { class: 'seg', role: 'group', 'aria-label': 'Units' }, [['m', 'm'], ['mm', 'mm']].map(([k, l]) => h('button', { type: 'button', class: `no-i18n ${M.units === k ? 'on' : ''}`, onclick: () => { M.setUnits(k); pMeasure(); } }, l))),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: M.snap, onchange: (e) => { M.snap = e.target.checked; } }), 'Snap')),
      items.length ? h('div', { class: 'clist' }, items.map((r, i) => h('div', { class: 'citem m-item', onclick: () => M.focus(r.id) },
        h('span', { class: 'id', style: { color: 'var(--hot)' } }, `M${i + 1}`),
        r.kind === 'point'
          ? h('div', { class: 'nm' }, h('span', { class: 'no-i18n' }, `E ${fmt.num(r.a.site.e, 3)}  N ${fmt.num(r.a.site.n, 3)}`), h('small', {}, `EL ${fmt.num(r.a.site.el, 3)} m`))
          : h('div', { class: 'nm' }, h('b', { class: 'm-val' }, u(r.d)),
            h('small', {}, `H ${u(r.dh)} · V ${u(r.dv, true)}`),
            h('small', {}, `ΔE ${u(r.de, true)} · ΔN ${u(r.dn, true)}`),
            r.kind === 'min' ? h('small', { class: 'no-i18n' }, `${r.names[0]} ↔ ${r.names[1]}`) : null),
        h('button', { class: 'btn sm icon ghost', 'aria-label': 'Delete measurement', onclick: (e) => { e.stopPropagation(); M.remove(r.id); } }, icon('trash'))))) : null,
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn sm ghost', disabled: !items.length && !M.pending, onclick: () => M.undo() }, 'Undo'),
        h('button', { class: 'btn sm ghost', disabled: !items.length, onclick: () => M.clear() }, icon('trash'), 'Clear'),
        h('button', { class: 'btn sm ghost', disabled: !items.length, onclick: () => exportMeasures() }, icon('download'), 'CSV'),
        h('button', { class: 'btn sm', onclick: () => toolClick('measure') }, icon('check'), 'Done')));
  }
  function exportMeasures() {
    const rows = [['No', 'Type', 'Distance (m)', 'H (m)', 'V (m)', 'dE (m)', 'dN (m)', 'A E', 'A N', 'A Elev', 'B E', 'B N', 'B Elev']];
    M.items.forEach((r, i) => {
      const s = (p) => (p ? [p.site.e, p.site.n, p.site.el].map((x) => x.toFixed(4)) : ['', '', '']);
      rows.push([`M${i + 1}`, r.kind, r.d?.toFixed(4) ?? '', r.dh?.toFixed(4) ?? '', r.dv?.toFixed(4) ?? '', r.de?.toFixed(4) ?? '', r.dn?.toFixed(4) ?? '', ...s(r.a), ...s(r.b)]);
    });
    const csv = rows.map((r) => r.join(',')).join('\n');
    download(new Blob([csv], { type: 'text/csv' }), `${(project.code || 'project').replace(/[^\w-]+/g, '_')}_Measure_${fmt.today()}.csv`);
  }
  offs.push(M.on(() => { if (panel === 'measure') pMeasure(); }));

  // ---------- Section ----------
  function pSection() {
    const full = viewer.boundsOf();
    if (full.isEmpty()) return shell('Section box', 'Clipping', h('p', { class: 'dim2' }, 'Load a model first.'));
    const pad = full.getSize(new THREE.Vector3()).multiplyScalar(0.02);
    full.expandByVector(pad);
    const cur = viewer.section.on ? viewer.section.box.clone() : full.clone();
    const axes = [['x', 'East–West'], ['y', 'Elevation'], ['z', 'North–South']];
    const apply = () => viewer.setSection(true, cur);
    const sliders = axes.map(([a, l]) => {
      const span = full.max[a] - full.min[a];
      const mk = (which) => h('input', { type: 'range', min: 0, max: 1000, value: Math.round(((cur[which][a] - full.min[a]) / span) * 1000), 'aria-label': `${l} ${which}`, oninput: (e) => {
        cur[which][a] = full.min[a] + (e.target.value / 1000) * span;
        if (cur.min[a] > cur.max[a] - span * 0.002) { if (which === 'min') cur.min[a] = cur.max[a] - span * 0.002; else cur.max[a] = cur.min[a] + span * 0.002; }
        apply();
      } });
      return h('div', { class: 'field' }, h('label', {}, l), mk('min'), mk('max'));
    });
    shell('Section box', 'Clipping',
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: viewer.section.on, onchange: (e) => { viewer.setSection(e.target.checked, cur); } }), 'Enable section box'),
      sliders,
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn sm', disabled: !viewer.selected, onclick: () => { const b = viewer.boundsOf(viewer.selection); b.expandByScalar(Math.max(0.5, b.getSize(new THREE.Vector3()).length() * 0.15)); viewer.setSection(true, b); pSection(); viewer.fit(viewer.selection); } }, 'Box around selection'),
        h('button', { class: 'btn sm ghost', onclick: () => { viewer.setSection(false); pSection(); } }, 'Reset')));
  }

  // ---------- Viewpoints ----------
  async function pViews() {
    const vps = (await db.byProject('viewpoints', project.id)).sort((a, b) => (a.created || 0) - (b.created || 0));
    shell('Viewpoints', 'Saved views',
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn sm primary', onclick: async () => {
          const v = await formDialog({ title: 'Save viewpoint', fields: [{ id: 'name', label: 'Name', value: `View ${vps.length + 1}`, required: true, span: true }, { id: 'comment', label: 'Review comment', type: 'textarea', span: true }] });
          if (!v) return;
          await db.put('viewpoints', { id: uid('v'), projectId: project.id, name: v.name, comment: v.comment, camera: viewer.getCamera(), thumb: viewer.snapshot(320), section: viewer.section.on ? [viewer.section.box.min.toArray(), viewer.section.box.max.toArray()] : null, created: Date.now() });
          pViews();
        } }, icon('camera'), 'Save current view'),
        vps.length > 1 ? h('button', { class: 'btn sm mag', onclick: () => runMotion('tour', false) }, icon('play'), 'Fly-through') : null),
      vps.length ? h('div', { class: 'vp-grid' }, vps.map((v) => h('div', { class: 'vp', role: 'button', tabindex: 0, onclick: () => { viewer.setCamera(v.camera); viewer.setSection(!!v.section, v.section ? new THREE.Box3(new THREE.Vector3(...v.section[0]), new THREE.Vector3(...v.section[1])) : undefined); if (v.comment) toast(v.comment, 'info', v.name.toUpperCase()); } },
        h('img', { src: v.thumb, alt: v.name }), h('b', {}, v.name),
        h('button', { class: 'btn sm ghost', style: { minHeight: '24px' }, onclick: async (e) => { e.stopPropagation(); await db.del('viewpoints', v.id); pViews(); } }, 'Delete')))) : h('p', { class: 'dim2', style: { margin: 0 } }, 'Save views of areas to discuss with the contractor. Two or more views make a fly-through.'));
  }

  // ---------- Clash ----------
  async function pClash() {
    const tests = (await db.byProject('clashtests', project.id)).sort((a, b) => b.created - a.created);
    const layers = [...viewer.layers.values()];
    const opts = [{ v: 'all', l: 'All visible layers' }, ...layers.map((L) => ({ v: L.id, l: L.name }))];
    const imports = layers.filter((L) => L.kind === 'import');
    const big = imports.slice().sort((p, q) => q.meshes.length - p.meshes.length)[0];
    const cfg = pClash.cfg && layers.some((L) => L.id === pClash.cfg.a) ? pClash.cfg : (pClash.cfg = big && big.meshes.length >= 400
      ? { a: big.id, b: big.id, mode: 'hard', tol: 5, same: false, item: true }
      : { a: layers.find((L) => L.kind === 'plotplan')?.id || 'all', b: imports[0]?.id || 'all', mode: 'hard', tol: 5, same: false, item: true });
    const tolIn = h('input', { class: 'inp mono', id: 'ct', type: 'number', min: 0, step: 1, value: cfg.tol, oninput: (e) => { cfg.tol = Number(e.target.value); } });
    const prog = h('div', { class: 'progress', hidden: true }, h('i'));
    const sel = (id, val, key) => h('select', { class: 'inp', id, onchange: (e) => { cfg[key] = e.target.value; } }, opts.map((o) => h('option', { value: o.v, selected: o.v === val }, o.l)));
    const results = h('div', { class: 'clist' });
    let current = lastClash && tests.find((t) => t.id === lastClash) || tests[0] || null;

    const drawResults = () => {
      results.innerHTML = '';
      if (!current) return;
      const open = current.results.filter((r) => r.status !== 'Resolved' && r.status !== 'Approved').length;
      results.append(h('div', { class: 'panel-title', style: { margin: '4px 0 2px' } }, h('div', { class: 'lbl' }, h('span', {}, `${current.name} · ${current.results.length} clashes · ${open} open`), current.touches ? h('small', { style: { display: 'block', marginTop: '3px', textTransform: 'none', letterSpacing: 0 } }, `${fmt.int(current.touches)} touching contacts ignored`) : null),
        h('button', { class: 'btn sm ghost', onclick: () => exportClash(current) }, icon('download'), 'XLSX')));
      if (!current.results.length) results.append(h('p', { class: 'dim2', style: { margin: 0 } }, `No clashes found (${fmt.int(current.pairsTested)} pairs tested).`));
      current.results.slice(0, 400).forEach((r) => {
        const row = h('div', { class: `citem ${r.n === current.focus ? 'on' : ''}`, onclick: () => focusClash(current, r) },
          h('span', { class: 'id' }, `#${fmt.pad(r.n)}`),
          h('div', { class: 'nm' }, h('span', { class: 'no-i18n' }, `${r.aName} ✕ ${r.bName}`), h('small', {}, `${r.type}${r.type === 'Clearance' ? ` · ${fmt.num(r.distance * 1000, 0)} mm` : ''} · E ${fmt.num(r.point[0], 1)} N ${fmt.num(-r.point[2], 1)} EL ${fmt.num(r.point[1], 2)}`)),
          h('select', { class: 'inp', style: { width: '108px', minHeight: '28px', fontSize: '12px', color: STATUS_C[r.status], borderLeftColor: STATUS_C[r.status] }, 'aria-label': 'Clash status', onclick: (e) => e.stopPropagation(), onchange: async (e) => { r.status = e.target.value; await db.put('clashtests', current); drawResults(); } },
            STATUS.map((s) => h('option', { value: s, selected: s === r.status }, s))));
        results.append(row);
      });
    };
    shell('Clash detective', 'Interference check',
      h('div', { class: 'form-grid', style: { gridTemplateColumns: '1fr' } },
        h('div', { class: 'field' }, h('label', { for: 'ca' }, 'Selection A'), sel('ca', cfg.a, 'a')),
        h('div', { class: 'field' }, h('label', { for: 'cb' }, 'Selection B'), sel('cb', cfg.b, 'b')),
        h('div', { class: 'form-grid', style: { gridTemplateColumns: '1fr 1fr' } },
          h('div', { class: 'field' }, h('label', { for: 'cm' }, 'Type'), h('select', { class: 'inp', id: 'cm', onchange: (e) => {
            cfg.mode = e.target.value;
            if (cfg.mode === 'clearance' && cfg.tol === 5) cfg.tol = 50;
            if (cfg.mode === 'hard' && cfg.tol === 50) cfg.tol = 5;
            tolIn.value = cfg.tol;
          } }, h('option', { value: 'hard', selected: cfg.mode === 'hard' }, 'Hard'), h('option', { value: 'clearance', selected: cfg.mode === 'clearance' }, 'Clearance'))),
          h('div', { class: 'field' }, h('label', { for: 'ct', title: 'Hard: contact and penetration up to this depth are ignored. Clearance: report gaps smaller than this.' }, 'Tolerance (mm)'), tolIn)),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: cfg.item, onchange: (e) => { cfg.item = e.target.checked; } }), 'Ignore clashes inside the same item (pipe branch, equipment)'),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: cfg.same, onchange: (e) => { cfg.same = e.target.checked; } }), 'Ignore clashes inside the same layer')),
      h('button', { class: 'btn primary', onclick: async (e) => {
        const btn = e.currentTarget;
        const pick = (k) => (k === 'all' ? viewer.meshes() : viewer.meshes({ layerIds: [k] }));
        const A = pick(cfg.a), B = cfg.a === cfg.b ? A : pick(cfg.b);
        if (!A.length || !B.length) return toast('Both selections need visible objects.', 'warn');
        btn.disabled = true; prog.hidden = false;
        const t0 = performance.now();
        try {
          const res = await runClash({ setA: A, setB: B, mode: cfg.mode, tolerance: cfg.tol / 1000, ignoreSameLayer: cfg.same && cfg.a !== cfg.b, ignoreSameItem: cfg.item, onProgress: (p) => { prog.firstChild.style.width = `${p * 100}%`; } });
          const nm = (k) => (k === 'all' ? 'All' : viewer.layers.get(k)?.name || k);
          const test = { id: uid('c'), projectId: project.id, name: `${cfg.mode === 'hard' ? `Hard ${cfg.tol} mm` : `Clearance ${cfg.tol} mm`} · ${nm(cfg.a)} vs ${nm(cfg.b)}`, ...cfg, created: Date.now(), results: res.results, pairsTested: res.pairsTested, touches: res.touches || 0, seconds: (performance.now() - t0) / 1000 };
          await db.put('clashtests', test);
          lastClash = test.id; current = test;
          toast(`${res.results.length} clashes · ${fmt.int(res.pairsTested)} pairs · ${test.seconds.toFixed(1)} s`, res.results.length ? 'warn' : 'ok', 'Clash test');
          pClash();
        } catch (err) { console.error(err); toast(err.message, 'err'); } finally { btn.disabled = false; prog.hidden = true; }
      } }, icon('zap'), 'Run clash test'),
      prog,
      tests.length > 1 ? h('div', { class: 'field' }, h('label', { for: 'cs' }, 'Saved tests'), h('select', { class: 'inp', id: 'cs', onchange: (e) => { current = tests.find((t) => t.id === e.target.value); lastClash = current.id; viewer.clearHighlights(); drawResults(); } },
        tests.map((t) => h('option', { value: t.id, selected: t === current }, `${fmt.date(t.created)} · ${t.name} (${t.results.length})`)))) : null,
      results,
      current ? h('button', { class: 'btn sm danger', onclick: async () => { await db.del('clashtests', current.id); lastClash = null; viewer.clearHighlights(); pClash(); } }, icon('trash'), 'Delete this test') : null);
    drawResults();
  }
  function focusClash(test, r) {
    const a = viewer.findByKey(r.aKey), b = viewer.findByKey(r.bKey);
    if (!a || !b) return toast('Objects of this clash are no longer loaded (model changed?).', 'warn');
    test.focus = r.n;
    viewer.select(null);
    const ga = viewer.groupOf(a, 'component'), gb = viewer.groupOf(b, 'component');
    viewer.highlightPair(ga, gb);
    viewer.clearLabels('clash');
    viewer.addLabel(new THREE.Vector3(...r.point), `#${fmt.pad(r.n)} ${r.type}`, 'clash');
    viewer.fit([...ga, ...gb]);
    drawer.querySelectorAll('.citem').forEach((el) => el.classList.toggle('on', el.querySelector('.id')?.textContent === `#${fmt.pad(r.n)}`));
  }
  function exportClash(t) {
    const blob = buildXlsx([{
      name: 'Clash Report', title: `${project.code || ''} ${project.name} — ${t.name} (${fmt.date(t.created)})`,
      columns: [
        { header: 'Clash #', key: 'n', type: 'n', dp: 0, width: 9 }, { header: 'Type', key: 'type', width: 12 },
        { header: 'Object A', key: 'aName', width: 30 }, { header: 'Layer A', key: (r) => viewer.layers.get(r.aLayer)?.name || r.aLayer, width: 24 },
        { header: 'Object B', key: 'bName', width: 30 }, { header: 'Layer B', key: (r) => viewer.layers.get(r.bLayer)?.name || r.bLayer, width: 24 },
        { header: 'Distance (mm)', key: (r) => (r.type === 'Clearance' ? r.distance * 1000 : 0), type: 'n', dp: 0, width: 13 },
        { header: 'East (m)', key: (r) => r.point[0], type: 'n', width: 11 }, { header: 'North (m)', key: (r) => -r.point[2], type: 'n', width: 11 }, { header: 'Elev (m)', key: (r) => r.point[1], type: 'n', width: 10 },
        { header: 'Status', key: 'status', width: 11 }, { header: 'Note', key: 'note', width: 30 },
      ],
      rows: t.results,
    }]);
    download(blob, `${(project.code || 'project').replace(/[^\w-]+/g, '_')}_Clash_${fmt.today()}.xlsx`);
  }

  // ---------- MTO ----------
  let lastMTO = null;
  function exportMTO() {
    if (!lastMTO) return toast('Run the calculation first.', 'warn');
    const blob = buildXlsx([{
      name: 'MTO', title: `${project.code || ''} ${project.name} — Material Take-Off from 3D (${fmt.date(fmt.today())})`,
      columns: [
        { header: 'No', key: (r) => lastMTO.rows.indexOf(r) + 1, type: 'n', dp: 0, width: 6 }, { header: 'Layer', key: 'layer', width: 24 }, { header: 'Object / Tag', key: 'name', width: 40 }, { header: 'Parts', key: 'parts', type: 'n', dp: 0, width: 7 },
        { header: 'Category', key: (r) => CATS[r.cat]?.label || '', width: 18 }, { header: 'Material', key: (r) => MATERIALS[r.material]?.label, width: 14 },
        { header: 'L (m)', key: 'L', type: 'n', width: 9 }, { header: 'W (m)', key: 'W', type: 'n', width: 9 }, { header: 'H (m)', key: 'H', type: 'n', width: 9 },
        { header: 'Area (m²)', key: 'area', type: 'n', width: 11 }, { header: 'Volume (m³)', key: 'volume', type: 'n', dp: 3, width: 12 },
        { header: 'Density (kg/m³)', key: 'density', type: 'n', dp: 0, width: 14 }, { header: 'Weight (kg)', key: 'weight', type: 'n', dp: 0, width: 12 },
        { header: 'Closed solid', key: (r) => (r.closed ? 'YES' : 'NO – area only'), width: 15 },
      ],
      rows: lastMTO.rows,
    }, {
      name: 'Summary', title: 'Summary by material',
      columns: [{ header: 'Material', key: (s) => MATERIALS[s.material]?.label, width: 22 }, { header: 'Components', key: 'count', type: 'n', dp: 0, width: 12 }, { header: 'Volume (m³)', key: 'volume', type: 'n', dp: 3, width: 13 }, { header: 'Area (m²)', key: 'area', type: 'n', width: 13 }, { header: 'Weight (t)', key: (s) => s.weight / 1000, type: 'n', dp: 3, width: 12 }, { header: 'Open meshes', key: 'open', type: 'n', dp: 0, width: 12 }],
      rows: lastMTO.summary,
    }]);
    download(blob, `${(project.code || 'project').replace(/[^\w-]+/g, '_')}_MTO_${fmt.today()}.xlsx`);
  }
  function pMTO() {
    const dens = { concrete: 2400, steel: 7850, ...(project.densities || {}) };
    const layers = [...viewer.layers.values()];
    let scope = 'all';
    const prog = h('div', { class: 'progress', hidden: true }, h('i'));
    const out = h('div', { class: 'mto' });
    const draw = () => {
      out.replaceChildren();
      if (lastMTO) {
        out.append(mtoResult(lastMTO, {
          onExport: exportMTO,
          onPick: (r) => { const m = viewer.findByKey(r.key); if (m) { viewer.select(m, { res: 'component' }); viewer.fit(viewer.selection); } },
        }));
      } else {
        out.append(h('div', { class: 'mto-empty' }, icon('calc'), h('p', {}, 'Calculates the volume and weight of concrete and steel from the 3D model, per object and per layer.')));
      }
    };
    const run = async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true; prog.hidden = false; prog.firstChild.style.width = '0%';
      project.densities = dens; await db.put('projects', project);
      const meshes = scope === 'all' ? viewer.meshes() : viewer.meshes({ layerIds: [scope] });
      try {
        lastMTO = await runMTO(meshes, { densities: dens, overrides: new Map(Object.entries(project.mtoMat || {})), layerName: (id) => viewer.layers.get(id)?.name || id, onProgress: (p) => { prog.firstChild.style.width = `${p * 100}%`; } });
        draw();
      } finally { btn.disabled = false; prog.hidden = true; }
    };
    shell('Quantities', 'Material take-off',
      h('div', { class: 'field' }, h('label', { for: 'ms' }, 'Scope'),
        h('select', { class: 'inp', id: 'ms', onchange: (e) => { scope = e.target.value; } }, h('option', { value: 'all' }, 'All visible objects'), layers.map((L) => h('option', { value: L.id }, L.name)))),
      h('details', { class: 'mto-set' }, h('summary', {}, 'Density (kg/m³)'),
        h('div', { class: 'form-grid', style: { gridTemplateColumns: '1fr 1fr' } },
          h('div', { class: 'field' }, h('label', { for: 'dc' }, 'Concrete'), h('input', { class: 'inp mono', id: 'dc', type: 'number', value: dens.concrete, oninput: (e) => { dens.concrete = Number(e.target.value); } })),
          h('div', { class: 'field' }, h('label', { for: 'dsx' }, 'Steel'), h('input', { class: 'inp mono', id: 'dsx', type: 'number', value: dens.steel, oninput: (e) => { dens.steel = Number(e.target.value); } })))),
      h('button', { class: 'btn primary', style: { width: '100%' }, onclick: run }, icon('calc'), 'Calculate quantities'),
      prog, out,
      h('details', { class: 'mto-how' }, h('summary', {}, 'How to read the result'),
        h('p', {}, 'Volumes come from closed triangle meshes (divergence theorem); weight = volume × density.'),
        h('p', {}, 'Plot plan tanks, vessels, equipment and buildings are envelopes (space, not material), so they count as Other. Foundations, paving and bund walls count as concrete.'),
        h('p', {}, 'Contractor objects are classified by name. Change any object in Properties.')));
    draw();
  }

  // ---------- Motion ----------
  async function runMotion(kind, record, opts = {}) {
    motion?.stop();
    openPanel(window.innerWidth <= 760 ? null : panel);
    let mime = null;
    if (record) { try { mime = viewer.startRecording(); } catch (e) { toast(e.message, 'err'); record = false; } }
    if (record) renderRail();
    await new Promise((res) => {
      if (kind === 'build') {
        const L = viewer.layers.get(opts.layerId) || [...viewer.layers.values()].find((x) => x.kind === 'plotplan');
        if (!L) { toast('Generate a plot plan model first.', 'warn'); return res(); }
        motion = playBuildUp(viewer, L, { duration: opts.duration || 9, onDone: res });
      } else if (kind === 'orbit') motion = playOrbit(viewer, { duration: opts.duration || 12, onDone: res });
      else if (kind === 'tour') db.byProject('viewpoints', project.id).then((v) => { motion = playTour(viewer, v.sort((a, b) => a.created - b.created), { onDone: res }); });
    });
    motion = null;
    if (record) {
      const blob = await viewer.stopRecording();
      if (blob?.size) {
        const extn = mime.includes('mp4') ? 'mp4' : 'webm';
        download(blob, `${(project.code || 'project').replace(/[^\w-]+/g, '_')}_${kind}_${fmt.today()}.${extn}`);
        toast(`Video saved (${fmt.bytes(blob.size)}, ${extn.toUpperCase()}).`, 'ok', 'Recorded');
      }
    }
    corner();
  }
  function pMotion() {
    const pls = [...viewer.layers.values()].filter((L) => L.kind === 'plotplan');
    const o = { layerId: pls[0]?.id, duration: 9, record: false };
    shell('Motion & video', 'Cinematics',
      pls.length ? h('div', { class: 'field' }, h('label', { for: 'ml' }, 'Plot plan layer'), h('select', { class: 'inp', id: 'ml', onchange: (e) => { o.layerId = e.target.value; } }, pls.map((L) => h('option', { value: L.id }, L.name)))) : null,
      h('div', { class: 'field' }, h('label', { for: 'md' }, 'Duration (s)'), h('input', { type: 'range', id: 'md', min: 5, max: 30, value: 9, oninput: (e) => { o.duration = +e.target.value; e.target.nextSibling.textContent = `${e.target.value} s`; } }), h('span', { class: 'mono dim2' }, '9 s')),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', onchange: (e) => { o.record = e.target.checked; } }), h('span', { class: 'rec-dot' }), 'Record to video file'),
      h('div', { style: { display: 'grid', gap: '8px' } },
        h('button', { class: 'btn primary', disabled: !pls.length, onclick: () => runMotion('build', o.record, o) }, icon('play'), 'Plot plan build-up'),
        h('button', { class: 'btn mag', onclick: () => runMotion('orbit', o.record, { duration: Math.max(8, o.duration) }) }, icon('orbit'), '360° orbit'),
        h('button', { class: 'btn', onclick: () => runMotion('tour', o.record) }, icon('camera'), 'Viewpoint fly-through'),
        h('button', { class: 'btn ghost', onclick: () => motion?.stop() }, 'Stop')),
      h('p', { class: 'mono dim', style: { margin: 0, fontSize: '11px' } }, 'Video is captured from the 3D canvas at its current size (MP4 on Safari/Chrome, WebM elsewhere). Rotate the phone to landscape for a wide clip.'));
  }

  // ---------- radial quick actions (Bencho radial menu): long-press on touch, right-click with a mouse ----------
  const cv = viewer.renderer.domElement;
  let radial = null, press = null, ring = null, rDown = null;
  const closeRadial = () => {
    if (!radial) return;
    const r = radial; radial = null;
    r.classList.remove('open');
    document.removeEventListener('pointerdown', r._out, true);
    document.removeEventListener('keydown', r._key);
    setTimeout(() => r.remove(), 220);
  };
  const sectionAround = (targets) => { const b = viewer.boundsOf(targets); b.expandByScalar(Math.max(0.5, b.getSize(new THREE.Vector3()).length() * 0.15)); viewer.setSection(true, b); viewer.fit(targets); };
  const refreshInfo = () => { if (panel === 'info' || panel === 'layers') renderPanel(); };
  function openRadial(x, y, hit) {
    closeRadial();
    viewer.select(hit.object, { hit });
    const acts = [
      ['focus', 'Zoom to', () => viewer.fit(viewer.selectionTargets())],
      ['target', 'Isolate', () => { viewer.isolate(viewer.selection); refreshInfo(); }],
      ['eyeoff', 'Hide', () => { viewer.setVisible(viewer.selection, false); refreshInfo(); }],
      ['section', 'Section box', () => { sectionAround(viewer.selectionTargets()); if (panel === 'section') renderPanel(); }],
      ['info', 'Properties', () => openPanel('info')],
      viewer.hiddenCount() ? ['eye', 'Show all', () => { viewer.showAll(); refreshInfo(); }] : null,
    ].filter(Boolean);
    const R = 76, M = R + 40;
    x = Math.max(M, Math.min(innerWidth - M, x));
    y = Math.max(M, Math.min(innerHeight - M - 32, y));
    const lbl = h('span', { class: 'radial-lbl', style: { transform: 'translate(-50%, 112px)' } });
    const el = h('div', { class: 'radial', role: 'menu', 'aria-label': 'Quick actions', style: { left: `${x}px`, top: `${y}px` } }, h('i', { class: 'radial-ring' }), h('i', { class: 'radial-hub' }));
    acts.forEach(([ic, label, run], i) => {
      const a = -Math.PI / 2 + (i / acts.length) * Math.PI * 2;
      const b = h('button', { type: 'button', class: 'radial-btn', role: 'menuitem', 'aria-label': label, style: { '--x': `${(Math.cos(a) * R).toFixed(1)}px`, '--y': `${(Math.sin(a) * R).toFixed(1)}px`, '--i': i },
        onclick: (e) => { e.stopPropagation(); closeRadial(); run(); } }, icon(ic));
      const show = () => { lbl.textContent = label; lbl.classList.add('on'); el.querySelectorAll('.radial-btn.on').forEach((n) => n.classList.remove('on')); b.classList.add('on'); };
      b.addEventListener('pointerenter', show);
      b.addEventListener('focus', show);
      el.append(b);
    });
    el.append(lbl);
    el._out = (e) => { if (!el.contains(e.target)) closeRadial(); };
    el._key = (e) => {
      if (e.key === 'Escape') return closeRadial();
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft' && e.key !== 'Tab') return;
      e.preventDefault();
      const bs = [...el.querySelectorAll('.radial-btn')];
      const i = bs.indexOf(document.activeElement);
      bs[(i + (e.key === 'ArrowLeft' || (e.key === 'Tab' && e.shiftKey) ? -1 : 1) + bs.length) % bs.length].focus();
    };
    document.body.append(el);
    radial = el;
    requestAnimationFrame(() => { el.classList.add('open'); el.querySelector('.radial-btn')?.focus({ preventScroll: true, focusVisible: false }); });
    setTimeout(() => { document.addEventListener('pointerdown', el._out, true); document.addEventListener('keydown', el._key); }, 0);
  }
  const endPress = () => { clearTimeout(press?.t); press = null; if (ring) { const r = ring; ring = null; r.classList.remove('run'); setTimeout(() => r.remove(), 160); } };
  const onDown = (e) => {
    if (e.button === 2) rDown = { x: e.clientX, y: e.clientY };
    if (e.pointerType !== 'touch' || viewer.mode === 'measure') return;
    endPress();
    if (!e.isPrimary) return;
    press = { x: e.clientX, y: e.clientY, t: setTimeout(() => {
      const p = press; endPress();
      const hit = p && viewer.pick(p.x, p.y);
      if (hit) { navigator.vibrate?.(8); openRadial(p.x, p.y, hit); }
    }, 480) };
    ring = h('i', { class: 'press-ring', style: { left: `${e.clientX}px`, top: `${e.clientY}px` } });
    document.body.append(ring);
    requestAnimationFrame(() => ring?.classList.add('run'));
  };
  const onMove = (e) => { if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 8) endPress(); };
  const onCtx = (e) => {
    e.preventDefault();
    if (viewer.mode === 'measure' || e.pointerType === 'touch') return;
    if (rDown && Math.hypot(e.clientX - rDown.x, e.clientY - rDown.y) > 6) return; // that was a right-drag pan
    const hit = viewer.pick(e.clientX, e.clientY);
    if (hit) openRadial(e.clientX, e.clientY, hit);
  };
  cv.addEventListener('pointerdown', onDown);
  cv.addEventListener('pointermove', onMove);
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) cv.addEventListener(ev, endPress);
  cv.addEventListener('contextmenu', onCtx);
  offs.push(() => {
    closeRadial(); endPress();
    cv.removeEventListener('pointerdown', onDown); cv.removeEventListener('pointermove', onMove); cv.removeEventListener('contextmenu', onCtx);
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) cv.removeEventListener(ev, endPress);
  });

  // ---------- boot ----------
  renderRail();
  const changed = await syncLayers();
  buildIfEmpty();
  function buildIfEmpty() {
    if (!viewer.layers.size) {
      viewer.setHud('No models loaded', 'Import a model or generate a plot plan');
      openPanel('layers');
    }
  }
  if (state.playPlan && viewer.layers.has(`pp_${state.playPlan}`)) {
    const id = `pp_${state.playPlan}`;
    state.playPlan = null;
    viewer.fit(null, { dur: 0 });
    runMotion('build', false, { layerId: id, duration: 9 });
  } else if (changed || !viewer._fitted) {
    viewer.fit(null, { dir: new THREE.Vector3(1, 0.8, 1), dur: 0 });
  }
  viewer._fitted = true;
  if (state.openPanel) { const p = state.openPanel; state.openPanel = null; openPanel(p); }
  corner();
  offs.push(viewer.on('layers', corner), viewer.on('mode', corner));
  let jobsRaf = 0;
  const onJobs = () => { cancelAnimationFrame(jobsRaf); jobsRaf = requestAnimationFrame(() => { if (panel === 'layers') pLayers(); }); };
  const onModel = async (e) => {
    if (e.detail?.projectId !== project.id) return;
    await syncLayers();
    const ids = e.detail.modelIds || [];
    const meshes = ids.flatMap((id) => viewer.layers.get(id)?.meshes || []);
    viewer.setHud('');
    // first thing in the scene → frame the whole scene (also resizes the grid); otherwise go to the new model
    viewer.fit(meshes.length && viewer.layers.size > ids.length ? meshes : null);
    if (panel === 'layers') pLayers();
    corner();
  };
  window.addEventListener('nexus:jobs', onJobs);
  window.addEventListener('nexus:model-added', onModel);
  offs.push(() => window.removeEventListener('nexus:jobs', onJobs), () => window.removeEventListener('nexus:model-added', onModel));

  return () => {
    motion?.stop();
    p4d.dispose();
    if (viewer.recording) viewer.stopRecording();
    // leave a cover picture on the project card (best effort — never blocks leaving the view)
    let coverSaved;
    try {
      const cover = viewer.meshes().length ? viewer.coverShot(640) : null;
      if (cover) coverSaved = db.get('projects', project.id).then((cur) => cur && db.put('projects', { ...cur, thumb: cover })).catch(() => {});
    } catch { /* WebGL context lost, etc. */ }
    viewer.clearHighlights();
    viewer.setMode('select');
    offs.forEach((f) => f());
    clearActivity('hud');
    viewer.setInset({});
    viewer.host.remove();
    return coverSaved; // the router waits for it, so the project list already shows the new cover
  };
}
