// Polar heat terrain: PREFIRE 2B-FLX outgoing longwave radiation as a field of dots over each pole.
// Height and colour are the measured heat leaving to space; frames morph from one 3-day window to the next.
// Data: poles/data/poles.json, made by prepare_poles.py.

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { CSS2DRenderer, CSS2DObject } from "three/addons/renderers/CSS2DRenderer.js";

const $ = (id) => document.getElementById(id);
const R_EARTH = 6371;
const WORLD_R = 10;          // the 60° edge of the map, in world units
const HEIGHT = 2.4;          // world units from the coldest to the warmest colour
const C_LO = 130, C_HI = 250; // W/m² mapped across the colour scale and height
const HOLE_LAT = 83.6;       // the orbit never goes further poleward

// ---------------------------------------------------------------- renderer, camera, labels

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
$("view").append(renderer.domElement);
const labels = new CSS2DRenderer();
labels.domElement.style.cssText = "position:fixed;inset:0;pointer-events:none";
document.body.append(labels.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 200);
camera.position.set(0, 15, 27);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 0.4, 0);
controls.enableDamping = true;
controls.autoRotate = true;
controls.autoRotateSpeed = 0.35;
controls.minDistance = 8;
controls.maxDistance = 45;
controls.maxPolarAngle = Math.PI * 0.47;
renderer.domElement.addEventListener("pointerdown", () => (controls.autoRotate = false));

// ---------------------------------------------------------------- colour scale (turbo: rainbow-like but even)

function turbo(t) {
  t = Math.min(1, Math.max(0, t));
  const r = 0.13572138 + t * (4.6153926 + t * (-42.66032258 + t * (132.13108234 + t * (-152.94239396 + t * 59.28637943))));
  const g = 0.09140261 + t * (2.19418839 + t * (4.84296658 + t * (-14.18503333 + t * (4.27729857 + t * 2.82956604))));
  const b = 0.1066733 + t * (12.64194608 + t * (-60.58204836 + t * (110.36276771 + t * (-89.90310912 + t * 27.34824973))));
  return [r, g, b].map((v) => Math.min(1, Math.max(0, v)));
}
{
  const stops = [];
  for (let i = 0; i <= 10; i++) stops.push(`rgb(${turbo(i / 10).map((v) => Math.round(v * 255)).join(",")}) ${i * 10}%`);
  $("bar").style.background = `linear-gradient(90deg, ${stops.join(",")})`;
  $("barLabels").innerHTML = [C_LO, (C_LO + C_HI) / 2, C_HI].map((v) => `<span>${v}</span>`).join("");
}

// ---------------------------------------------------------------- dots: one shader does height + colour + morph

const dotMat = new THREE.ShaderMaterial({
  transparent: true,
  uniforms: { uMix: { value: 0 }, uH: { value: HEIGHT }, uSize: { value: 0.075 }, uPR: { value: renderer.getPixelRatio() } },
  vertexShader: /* glsl */ `
    attribute float aA; attribute float aB;
    uniform float uMix, uH, uSize, uPR;
    varying vec3 vColor; varying float vKeep;
    vec3 turbo(float t) {
      t = clamp(t, 0.0, 1.0);
      return clamp(vec3(
        0.13572138 + t * (4.6153926 + t * (-42.66032258 + t * (132.13108234 + t * (-152.94239396 + t * 59.28637943)))),
        0.09140261 + t * (2.19418839 + t * (4.84296658 + t * (-14.18503333 + t * (4.27729857 + t * 2.82956604)))),
        0.1066733 + t * (12.64194608 + t * (-60.58204836 + t * (110.36276771 + t * (-89.90310912 + t * 27.34824973))))), 0.0, 1.0);
    }
    void main() {
      float a = aA, b = aB;
      if (a < 0.0) a = b;           // a frame with no value here borrows the other one
      if (b < 0.0) b = a;
      vKeep = a < 0.0 ? 0.0 : 1.0;
      float t = mix(a, b, uMix);
      vec3 p = vec3(position.x, 0.04 + t * uH, position.z);
      vColor = turbo(t) * (0.75 + 0.35 * t);
      vec4 mv = modelViewMatrix * vec4(p, 1.0);
      gl_Position = projectionMatrix * mv;
      gl_PointSize = vKeep * uSize * uPR * 600.0 / -mv.z;
    }`,
  fragmentShader: /* glsl */ `
    varying vec3 vColor; varying float vKeep;
    void main() {
      if (vKeep < 0.5) discard;
      float d = length(gl_PointCoord - 0.5);
      if (d > 0.5) discard;
      gl_FragColor = vec4(vColor * (1.15 - d), smoothstep(0.5, 0.3, d));
    }`,
});

