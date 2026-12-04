// Month stack: twelve PREFIRE 2B-FLX polar heat maps, January on top. Each layer is a field of dots whose
// height and colour are that month's mean outgoing longwave radiation. Picking a month lifts it out at full
// height with coastlines; the others fade. Data: poles/data/months.json, made by `prepare_poles.py --year`.

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { CSS2DRenderer, CSS2DObject } from "three/addons/renderers/CSS2DRenderer.js";

const $ = (id) => document.getElementById(id);
const R_EARTH = 6371;
const WORLD_R = 10;           // the 60° edge of each disc, world units
const GAP = 2.6;              // vertical spacing between months
const H_STACK = 0.7;          // terrain height when stacked
const H_FOCUS = 2.6;          // terrain height when lifted out
const LIFT = 1.4;             // how far the picked month rises
const C_LO = 110, C_HI = 250; // W/m² across the colour scale
const HOLE_LAT = 83.6;
const PARTIAL = 0.6;          // months with less of the map than this are flagged, and left out of comparisons
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
$("view").append(renderer.domElement);
const labels = new CSS2DRenderer();
labels.domElement.style.cssText = "position:fixed;inset:0;pointer-events:none";
document.body.append(labels.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 300);
const MID = (11 * GAP) / 2;
camera.position.set(58, MID + 24, 58);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, MID + 1.2, 0);
controls.enableDamping = true;
controls.minDistance = 10;
controls.maxDistance = 140;

// ---------------------------------------------------------------- colour

function turbo(t) {
  t = Math.min(1, Math.max(0, t));
  const r = 0.13572138 + t * (4.6153926 + t * (-42.66032258 + t * (132.13108234 + t * (-152.94239396 + t * 59.28637943))));
  const g = 0.09140261 + t * (2.19418839 + t * (4.84296658 + t * (-14.18503333 + t * (4.27729857 + t * 2.82956604))));
  const b = 0.1066733 + t * (12.64194608 + t * (-60.58204836 + t * (110.36276771 + t * (-89.90310912 + t * 27.34824973))));
  return [r, g, b].map((v) => Math.min(1, Math.max(0, v)));
}
const css = (t) => `rgb(${turbo(t).map((v) => Math.round(v * 255)).join(",")})`;
{
  const stops = [];
  for (let i = 0; i <= 10; i++) stops.push(`${css(i / 10)} ${i * 10}%`);
  $("bar").style.background = `linear-gradient(90deg, ${stops.join(",")})`;
  $("barLabels").innerHTML = [C_LO, (C_LO + C_HI) / 2, C_HI].map((v) => `<span>${v}</span>`).join("");
}

const vert = /* glsl */ `
  attribute float aV;
  uniform float uH, uSize, uPR;
  varying vec3 vColor; varying float vKeep;
  vec3 turbo(float t) {
    t = clamp(t, 0.0, 1.0);
    return clamp(vec3(
      0.13572138 + t * (4.6153926 + t * (-42.66032258 + t * (132.13108234 + t * (-152.94239396 + t * 59.28637943)))),
      0.09140261 + t * (2.19418839 + t * (4.84296658 + t * (-14.18503333 + t * (4.27729857 + t * 2.82956604)))),
      0.1066733 + t * (12.64194608 + t * (-60.58204836 + t * (110.36276771 + t * (-89.90310912 + t * 27.34824973))))), 0.0, 1.0);
  }
  void main() {
    vKeep = aV < 0.0 ? 0.0 : 1.0;
    vec3 p = vec3(position.x, 0.03 + max(aV, 0.0) * uH, position.z);
    vColor = turbo(aV) * (0.75 + 0.35 * aV);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = vKeep * uSize * uPR * 600.0 / -mv.z;
  }`;
const frag = /* glsl */ `
  uniform float uAlpha;
  varying vec3 vColor; varying float vKeep;
  void main() {
    if (vKeep < 0.5) discard;
    float d = length(gl_PointCoord - 0.5);
    if (d > 0.5) discard;
    gl_FragColor = vec4(vColor * (1.15 - d), smoothstep(0.5, 0.3, d) * uAlpha);
  }`;

const vertMorph = vert
  .replace("attribute float aV;", "attribute float aA; attribute float aB; uniform float uMix;")
  .replace("void main() {", "void main() {\n    float a = aA < 0.0 ? aB : aA, b = aB < 0.0 ? aA : aB;\n    float aV = a < 0.0 ? -1.0 : mix(a, b, uMix);");

