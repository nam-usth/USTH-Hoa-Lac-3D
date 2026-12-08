// USTH Hoa Lac campus: Three.js viewer for the scene exported by campus/export_web.py.
//
// Coordinates: the data is in Blender metres (x east-ish, y north-ish, z up).
// glTF is Y-up, so a Blender point (x, y, z) is (x, z, -y) here; trees.json and
// scene.json keep Blender coordinates and go through toThree().
//
// Every building is one mesh named by its id (scene.json "buildings"), with
// { building_id, label, group } in userData. window.campus exposes the scene,
// the building table and select(id) for later game / virtual-tour code.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const HAZE = new THREE.Color(0.88, 0.93, 0.96);              // linear, as in the Blender scene
const SUN_DIR = new THREE.Vector3(-0.620, 0.743, 0.251);      // towards the sun (Blender az -68, el 42)
const HOVER = new THREE.Color(0.25, 0.35, 0.45);
const PICKED = new THREE.Color(0.95, 0.45, 0.08);

const toThree = (x, y, z = 0) => new THREE.Vector3(x, z, -y);
// scene.json is always fetched fresh; it carries the export time, which then
// versions the other data files so a re-export is never hidden by the cache
let dataVersion = 0;
const url = (f) => `${f}?v=${dataVersion}`;

// ------------------------------------------------------------------ renderer

const view = document.getElementById('view');
const renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.0;
view.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = HAZE.clone();
scene.fog = new THREE.Fog(HAZE.clone(), 1500, 26000);

const camera = new THREE.PerspectiveCamera(30, window.innerWidth / window.innerHeight, 1, 80000);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.screenSpacePanning = false;     // pan along the ground
controls.maxPolarAngle = THREE.MathUtils.degToRad(86);
controls.minDistance = 15;
controls.maxDistance = 9000;

// lights: hemisphere fill + one shadow-casting sun over the campus
scene.add(new THREE.HemisphereLight(0xdfeefa, 0x6d7a52, 1.1));
const sun = new THREE.DirectionalLight(0xfff6ea, 2.6);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
const sc = sun.shadow.camera;
sc.left = -520; sc.right = 520; sc.top = 520; sc.bottom = -520; sc.near = 10; sc.far = 3000;
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.6;
scene.add(sun, sun.target);
const SHADOW_CENTRE = toThree(110, 210);     // middle of the built campus
sun.target.position.copy(SHADOW_CENTRE);
sun.position.copy(SHADOW_CENTRE).addScaledVector(SUN_DIR, 1500);

// ------------------------------------------------------------------ UI state

const ui = {
  loading: document.getElementById('loading'),
  groups: document.getElementById('groups'),
  info: document.getElementById('info'),
  tip: document.getElementById('tip'),
};
const buildings = new Map();     // id -> { meta, mesh, button }
let hovered = null, picked = null;
let homeView = null;

function setTint(entry) {
  if (!entry) return;
  const m = entry.mesh.material;
  if (entry === picked) { m.emissive.copy(PICKED); m.emissiveIntensity = 0.45; }
  else if (entry === hovered) { m.emissive.copy(HOVER); m.emissiveIntensity = 0.5; }
  else { m.emissive.setRGB(0, 0, 0); m.emissiveIntensity = 0; }
}

function showInfo(entry) {
  if (!entry) { ui.info.hidden = true; return; }
  const b = entry.meta;
  document.getElementById('info-group').textContent = b.group;
  document.getElementById('info-label').textContent = b.label;
  document.getElementById('info-height').textContent = `${b.height.toFixed(1)} m`;
  document.getElementById('info-size').textContent = `${b.size[0].toFixed(0)} × ${b.size[1].toFixed(0)} m (bounding box)`;
  document.getElementById('info-id').textContent = b.id;
  ui.info.hidden = false;
}

function select(id, fly = true) {
  const entry = id ? buildings.get(id) : null;
  if (id && !entry) { console.warn('unknown building id', id); return; }
  const prev = picked;
  picked = entry;
  setTint(prev);
  if (prev) prev.button.classList.remove('active');
  if (entry) {
    setTint(entry);
    entry.button.classList.add('active');
    entry.button.scrollIntoView({ block: 'nearest' });
    if (fly) flyTo(entry);
  }
  showInfo(entry);
}