let data, pole = "arctic", dots = null, dotKm = null, frames = [], stats = [];

// unpack one uint8 grid (255 = no data) to W/m²
function unpack(b64, lo, hi) {
  const bin = atob(b64), out = new Float32Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    const q = bin.charCodeAt(i);
    out[i] = q === 255 ? NaN : lo + (q / 254) * (hi - lo);
  }
  return out;
}

function buildPole(name) {
  pole = name;
  const { n, cell_km: cell, radius_km: rad, olr_range: [lo, hi] } = data;
  const S = WORLD_R / rad;                       // world units per km
  const step = cell / 2;                         // dots every half cell, sampled smoothly from the grid
  const m = Math.round((2 * rad) / step);
  const xs = [], zs = [];
  for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) {
    const x = (i + 0.5) * step - rad, z = (j + 0.5) * step - rad;
    if (Math.hypot(x, z) <= rad) { xs.push(x); zs.push(z); }
  }
  dotKm = { xs, zs, S };
  const grids = data.poles[name].olr.map((g) => unpack(g, lo, hi));
  // bilinear sample of every frame at every dot, ignoring empty cells; stored as 0..1 of the colour range
  frames = grids.map((g) => {
    const out = new Float32Array(xs.length);
    for (let k = 0; k < xs.length; k++) {
      const gx = (xs[k] + rad) / cell - 0.5, gy = (zs[k] + rad) / cell - 0.5;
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
  });
  stats = grids.map((g) => {
    const v = Array.from(g).filter((x) => !Number.isNaN(x)).sort((a, b) => a - b);
    const q = (p) => v[Math.floor(p * (v.length - 1))];
    return { med: q(0.5), lo: q(0.05), hi: q(0.95) };
  });

  if (dots) { scene.remove(dots); dots.geometry.dispose(); }
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(xs.length * 3);
  for (let k = 0; k < xs.length; k++) pos.set([xs[k] * S, 0, zs[k] * S], k * 3);
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("aA", new THREE.BufferAttribute(new Float32Array(frames[0]), 1));
  geo.setAttribute("aB", new THREE.BufferAttribute(new Float32Array(frames[0]), 1));
  dots = new THREE.Points(geo, dotMat);
  scene.add(dots);
  shown = -1;
  buildBase(name === "arctic");
  $("poleName").textContent = name === "arctic" ? "Arctic heat terrain" : "Antarctic heat terrain";
  for (const b of document.querySelectorAll(".tabs button")) b.setAttribute("aria-pressed", b.dataset.pole === name);
}

// ---------------------------------------------------------------- base: coastlines, latitude rings, spokes

const base = new THREE.Group();
scene.add(base);
let coastTopo = null;

// same projection as prepare_poles.py (Lambert azimuthal equal-area), returned in world units
function project(lat, lon, north) {
  const colat = ((90 - (north ? lat : -lat)) * Math.PI) / 180;
  const rho = 2 * R_EARTH * Math.sin(colat / 2) * (WORLD_R / data.radius_km);
  const lam = (lon * Math.PI) / 180;
  return [rho * Math.sin(lam), north ? -rho * Math.cos(lam) : rho * Math.cos(lam)];
}
const ringR = (lat) => 2 * R_EARTH * Math.sin(((90 - lat) * Math.PI) / 360) * (WORLD_R / data.radius_km);

function label(text, x, y, z, cls = "ring") {
  const el = document.createElement("div");
  el.className = cls; el.textContent = text;
  const o = new CSS2DObject(el); o.position.set(x, y, z);
  base.add(o);
}