// ---------------------------------------------------------------- data → layers

let data, pole = "arctic", layers = [], focus = -1, coastTopo = null, dotXZ = null;
// a picked month lifts out of the stack (the playhead) and loops through its sampled days, morphing between them
let t = 0, playOn = false, playing = false, shown = -1, playhead = null, days = null, dense = null;
const stackGroup = new THREE.Group();
scene.add(stackGroup);

function unpack(b64, lo, hi) {
  const bin = atob(b64), out = new Float32Array(bin.length);
  for (let i = 0; i < bin.length; i++) { const q = bin.charCodeAt(i); out[i] = q === 255 ? NaN : lo + (q / 254) * (hi - lo); }
  return out;
}

function project(lat, lon, north) {
  const colat = ((90 - (north ? lat : -lat)) * Math.PI) / 180;
  const rho = 2 * R_EARTH * Math.sin(colat / 2) * (WORLD_R / data.radius_km);
  const lam = (lon * Math.PI) / 180;
  return [rho * Math.sin(lam), north ? -rho * Math.cos(lam) : rho * Math.cos(lam)];
}
const ringR = (lat) => 2 * R_EARTH * Math.sin(((90 - lat) * Math.PI) / 360) * (WORLD_R / data.radius_km);

function circle(r, op, dashed) {
  const pts = [];
  for (let i = 0; i <= 160; i++) { const a = (i / 160) * Math.PI * 2; pts.push(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r)); }
  const g = new THREE.BufferGeometry().setFromPoints(pts);
  const mat = dashed ? new THREE.LineDashedMaterial({ color: "#dff4f6", transparent: true, opacity: op, dashSize: 0.15, gapSize: 0.12 })
    : new THREE.LineBasicMaterial({ color: "#dff4f6", transparent: true, opacity: op });
  const l = new THREE.Line(g, mat); l.computeLineDistances(); return l;
}

function coastLines(north) {
  if (!coastTopo) return null;
  const mesh = topojson.mesh(coastTopo, coastTopo.objects.land), seg = [];
  const inside = (la) => (north ? la >= 59.5 : la <= -59.5);
  for (const line of mesh.coordinates) for (let i = 1; i < line.length; i++) {
    const [lo1, la1] = line[i - 1], [lo2, la2] = line[i];
    if (!inside(la1) || !inside(la2) || Math.abs(lo1 - lo2) > 180) continue;
    const [x1, z1] = project(la1, lo1, north), [x2, z2] = project(la2, lo2, north);
    seg.push(new THREE.Vector3(x1, 0.01, z1), new THREE.Vector3(x2, 0.01, z2));
  }
  return new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(seg),
    new THREE.LineBasicMaterial({ color: "#dff4f6", transparent: true, opacity: 0 }));
}