// smooth camera move: keep the current viewing direction, frame the building
let flight = null;
function flyTo(entry) {
  const box = new THREE.Box3().setFromObject(entry.mesh);
  const centre = box.getCenter(new THREE.Vector3());
  const radius = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 12);
  const dir = camera.position.clone().sub(controls.target).normalize();
  if (dir.y < 0.35) { dir.y = 0.35; dir.normalize(); }
  const dist = radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.1;
  startFlight(centre, centre.clone().addScaledVector(dir, dist));
}
function startFlight(target, position, ms = 900) {
  flight = { t0: performance.now(), ms,
    fromT: controls.target.clone(), toT: target, fromP: camera.position.clone(), toP: position };
}
function stepFlight(now) {
  if (!flight) return;
  let k = Math.min(1, (now - flight.t0) / flight.ms);
  k = k * k * (3 - 2 * k);
  controls.target.lerpVectors(flight.fromT, flight.toT, k);
  camera.position.lerpVectors(flight.fromP, flight.toP, k);
  if (k >= 1) flight = null;
}

function buildList(meta) {
  const byGroup = new Map();
  for (const b of meta) {
    if (!byGroup.has(b.group)) byGroup.set(b.group, []);
    byGroup.get(b.group).push(b);
  }
  const order = ['Central buildings', 'Courtyard buildings', 'Academic row', 'Lakeside', 'Villas',
                 'Dormitories', 'Sports', 'Landscape', 'Other'];
  const groups = [...byGroup.keys()].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  for (const g of groups) {
    const h = document.createElement('h3');
    h.textContent = g;
    ui.groups.appendChild(h);
    const items = byGroup.get(g).sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true }));
    for (const b of items) {
      const entry = buildings.get(b.id);
      if (!entry) continue;
      const btn = document.createElement('button');
      btn.textContent = b.label;
      btn.onclick = () => select(b.id);
      btn.onmouseenter = () => { const prev = hovered; hovered = entry; setTint(prev); setTint(entry); };
      btn.onmouseleave = () => { const prev = hovered; hovered = null; setTint(prev); };
      entry.button = btn;
      ui.groups.appendChild(btn);
    }
  }
}

// ------------------------------------------------------------------ picking

const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const pickables = [];
let downAt = null;

function pick(ev) {
  const r = renderer.domElement.getBoundingClientRect();
  ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const hit = ray.intersectObjects(pickables, false)[0];
  return hit ? buildings.get(hit.object.userData.building_id) : null;
}

renderer.domElement.addEventListener('pointermove', (ev) => {
  if (ev.buttons) { ui.tip.hidden = true; return; }
  const entry = pick(ev);
  if (entry !== hovered) {
    const prev = hovered; hovered = entry; setTint(prev); setTint(entry);
    renderer.domElement.style.cursor = entry ? 'pointer' : '';
  }
  if (entry) {
    ui.tip.textContent = entry.meta.label;
    ui.tip.style.left = ev.clientX + 'px';
    ui.tip.style.top = ev.clientY + 'px';
    ui.tip.hidden = false;
  } else ui.tip.hidden = true;
});
renderer.domElement.addEventListener('pointerdown', (ev) => { downAt = [ev.clientX, ev.clientY]; });
renderer.domElement.addEventListener('pointerup', (ev) => {
  if (!downAt || ev.button !== 0) return;
  const moved = Math.hypot(ev.clientX - downAt[0], ev.clientY - downAt[1]);
  downAt = null;
  if (moved > 5) return;                   // a drag, not a click
  const entry = pick(ev);
  select(entry ? entry.meta.id : null, !!entry);
});
document.getElementById('close').onclick = () => select(null);
document.getElementById('reset').onclick = () => { if (homeView) startFlight(homeView.target, homeView.position, 1200); };
window.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') select(null); });

// ------------------------------------------------------------------ trees