function buildBase(north) {
  for (const c of [...base.children]) { base.remove(c); c.element?.remove(); c.geometry?.dispose(); }
  const lineMat = (op) => new THREE.LineBasicMaterial({ color: "#dff4f6", transparent: true, opacity: op });
  const ns = north ? "N" : "S";
  // latitude rings
  for (const lat of [60, 70, 80, HOLE_LAT]) {
    const r = ringR(lat), pts = [];
    for (let i = 0; i <= 160; i++) { const a = (i / 160) * Math.PI * 2; pts.push(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r)); }
    const g = new THREE.BufferGeometry().setFromPoints(pts);
    const ln = lat === HOLE_LAT ? new THREE.Line(g, lineMat(0.35))
      : new THREE.Line(g, new THREE.LineDashedMaterial({ color: "#dff4f6", transparent: true, opacity: lat === 60 ? 0.5 : 0.25, dashSize: 0.15, gapSize: 0.12 }));
    ln.computeLineDistances?.();
    base.add(ln);
    if (lat !== HOLE_LAT) label(`${lat}°${ns}`, r * 0.707 + 0.15, 0.02, r * 0.707 + 0.15);
  }
  label("no data", 0, 0.05, 0, "ring");
  // longitude spokes every 30°
  const spoke = [];
  for (let lon = 0; lon < 360; lon += 30) {
    const [x1, z1] = project(HOLE_LAT, lon, north), [x2, z2] = project(60, lon, north);
    spoke.push(new THREE.Vector3(x1, 0, z1), new THREE.Vector3(x2, 0, z2));
  }
  base.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(spoke), lineMat(0.08)));
  for (const [lon, name] of [[0, "0°"], [90, "90°E"], [180, "180°"], [-90, "90°W"]]) {
    const [x, z] = project(58.5, lon, north);
    label(name, x, 0, z);
  }
  // coastlines (Natural Earth 1:50m via world-atlas), only the parts inside the map
  if (coastTopo) {
    const mesh = topojson.mesh(coastTopo, coastTopo.objects.land);
    const seg = [];
    for (const line of mesh.coordinates) {
      for (let i = 1; i < line.length; i++) {
        const [lo1, la1] = line[i - 1], [lo2, la2] = line[i];
        const inside = (la) => (north ? la >= 59.5 : la <= -59.5);
        if (!inside(la1) || !inside(la2) || Math.abs(lo1 - lo2) > 180) continue;
        const [x1, z1] = project(la1, lo1, north), [x2, z2] = project(la2, lo2, north);
        seg.push(new THREE.Vector3(x1, 0.01, z1), new THREE.Vector3(x2, 0.01, z2));
      }
    }
    base.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(seg), lineMat(0.45)));
  }
  // faint ground disc so the terrain sits on something
  const disc = new THREE.Mesh(new THREE.CircleGeometry(WORLD_R, 128), new THREE.MeshBasicMaterial({ color: "#0a1a1f", transparent: true, opacity: 0.55 }));
  disc.rotation.x = -Math.PI / 2; disc.position.y = -0.01;
  base.add(disc);
}

// ---------------------------------------------------------------- time

let t = 0, shown = -1, playing = true, last = performance.now();
const fmt = (iso) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
function windowLabel(i) {
  const d = new Date(data.days[i] + "T00:00:00Z"), h = Math.floor(data.window_days / 2);
  const a = new Date(d - h * 864e5).toISOString().slice(0, 10), b = new Date(+d + h * 864e5).toISOString().slice(0, 10);
  return `${fmt(a)} – ${fmt(b)}`;
}

function setPlaying(p) { playing = p; $("playBtn").textContent = p ? "❚❚" : "▶"; $("playBtn").setAttribute("aria-label", p ? "Pause" : "Play"); }
$("playBtn").onclick = () => setPlaying(!playing);
$("scrub").oninput = (e) => { t = +e.target.value; setPlaying(false); };
addEventListener("keydown", (e) => { if (e.code === "Space") { e.preventDefault(); setPlaying(!playing); } });
for (const b of document.querySelectorAll(".tabs button")) b.onclick = () => buildPole(b.dataset.pole);