function build(name) {
  pole = name;
  for (const c of [...stackGroup.children]) stackGroup.remove(c);
  for (const L of layers) { L.label.element.remove(); L.dots.geometry.dispose(); }
  layers = [];
  const north = name === "arctic";
  const { n, cell_km: cell, radius_km: rad, olr_range: [lo, hi] } = data;
  const S = WORLD_R / rad;
  // one dot per grid cell inside the disc
  const idx = [], pos = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = (i + 0.5) * cell - rad, z = (j + 0.5) * cell - rad;
    // a small fixed jitter breaks up the moiré a perfectly regular grid makes when seen at an angle
    const jx = (Math.sin(i * 12.9898 + j * 78.233) * 43758.5453 % 1) * 0.35 * cell, jz = (Math.sin(i * 39.346 + j * 11.135) * 24634.6345 % 1) * 0.35 * cell;
    if (Math.hypot(x, z) <= rad) { idx.push(j * n + i); pos.push((x + jx) * S, 0, (z + jz) * S); }
  }
  dotXZ = { pos, idx };
  const posAttr = new THREE.Float32BufferAttribute(pos, 3);

  data.months.forEach((tag, m) => {
    const grid = unpack(data.poles[name].olr[m], lo, hi);
    const v = new Float32Array(idx.length);
    for (let k = 0; k < idx.length; k++) { const g = grid[idx[k]]; v[k] = Number.isNaN(g) ? -1 : (g - C_LO) / (C_HI - C_LO); }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", posAttr);
    geo.setAttribute("aV", new THREE.BufferAttribute(v, 1));
    const mat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexShader: vert, fragmentShader: frag,
      uniforms: { uH: { value: H_STACK }, uAlpha: { value: 1 }, uSize: { value: 0.06 }, uPR: { value: renderer.getPixelRatio() } } });
    const dots = new THREE.Points(geo, mat);
    const group = new THREE.Group();
    group.add(dots, circle(WORLD_R, 0.28, true), circle(ringR(HOLE_LAT), 0.2, false));
    const coast = null;
    const baseY = (11 - m) * GAP;
    group.position.y = baseY;
    stackGroup.add(group);
    const el = document.createElement("div");
    el.className = "mlabel";
    el.textContent = `${MONTHS[+tag.slice(5) - 1]} ${tag.slice(0, 4)}`;
    const label = new CSS2DObject(el);
    label.position.set(-WORLD_R - 1.2, 0.2, WORLD_R * 0.35);
    group.add(label);
    layers.push({ group, dots, coast, label, baseY, vals: v, y: baseY, h: H_STACK, a: 1, ca: 0 });
  });

  // the playhead: full-height terrain with coastlines, morphing between month i and i+1
  if (playhead) { scene.remove(playhead.group); playhead.dots.geometry.dispose(); }
  {
    // the lifted month is drawn like the daily view: a dot every half cell (~20 km), sampled smoothly
    const step = cell / 2, mm = Math.round((2 * rad) / step), dpos = [];
    for (let j = 0; j < mm; j++) for (let i = 0; i < mm; i++) {
      const x = (i + 0.5) * step - rad, z = (j + 0.5) * step - rad;
      if (Math.hypot(x, z) <= rad) dpos.push(x, z);
    }
    dense = { xz: dpos, count: dpos.length / 2 };
    const p3 = new Float32Array(dense.count * 3);
    for (let k = 0; k < dense.count; k++) p3.set([dpos[2 * k] * S, 0, dpos[2 * k + 1] * S], k * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(p3, 3));
    geo.setAttribute("aA", new THREE.BufferAttribute(new Float32Array(dense.count).fill(-1), 1));
    geo.setAttribute("aB", new THREE.BufferAttribute(new Float32Array(dense.count).fill(-1), 1));
    const mat = new THREE.ShaderMaterial({ transparent: true, depthWrite: true,
      vertexShader: vertMorph, fragmentShader: frag,
      uniforms: { uH: { value: H_FOCUS }, uAlpha: { value: 0 }, uMix: { value: 0 }, uSize: { value: 0.075 }, uPR: { value: renderer.getPixelRatio() } } });
    const dots = new THREE.Points(geo, mat);
    dots.renderOrder = 3;
    const group = new THREE.Group();
    group.add(dots, circle(WORLD_R, 0.5, true), circle(ringR(HOLE_LAT), 0.35, false));
    const coast = coastLines(north);
    if (coast) group.add(coast);
    scene.add(group);
    playhead = { group, dots, coast, a: 0, y: layers[0].baseY };
    shown = -1;
  }

  $("poleName").textContent = north ? "Arctic heat, month by month" : "Antarctic heat, month by month";
  for (const b of document.querySelectorAll(".tabs button")) b.setAttribute("aria-pressed", b.dataset.pole === name);
  buildList();
  setFocus(focus);
}