function mulberry32(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function painted(geo, colour) {
  geo = geo.index ? geo.toNonIndexed() : geo;
  const n = geo.attributes.position.count;
  const c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { c[i * 3] = colour[0]; c[i * 3 + 1] = colour[1]; c[i * 3 + 2] = colour[2]; }
  geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
  geo.deleteAttribute('uv');
  return geo;
}

function lumpy(geo, amount, seed) {
  // displace an icosphere along its normals so crowns are not perfect spheres
  const rnd = mulberry32(seed);
  const p = geo.attributes.position;
  const seen = new Map();
  for (let i = 0; i < p.count; i++) {
    const key = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
    if (!seen.has(key)) seen.set(key, 1 + (rnd() * 2 - 1) * amount);
    const s = seen.get(key);
    p.setXYZ(i, p.getX(i) * s, p.getY(i) * s, p.getZ(i) * s);
  }
  geo.computeVertexNormals();
  return geo;
}

// sizes follow the Blender prototypes in campus/vegetation.py (metres)
const TRUNK = [0.30, 0.24, 0.18];
function treeGeometry(kind) {
  const parts = [];
  if (kind === 'broadleaf' || kind === 'round') {
    const [h, w, ch, r] = kind === 'broadleaf' ? [14.5, 10.5, 12.0, 0.38] : [7.3, 5.7, 5.3, 0.2];
    const trunk = new THREE.CylinderGeometry(r * 0.7, r, h - ch * 0.6, 6).translate(0, (h - ch * 0.6) / 2, 0);
    parts.push(painted(trunk, TRUNK));
    const crown = lumpy(new THREE.IcosahedronGeometry(1, 1), 0.16, kind.length)
      .scale(w / 2, ch / 2, w / 2).translate(0, h - ch / 2, 0);
    parts.push(painted(crown, kind === 'broadleaf' ? [0.05, 0.11, 0.025] : [0.09, 0.15, 0.03]));
  } else if (kind === 'palm') {
    const h = 9.5;
    parts.push(painted(new THREE.CylinderGeometry(0.16, 0.24, h, 6).translate(0, h / 2, 0), [0.32, 0.30, 0.26]));
    for (let i = 0; i < 9; i++) {                   // drooping fronds
      const frond = new THREE.ConeGeometry(0.45, 3.2, 3).rotateZ(-Math.PI / 2 - 0.35)
        .translate(1.6, -0.5, 0).rotateY((i / 9) * Math.PI * 2).translate(0, h, 0);
      parts.push(painted(frond, [0.10, 0.20, 0.04]));
    }
  } else {                                           // shrub
    const crown = lumpy(new THREE.IcosahedronGeometry(1, 1), 0.2, 7).scale(1.4, 0.75, 1.4).translate(0, 0.6, 0);
    parts.push(painted(crown, [0.07, 0.13, 0.03]));
  }
  return mergeGeometries(parts.map((g) => g.index ? g.toNonIndexed() : g));
}

// Trees: the Blender prototypes from trees.glb (nodes tree_<kind>_<i>, foliage
// shading baked into vertex colours); each group in trees.json picks one of
// its kind's prototypes per tree with a seeded random, so a reload looks the
// same. Falls back to the simple low-poly trees above if trees.glb is missing.
function protoTable(gltf) {
  const t = {};
  if (!gltf) return t;
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((o) => {
    const m = /^tree_([a-z]+)_(\d+)$/.exec(o.name);
    if (!m) return;
    let mesh = o.isMesh ? o : null;
    o.traverse((c) => { if (!mesh && c.isMesh) mesh = c; });
    if (!mesh) return;
    (t[m[1]] ??= [])[+m[2]] = mesh.geometry;
  });
  return t;
}

function addTrees(data, protoGltf) {
  const protos = protoTable(protoGltf);
  const real = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const simple = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const fallback = {};
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const tint = new THREE.Color();
  let total = 0;
  for (const g of data.groups) {
    const dim = g.xyz ? 3 : 2;
    const pts = g.xyz ?? g.xy;
    const n = pts.length / dim;
    if (!n) continue;
    const geos = (protos[g.kind] ?? []).filter(Boolean);
    const variants = geos.length ? geos : [(fallback[g.kind] ??= treeGeometry(g.kind))];
    const rnd = mulberry32(1000 + g.seed * 7 + n);
    // choose the prototype per tree first, then fill one InstancedMesh per prototype
    const pick = Array.from({ length: n }, () => Math.floor(rnd() * variants.length));
    variants.forEach((geo, vi) => {
      const idx = [];
      pick.forEach((p, i) => { if (p === vi) idx.push(i); });
      if (!idx.length) return;
      const mesh = new THREE.InstancedMesh(geo, geos.length ? real : simple, idx.length);
      const r2 = mulberry32(5000 + g.seed * 13 + vi * 101 + n);
      idx.forEach((i, k) => {
        const p = toThree(pts[dim * i], pts[dim * i + 1], dim === 3 ? pts[dim * i + 2] : 0);
        const sc = g.scale[0] + (g.scale[1] - g.scale[0]) * r2();
        q.setFromAxisAngle(up, r2() * Math.PI * 2);
        s.set(sc, sc, sc);
        mesh.setMatrixAt(k, m.compose(p, q, s));
        const v = 0.88 + 0.24 * r2();
        mesh.setColorAt(k, tint.setRGB(v * (0.97 + 0.06 * r2()), v, v * (0.92 + 0.08 * r2())));
      });
      mesh.castShadow = g.kind !== 'shrub';
      mesh.receiveShadow = true;
      mesh.name = `trees_${g.name}_${vi}`;
      scene.add(mesh);
    });
    total += n;
  }
  return total;
}

// ------------------------------------------------------------------ load

async function getJSON(f, fresh = false) {
  const r = await fetch(fresh ? f : url(f), fresh ? { cache: 'no-store' } : {});
  if (!r.ok) throw new Error(`${f}: HTTP ${r.status}`);
  return r.json();
}

async function main() {
  const meta = await getJSON('scene.json', true);
  dataVersion = meta.version;
  const loader = new GLTFLoader();
  const [trees, gltf, treeProtos] = await Promise.all([
    getJSON('trees.json'),
    loader.loadAsync(url('campus.glb')),
    loader.loadAsync(url('trees.glb')).catch((e) => { console.warn('trees.glb:', e.message); return null; }),
  ]);

  // only the campus slab is modelled: nothing beyond its edge

  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const missing = [];
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    if (o.material.map) o.material.map.anisotropy = maxAniso;
    if (o.name.startsWith('ground_')) {
      o.receiveShadow = true;
      o.material.metalness = 0;
      return;
    }
    const id = o.userData.building_id;
    if (!id) return;
    o.material = o.material.clone();          // own material, so it can be tinted alone
    o.material.metalness = 0;
    o.castShadow = o.receiveShadow = true;
    pickables.push(o);
  });
  scene.add(gltf.scene);

  for (const b of meta.buildings) {
    const mesh = gltf.scene.getObjectByName(b.id);
    if (!mesh || !mesh.isMesh) { missing.push(b.id); continue; }
    mesh.userData.building_id = b.id;
    buildings.set(b.id, { meta: b, mesh, button: null });
  }
  if (missing.length) console.warn('buildings listed in scene.json but not in campus.glb:', missing);
  buildList(meta.buildings);

  const nTrees = addTrees(trees, treeProtos);

  // reference camera from the aerial image the model was fitted to
  const c = meta.camera;
  camera.fov = c.vfov_deg;
  camera.position.copy(toThree(...c.position));
  controls.target.copy(toThree(...c.target));
  camera.updateProjectionMatrix();
  controls.update();
  homeView = { position: camera.position.clone(), target: controls.target.clone() };

  ui.loading.remove();
  console.log(`campus: ${buildings.size} buildings, ${nTrees} trees`);
  window.campus = { scene, camera, controls, buildings, select, THREE };
}

main().catch((e) => {
  console.error(e);
  ui.loading.textContent = 'Could not load the campus: ' + e.message;
  ui.loading.classList.add('error');
});

function onResize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}
window.addEventListener('resize', onResize);

renderer.setAnimationLoop((now) => {
  stepFlight(now);
  controls.update();
  renderer.render(scene, camera);
});