function applyTime() {
  const nF = frames.length, i = Math.min(nF - 1, Math.floor(t)), j = Math.min(nF - 1, i + 1);
  if (i !== shown) {
    dots.geometry.attributes.aA.array.set(frames[i]); dots.geometry.attributes.aA.needsUpdate = true;
    dots.geometry.attributes.aB.array.set(frames[j]); dots.geometry.attributes.aB.needsUpdate = true;
    shown = i;
  }
  const f = t - i, e = f * f * (3 - 2 * f);   // ease between frames
  dotMat.uniforms.uMix.value = e;
  const lerp = (k) => stats[i][k] + (stats[j][k] - stats[i][k]) * e;
  $("rWin").textContent = windowLabel(f < 0.5 ? i : j);
  $("rMed").textContent = `${lerp("med").toFixed(0)} W/m²`;
  $("rHi").textContent = `${lerp("hi").toFixed(0)} W/m²`;
  $("rLo").textContent = `${lerp("lo").toFixed(0)} W/m²`;
  $("dayOut").textContent = `${fmt(data.days[f < 0.5 ? i : j])} · ${i + 1}/${nF}`;
  $("scrub").value = t;
}

// ---------------------------------------------------------------- hover readout

const ray = new THREE.Raycaster(), mouse = new THREE.Vector2(), hit = new THREE.Vector3();
const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -HEIGHT * 0.45);
renderer.domElement.addEventListener("pointermove", (e) => {
  mouse.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(mouse, camera);
  const tip = $("tip");
  if (!dots || !ray.ray.intersectPlane(plane, hit)) { tip.style.display = "none"; return; }
  const xk = hit.x / dotKm.S, zk = hit.z / dotKm.S, rho = Math.hypot(xk, zk);
  if (rho > data.radius_km) { tip.style.display = "none"; return; }
  // nearest dot
  let best = -1, bd = Infinity;
  const { xs, zs } = dotKm;
  for (let k = 0; k < xs.length; k++) { const d = (xs[k] - xk) ** 2 + (zs[k] - zk) ** 2; if (d < bd) { bd = d; best = k; } }
  const i = Math.min(frames.length - 1, Math.floor(t)), v = frames[i][best];
  const north = pole === "arctic";
  const lat = 90 - (2 * Math.asin(Math.min(1, rho / (2 * R_EARTH))) * 180) / Math.PI;
  const lon = (Math.atan2(xk, north ? -zk : zk) * 180) / Math.PI;
  tip.innerHTML = `${lat.toFixed(1)}°${north ? "N" : "S"} ${Math.abs(lon).toFixed(0)}°${lon >= 0 ? "E" : "W"}<br>` +
    (v < 0 ? "no data" : `${(C_LO + v * (C_HI - C_LO)).toFixed(0)} W/m² leaving to space`);
  tip.style.display = "block";
  tip.style.left = e.clientX + 14 + "px"; tip.style.top = e.clientY + 14 + "px";
});
renderer.domElement.addEventListener("pointerleave", () => ($("tip").style.display = "none"));

// ---------------------------------------------------------------- loop

function resize() {
  renderer.setSize(innerWidth, innerHeight);
  labels.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener("resize", resize);
resize();

function tick(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (data && dots) {
    if (playing) { t += dt * 0.45; if (t > frames.length - 1) t = 0; }
    applyTime();
  }
  controls.update();
  renderer.render(scene, camera);
  labels.render(scene, camera);
  requestAnimationFrame(tick);
}

async function load() {
  data = await (await fetch("data/poles.json")).json();
  $("scrub").max = data.days.length - 1;
  try {
    coastTopo = await (await fetch("https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/land-50m.json")).json();
  } catch { coastTopo = null; } // the terrain still works without coastlines
  const want = new URLSearchParams(location.hash.slice(1)).get("pole");
  buildPole(want === "antarctic" ? "antarctic" : "arctic");
  setPlaying(true);
}
load().then(() => requestAnimationFrame(tick));