// the month list on the right: median per month as a bar on the shared colour scale
function buildList() {
  const cov = data.poles[pole].coverage;
  const meds = data.poles[pole].median.map((v, m) => (cov[m] < PARTIAL ? null : v)); // partial months aren't compared
  const valid = meds.filter((v) => v != null);
  const lo = Math.min(...valid) - 4, hi = Math.max(...valid) + 4;
  const box = $("months");
  box.innerHTML = `<h2><span>Month (${data.year})</span><span>median W/m²</span></h2>`;
  data.months.forEach((tag, m) => {
    const v = meds[m];
    const b = document.createElement("button");
    b.setAttribute("aria-pressed", m === focus);
    const w = v == null ? 0 : ((v - lo) / (hi - lo)) * 100;
    const track = v == null
      ? `<span class="track partial" title="Only ${Math.round(cov[m] * 100)}% of the map has data"></span>`
      : `<span class="track"><span class="fill" style="left:0;width:${w}%;background:${css((v - C_LO) / (C_HI - C_LO))}"></span></span>`;
    b.innerHTML = `<span>${MONTHS[m]}</span>${track}<span class="val">${v == null ? `${Math.round(cov[m] * 100)}%` : v.toFixed(1)}</span>`;
    b.onclick = () => setFocus(focus === m ? -1 : m);
    box.append(b);
  });
  const note = document.createElement("div");
  note.className = "note";
  const warm = meds.indexOf(Math.max(...valid)), cold = meds.indexOf(Math.min(...valid));
  note.textContent = `Warmest month ${MONTHS[warm]}, coldest ${MONTHS[cold]}: a ${(meds[warm] - meds[cold]).toFixed(0)} W/m² swing in the median. ` +
    `Bars are scaled to this pole's range; ${(() => { const c = (data.day_dates || []).map((d) => d.length); return c.length ? (Math.min(...c) === Math.max(...c) ? c[0] : `${Math.min(...c)}–${Math.max(...c)}`) : data.sample_days.length; })()} sampled days per month.` +
    (meds.some((v) => v == null) ? " Striped months are partial (% = share of the map with data): NASA's cloud mask is missing over the dark Antarctic interior in winter, so no flux was calculated there." : "");
  box.append(note);
}

// highlight one month in the list and its stack label
function highlight(m) {
  focus = m;
  for (const [i, b] of [...$("months").querySelectorAll("button")].entries()) b.setAttribute("aria-pressed", i === m);
  layers.forEach((L, i) => L.label.element.classList.toggle("on", i === m));
}
// the sampled days of month m as dot values; a single day only covers ~58% of the cap, so its gaps
// borrow that month's mean (and say so in the readout)
function sampleDense(g) {
  const { n, cell_km: cell, radius_km: rad } = data, out = new Float32Array(dense.count);
  for (let k = 0; k < dense.count; k++) {
    const gx = (dense.xz[2 * k] + rad) / cell - 0.5, gy = (dense.xz[2 * k + 1] + rad) / cell - 0.5;
    const x0 = Math.floor(gx), y0 = Math.floor(gy), fx = gx - x0, fy = gy - y0;
    let sum = 0, w = 0;
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const x = x0 + dx, y = y0 + dy;
      if (x < 0 || y < 0 || x >= n || y >= n) continue;
      const v = g[y * n + x];
      if (Number.isNaN(v)) continue;
      const wt = (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy);
      sum += v * wt; w += wt;
    }
    out[k] = w > 0.25 ? (sum / w - C_LO) / (C_HI - C_LO) : -1;
  }
  return out;
}
function dayFrames(m) {
  const { olr_range: [lo, hi] } = data;
  const month = unpack(data.poles[pole].olr[m], lo, hi);
  const raw = data.poles[pole].day_olr?.[m] || [];
  const dates = data.day_dates?.[m] || [];
  const monthOnly = () => ({ frames: [sampleDense(month)], dates: [null], measured: [1], skipped: raw.length });
  if (!raw.length) return monthOnly();
  const frames = [], measured = [], kept = [];
  for (const [di, b64] of raw.entries()) {
    const g = unpack(b64, lo, hi);
    let have = 0, inside = 0;
    for (let c = 0; c < g.length; c++) {
      if (Number.isNaN(month[c])) continue;
      inside++;
      if (Number.isNaN(g[c])) g[c] = month[c]; else have++;
    }
    const share = inside ? have / inside : 0;
    // days the satellite barely saw (data outages, Antarctic winter) would only repeat the average: skip them
    if (share < 0.15) continue;
    frames.push(sampleDense(g)); measured.push(share); kept.push(dates[di]);
  }
  if (!frames.length) return monthOnly();
  return { frames, dates: kept, measured, skipped: raw.length - frames.length };
}

// camera moves: ease target + position over ~1 s, keeping the current viewing direction around the stack
let fly = null, home = null;
function flyTo(target, dist, elev) {
  const off = camera.position.clone().sub(controls.target);
  const az = Math.atan2(off.x, off.z);
  const pos = new THREE.Vector3(Math.sin(az) * Math.cos(elev), Math.sin(elev), Math.cos(az) * Math.cos(elev)).multiplyScalar(dist).add(target);
  fly = { t0: performance.now(), dur: 1100, fromP: camera.position.clone(), fromT: controls.target.clone(), toP: pos, toT: target.clone() };
}
controls.addEventListener("start", () => (fly = null)); // the user grabbed the view: stop steering it

// pick a month: it lifts out, the camera zooms to it, and its days play (m = -1 shows the whole stack again)
function setFocus(m) {
  if (m < 0) {
    if (playOn && home) flyTo(home.target, home.dist, home.elev);
    playOn = false; setPlaying(false); highlight(-1); return;
  }
  if (!playOn) {   // remember the overview so Esc can return to it
    const off = camera.position.clone().sub(controls.target);
    home = { target: controls.target.clone(), dist: off.length(), elev: Math.asin(off.y / off.length()) };
  }
  // close and lower, like the daily view (which sits ~31 units away at ~29°)
  flyTo(new THREE.Vector3(0, layers[m].baseY + LIFT + 0.6, 0), 30, 0.5);
  highlight(m);
  playOn = true; t = 0; shown = -1;
  days = dayFrames(m);
  $("scrub").max = days.frames.length;
  setPlaying(days.frames.length > 1);
}
function setPlaying(p) {
  playing = p && playOn;
  $("playBtn").textContent = p ? "❚❚" : "▶";
  $("playBtn").setAttribute("aria-label", p ? "Pause" : "Play");
}
$("playBtn").onclick = () => setPlaying(!playing);
$("scrub").oninput = (e) => { if (!playOn) return; t = +e.target.value; setPlaying(false); };

for (const b of document.querySelectorAll(".tabs button")) b.onclick = () => build(b.dataset.pole);
addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown") { e.preventDefault(); setFocus(Math.min(11, focus + 1)); }
  if (e.key === "ArrowUp") { e.preventDefault(); setFocus(Math.max(0, focus < 0 ? 0 : focus - 1)); }
  if (e.key === "Escape") setFocus(-1);
  if (e.code === "Space") { e.preventDefault(); setPlaying(!playing); }
});

// click a layer to pick it (nearest disc plane along the ray), empty space to clear
const ray = new THREE.Raycaster(), mouse = new THREE.Vector2(), hit = new THREE.Vector3();
function layerUnder(e) {
  mouse.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(mouse, camera);
  let best = null;
  layers.forEach((L, i) => {
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(L.y + L.h * 0.4));
    if (!ray.ray.intersectPlane(plane, hit)) return;
    if (Math.hypot(hit.x, hit.z) > WORLD_R) return;
    const d = ray.ray.origin.distanceTo(hit);
    if (!best || d < best.d) best = { i, d, x: hit.x, z: hit.z };
  });
  return best;
}
let downAt = null;
renderer.domElement.addEventListener("pointerdown", (e) => (downAt = [e.clientX, e.clientY]));
renderer.domElement.addEventListener("pointerup", (e) => {
  if (!downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 4) return; // that was a drag
  const b = layerUnder(e);
  setFocus(b ? b.i : -1);
});
renderer.domElement.addEventListener("pointermove", (e) => {
  const tip = $("tip");
  if (!playOn) { tip.style.display = "none"; return; }
  mouse.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(mouse, camera);
  const ok = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -(playhead.y + H_FOCUS * 0.4)), hit);
  if (!ok || Math.hypot(hit.x, hit.z) > WORLD_R) { tip.style.display = "none"; return; }
  const b = { x: hit.x, z: hit.z };
  // nearest dot of the day on screen
  const north = pole === "arctic", S = WORLD_R / data.radius_km;
  let best = -1, bd = Infinity;
  for (let k = 0; k < dense.count; k++) { const d = (dense.xz[2 * k] * S - b.x) ** 2 + (dense.xz[2 * k + 1] * S - b.z) ** 2; if (d < bd) { bd = d; best = k; } }
  const fr = days.frames[Math.floor(t) % days.frames.length], v = fr[best];
  const xk = b.x / S, zk = b.z / S, rho = Math.hypot(xk, zk);
  const lat = 90 - (2 * Math.asin(Math.min(1, rho / (2 * R_EARTH))) * 180) / Math.PI;
  const lon = (Math.atan2(xk, north ? -zk : zk) * 180) / Math.PI;
  tip.innerHTML = `${MONTHS[focus]} · ${lat.toFixed(1)}°${north ? "N" : "S"} ${Math.abs(lon).toFixed(0)}°${lon >= 0 ? "E" : "W"}<br>` +
    (v < 0 ? "no data" : `${(C_LO + v * (C_HI - C_LO)).toFixed(0)} W/m² leaving to space`);
  tip.style.display = "block";
  tip.style.left = e.clientX + 14 + "px"; tip.style.top = e.clientY + 14 + "px";
});

// ---------------------------------------------------------------- loop: ease every layer toward its target

function resize() {
  renderer.setSize(innerWidth, innerHeight);
  labels.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener("resize", resize);
resize();

let last = performance.now(), prev = performance.now();
function tick(now) {
  const k = 1 - Math.exp(-Math.min(0.1, (now - last) / 1000) * 7); last = now;
  const dt = Math.min(0.1, (now - prev) / 1000); prev = now;
  const nd = days ? days.frames.length : 1;
  if (playing) t = (t + dt * 0.45) % nd;          // same pace as the daily view; loops back to the first day
  const i = Math.floor(t) % nd, j = (i + 1) % nd, f = t - Math.floor(t), e = f * f * (3 - 2 * f);
  if (playhead && days) {
    if (i !== shown) {
      playhead.dots.geometry.attributes.aA.array.set(days.frames[i]); playhead.dots.geometry.attributes.aA.needsUpdate = true;
      playhead.dots.geometry.attributes.aB.array.set(days.frames[j]); playhead.dots.geometry.attributes.aB.needsUpdate = true;
      shown = i;
    }
    playhead.dots.material.uniforms.uMix.value = e;
  }
  if (playhead) {
    const ty = (focus >= 0 ? layers[focus].baseY : playhead.y - LIFT) + LIFT;
    playhead.y += (ty - playhead.y) * Math.min(1, k * 2);
    playhead.a += ((playOn ? 1 : 0) - playhead.a) * k;
    playhead.group.position.y = playhead.y;
    playhead.group.visible = playhead.a > 0.01;
    playhead.dots.material.uniforms.uAlpha.value = playhead.a;
    if (playhead.coast) playhead.coast.material.opacity = 0.5 * playhead.a;
    if (playOn && days) {
      const near = f < 0.5 ? i : j, d = days.dates[near];
      $("scrub").value = t;
      $("monthOut").textContent = d
        ? `${MONTHS[focus]} ${+d.slice(8)}, ${data.year} · ${Math.round(days.measured[near] * 100)}% measured` +
          (days.skipped ? ` · ${days.skipped} empty day${days.skipped > 1 ? "s" : ""} skipped` : "")
        : `${MONTHS[focus]} ${data.year} · monthly average (no usable single days)`;
    } else $("monthOut").textContent = "Pick a month to play its days";
  }
  layers.forEach((L, m) => {
    const ta = playOn ? (m === focus ? 0 : 0.035) : 0.8;   // the picked month's own layer hides; the playhead stands in
    L.a += (ta - L.a) * k;
    L.dots.material.uniforms.uAlpha.value = L.a;
    // when zoomed into a month, the other months' rings and labels get out of the way
    L.label.element.style.opacity = playOn ? 0 : 1;
    for (const c of L.group.children) if (c.isLine) {
      c.material.userData.base ??= c.material.opacity;
      c.material.opacity = c.material.userData.base * Math.min(1, L.a / 0.8);
    }
  });
  if (fly) {
    const u = Math.min(1, (now - fly.t0) / fly.dur), e2 = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
    camera.position.lerpVectors(fly.fromP, fly.toP, e2);
    controls.target.lerpVectors(fly.fromT, fly.toT, e2);
    if (u >= 1) fly = null;
  }
  controls.update();
  renderer.render(scene, camera);
  labels.render(scene, camera);
  requestAnimationFrame(tick);
}

async function load() {
  try {
    data = await (await fetch("data/months.json")).json();
  } catch {
    $("status").textContent = "No month data yet. Run: python3 prepare_poles.py --year 2025";
    return;
  }
  try { coastTopo = await (await fetch("https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/land-50m.json")).json(); } catch { coastTopo = null; }
  $("status").remove();
  $("eyebrow").textContent = `PREFIRE 2B-FLX - ${data.year} month by month`;
  const p = new URLSearchParams(location.hash.slice(1));
  focus = p.has("month") ? Math.max(0, Math.min(11, +p.get("month") - 1)) : -1;
  build(p.get("pole") === "antarctic" ? "antarctic" : "arctic");
}
load().then(() => requestAnimationFrame(tick));
