// The Earth's heat, day by day: two modes on one globe.
//   Pulse - the whole globe holds still and cross-fades through January's sampled days. Every dot is a
//           ~1° patch; bright where the satellites measured it that day, dim where it shows the month mean.
//   Fly   - pick a day and watch PREFIRE-1 & 2 paint it: one satellite holds still at the top and the
//           Earth turns beneath it.
// Data: orbit/data/grid.{json,bin} and fly_s{1,2}_{date}.{json,bin}, made by scripts/prepare_pulse.py.

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { CSS2DRenderer, CSS2DObject } from "three/addons/renderers/CSS2DRenderer.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

// ---------------------------------------------------------------- switches

const SHOW_GLOBE = true;       // true: a dark core sphere hides the dots on the far side, so the near side reads clearly
const SHOW_LATEST = true;      // true: every patch shows its most recent measurement, so the globe stays whole and only
                               // freshly measured strips move (patches not yet measured this month use the January mean, dim)
const SHOW_FILL = false;       // true: patches nobody measured that day still show, dimmed, with the January mean
                               // (and fly mode keeps that mean as a faint ghost); false: only measured patches

const $ = (id) => document.getElementById(id);
const D2R = Math.PI / 180;
const R = 10;
const ALT = 3.2;
const WIDEN = 1;              // strips at their real width (~260 km across); 3 = drawn 3x wider
const LIFT = 0.32;
const SAT_SCALE = 1.8;
const C_LO = 150, C_HI = 320;
const SUB = 2;                 // pulse globe: SUB x SUB evenly spaced dots per ~110 km patch
const RELIEF = 1.4;            // pulse globe: height of the warmest dots above the surface (globe radius 10), like the polar terrain
const DOT_GAIN = 0.6;           // dot brightness: crisp dots give ~2.3x the light of the old soft ones; 0.43 matches the old look, 1 is full
const SHOW_FLARE = false;      // true: dots that change also flare as they cross-fade (the earlier look)
const DAY_HOLD = 0, DAY_FADE = 1.5;   // pulse: seconds each day is held, then cross-faded, at 1×
const ORBIT_PLAY = 20;         // fly: seconds of playback per orbit at 1×
const SIM_PER_SEC = (94.5 * 60) / ORBIT_PLAY;
const GAP_MIN = 30 * 60;
const SWITCH = 1.4;            // seconds to move between modes
const SATS = [{ id: 1, name: "PREFIRE-1" }, { id: 2, name: "PREFIRE-2" }];

// ---------------------------------------------------------------- colour scale

const TURBO_GLSL = /* glsl */ `
  vec3 turbo(float t) {
    t = clamp(t, 0.0, 1.0);
    return clamp(vec3(
      0.13572138 + t * (4.6153926 + t * (-42.66032258 + t * (132.13108234 + t * (-152.94239396 + t * 59.28637943)))),
      0.09140261 + t * (2.19418839 + t * (4.84296658 + t * (-14.18503333 + t * (4.27729857 + t * 2.82956604)))),
      0.1066733 + t * (12.64194608 + t * (-60.58204836 + t * (110.36276771 + t * (-89.90310912 + t * 27.34824973))))), 0.0, 1.0);
  }`;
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
const LINEAR = "vec3 lin(vec3 c) { return pow(c, vec3(2.2)); }";

// ---------------------------------------------------------------- renderer, camera, glow

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
$("view").append(renderer.domElement);
const labels = new CSS2DRenderer();
labels.domElement.style.cssText = "position:fixed;inset:0;pointer-events:none";
document.body.append(labels.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color("#020405");

const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 500);
// each mode has its own framing: pulse centres the globe; fly leaves room for the held satellite above it
const HOMES = {
  pulse: { pos: new THREE.Vector3(0, 8, 54), target: new THREE.Vector3(0, 0, 0) },
  fly: { pos: new THREE.Vector3(0, 10.5, 55), target: new THREE.Vector3(0, 2.8, 0) },
};
const HOME = HOMES.pulse;
camera.position.copy(HOME.pos);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.copy(HOME.target);
controls.enableDamping = true;
controls.enablePan = false;
controls.minDistance = 13;          // just above the tallest dots
controls.maxDistance = 80;
// glide the camera to a mode's framing (on a mode switch, double-click or Esc)
let camTween = null;
function goHome(m = mode, instant = false) {
  const h = HOMES[m];
  if (instant) { camera.position.copy(h.pos); controls.target.copy(h.target); camTween = null; return; }
  camTween = { p0: camera.position.clone(), t0: controls.target.clone(), h, k: 0 };
}
function stepCamera(dt) {
  // the "Whole Earth" button shows whenever the view is closer than the mode's framing
  $("resetView").hidden = !(camera.position.distanceTo(controls.target) < HOMES[mode].pos.distanceTo(HOMES[mode].target) * 0.85);
  if (!camTween) return;
  camTween.k = Math.min(1, camTween.k + dt / SWITCH);
  const e = camTween.k * camTween.k * (3 - 2 * camTween.k);
  camera.position.lerpVectors(camTween.p0, camTween.h.pos, e);
  controls.target.lerpVectors(camTween.t0, camTween.h.target, e);
  if (camTween.k >= 1) camTween = null;
}
renderer.domElement.addEventListener("dblclick", () => goHome());
controls.addEventListener("start", () => { camTween = null; });   // the viewer's own drag wins
$("resetView").onclick = () => goHome();

// click a spot on the globe to zoom in on it; each click goes closer. A drag still turns the globe.
const ZOOM_STEP = 0.55, ZOOM_MIN = R + 4.5;
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), hit = new THREE.Vector3();
let downAt = null;
renderer.domElement.addEventListener("pointerdown", (ev) => { downAt = { x: ev.clientX, y: ev.clientY, t: performance.now() }; });
renderer.domElement.addEventListener("pointerup", (ev) => {
  if (!downAt || Math.hypot(ev.clientX - downAt.x, ev.clientY - downAt.y) > 5 || performance.now() - downAt.t > 350) return;
  const r = renderer.domElement.getBoundingClientRect();
  ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  if (!ray.ray.intersectSphere(new THREE.Sphere(new THREE.Vector3(), R * 1.04), hit)) return;
  const dist = Math.max(ZOOM_MIN, camera.position.distanceTo(controls.target) * ZOOM_STEP);
  // look straight down at the spot, still turning around the globe's centre
  camTween = { p0: camera.position.clone(), t0: controls.target.clone(),
    h: { pos: hit.clone().normalize().multiplyScalar(dist), target: new THREE.Vector3() }, k: 0 };
});

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.55, 0.5, 0.55);
composer.addPass(bloom);
composer.addPass(new OutputPass());
scene.add(new THREE.AmbientLight(0xffffff, 0.5));
const sun = new THREE.DirectionalLight(0xffffff, 2.6);
sun.position.set(6, 10, 9);
scene.add(sun);

{
  const n = 1800, p = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const v = new THREE.Vector3().randomDirection().multiplyScalar(180 + Math.random() * 60);
    p.set([v.x, v.y, v.z], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(p, 3));
  scene.add(new THREE.Points(g, new THREE.PointsMaterial({ color: "#9fb0b8", size: 1.3, sizeAttenuation: false, transparent: true, opacity: 0.55 })));
}

const earth = new THREE.Group();
scene.add(earth);
const Y = new THREE.Vector3(0, 1, 0);
function vec(lat, lon, out = new THREE.Vector3()) {
  const la = lat * D2R, lo = lon * D2R, c = Math.cos(la);
  return out.set(c * Math.cos(lo), Math.sin(la), -c * Math.sin(lo));
}
// a black core; it writes depth, so dots behind it are hidden
if (SHOW_GLOBE) earth.add(new THREE.Mesh(
  new THREE.SphereGeometry(R * 0.998, 128, 96),
  new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `
      varying vec3 vN, vV;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vN, vV;
      void main() {
        gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);          // plain black: it only has to hide the far side
      }`,
  }),
));

// the pulse view's resting orientation: tipped a little so the Arctic shows, Atlantic facing the camera
const PULSE_Q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.18, -1.4, 0, "XYZ"));

// ---------------------------------------------------------------- the pulse globe

const gridMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  uniforms: { uMix: { value: 0 }, uGain: { value: 1 }, uSize: { value: 0.15 }, uPR: { value: renderer.getPixelRatio() },
    uLift: { value: RELIEF }, uR: { value: R }, uGhost: { value: 0 }, uFill: { value: SHOW_FILL ? 1 : 0 },
    uFlare: { value: SHOW_FLARE ? 1 : 0 } },
  vertexShader: /* glsl */ `
    attribute float aA, aB, aM, aSA, aSB, aTA, aTB, aLA, aLB;
    uniform float uMix, uGain, uSize, uPR, uLift, uR, uGhost, uFill, uFlare;
    varying vec3 vC;
    ${TURBO_GLSL}
    ${LINEAR}
    void main() {
      float both = aSA * aSB;                                   // measured on both days of this cross-fade
      float seen = mix(aSA, aSB, uMix);
      float v, h, light;
      if (uFill > 0.5) {
        // uGhost 1 (fly mode): show only the month mean, faintly, under the satellites' paint
        v = mix(mix(aA, aB, uMix), aM, uGhost);
        seen = mix(seen, 0.0, uGhost);
        light = mix(0.45, 1.2, seen);
        h = v;
        both = 1.0;
      } else {
        // only measured patches. Seen both days: the dot glides from one height to the other.
        // Seen one day only: it rises out of the surface (or sinks back into it) as it fades.
        if (seen < 0.002) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
        v = both > 0.5 ? mix(aA, aB, uMix) : (aSA > 0.5 ? aA : aB);
        h = mix(aSA * aTA * aA, aSB * aTB * aB, uMix);       // aT: eases to the surface at a strip's edge
        light = 1.9 * seen * mix(0.55, 1.0, mix(aTA, aTB, uMix)) * mix(aLA, aLB, uMix);   // aL: dimmer the older the reading
      }
      float change = abs(aB - aA) * sin(3.14159 * uMix) * both * uFlare;
      vec3 p = normalize(position) * (uR * 1.002 + h * uLift);
      vC = lin(turbo(v)) * (0.13 + 0.2 * v) * light * (1.0 + 3.5 * change) * uGain;
      vec4 mv = modelViewMatrix * vec4(p, 1.0);
      gl_Position = projectionMatrix * mv;
      gl_PointSize = uSize * uPR * 600.0 / -mv.z * (1.0 + 1.5 * change);
    }`,
  fragmentShader: /* glsl */ `
    varying vec3 vC;
    void main() {
      float d = length(gl_PointCoord - 0.5);
      if (d > 0.5) discard;
      gl_FragColor = vec4(vC * (smoothstep(0.5, 0.36, d) + 0.18 * smoothstep(0.5, 0.0, d)) * ${DOT_GAIN.toFixed(3)}, 1.0);   // crisp core, faint halo
    }`,
});

let grid;   // { days, N, cells, mean[], day[i][], seen[i][], stats[i] }

async function loadGrid() {
  // always revalidate: a cached grid.bin from an older run would not match a newer grid.json
  const meta = await (await fetch("data/grid.json", { cache: "no-cache" })).json();
  const buf = new Uint8Array(await (await fetch("data/grid.bin", { cache: "no-cache" })).arrayBuffer());
  const C0 = meta.cells, N0 = meta.days.length;
  if (buf.length !== C0 * (1 + 2 * N0)) throw new Error("grid.bin does not match grid.json - rerun prepare_pulse.py");
  const C = meta.cells, N = meta.days.length, [vlo, vhi] = meta.value_range;
  const norm = (q) => (q === 255 ? 0 : (vlo + (q / 254) * (vhi - vlo) - C_LO) / (C_HI - C_LO));
  const wm2 = (q) => vlo + (q / 254) * (vhi - vlo);
  const mean = buf.subarray(0, C);
  const day = [], seen = [];
  for (let i = 0; i < N; i++) { day.push(buf.subarray(C * (1 + i), C * (2 + i))); seen.push(buf.subarray(C * (1 + N + i), C * (2 + N + i))); }

  // cell centres, and the regions the readout averages (cells are equal-area, so a plain mean is area-weighted)
  const cLat = new Float32Array(C), cLon = new Float32Array(C), cW = new Float32Array(C);
  for (let j = 0, k = 0; j < 180; j++) {
    const n = meta.n_lon[j];
    for (let i = 0; i < n; i++, k++) { cLat[k] = j - 89.5; cLon[k] = ((i + 0.5) / n) * 360 - 180; cW[k] = 360 / n; }
  }
  // averages over the patches measured that day only
  const stats = day.map((v, i) => {
    const avg = (keep) => { let s = 0, c = 0; for (let k = 0; k < C; k++) if (seen[i][k] && keep(cLat[k])) { s += wm2(v[k]); c++; } return s / c; };
    return { global: avg(() => true), north: avg((l) => l >= 60), south: avg((l) => l <= -60), trop: avg((l) => Math.abs(l) <= 23.5) };
  });

  // the 9 patches around each patch (same band and the bands either side)
  const nb = new Int32Array(C * 9);
  for (let j = 0, k = 0; j < 180; j++) for (let i = 0, n = meta.n_lon[j]; i < n; i++, k++) {
    let q = 0;
    for (let dj = -1; dj <= 1; dj++) {
      const jj = j + dj;
      if (jj < 0 || jj > 179) { nb[k * 9 + q++] = -1; nb[k * 9 + q++] = -1; nb[k * 9 + q++] = -1; continue; }
      const nn = meta.n_lon[jj], off = grid0(meta, jj), c = Math.floor(((i + 0.5) / n) * nn);
      for (let di = -1; di <= 1; di++) nb[k * 9 + q++] = off + (((c + di) % nn) + nn) % nn;
    }
  }
  const val = day.map((v) => Float32Array.from(v, norm));

  // what each day shows. Latest mode: a patch keeps its last measured value until the satellites pass
  // again, dimming a little with age; before its first measurement it shows the January mean, dimmer still.
  const dayNo = meta.days.map((d) => Date.parse(d + "T00:00:00Z") / 864e5);
  const show = [], avail = [], light = [];
  if (SHOW_LATEST) {
    const last = new Float32Array(C).fill(-1), when = new Float64Array(C);
    for (let i = 0; i < N; i++) {
      for (let k = 0; k < C; k++) if (seen[i][k]) { last[k] = val[i][k]; when[k] = dayNo[i]; }
      const sv = new Float32Array(C), av = new Uint8Array(C), lt = new Float32Array(C);
      for (let k = 0; k < C; k++) {
        av[k] = 1;
        if (last[k] >= 0) { sv[k] = last[k]; lt[k] = Math.max(0.4, 1 - 0.22 * (dayNo[i] - when[k])); }   // fresh 1, a day old 0.78, two 0.56
        else { sv[k] = norm(mean[k]); lt[k] = 0.3; }
      }
      show.push(sv); avail.push(av); light.push(lt);
    }
  } else for (let i = 0; i < N; i++) { show.push(val[i]); avail.push(seen[i]); light.push(new Float32Array(C).fill(1)); }

  // the dot skin: SUB x SUB evenly spaced dots per patch
  const M = C * SUB * SUB, pos = new Float32Array(M * 3), aM = new Float32Array(M), cell = new Uint32Array(M);
  const p = new THREE.Vector3();
  for (let k = 0, m = 0; k < C; k++) for (let a = 0; a < SUB; a++) for (let b = 0; b < SUB; b++, m++) {
    vec(cLat[k] + ((a + 0.5) / SUB - 0.5), cLon[k] + ((b + 0.5) / SUB - 0.5) * cW[k], p);
    pos.set([p.x, p.y, p.z], m * 3); aM[m] = norm(mean[k]); cell[m] = k;
  }
  // each dot blends the patches around it, weighted by distance (a gaussian ~0.6 patch wide), so heights
  // slope smoothly from patch to patch instead of stepping. Only patches measured that day take part.
  const centre = Array.from({ length: C }, (_, k) => vec(cLat[k], cLon[k]));
  const W = new Float32Array(M * 9), SIG = 0.6 * D2R;
  for (let m = 0; m < M; m++) {
    p.fromArray(pos, m * 3);
    for (let q = 0; q < 9; q++) {
      const o = nb[cell[m] * 9 + q];
      W[m * 9 + q] = o < 0 ? 0 : Math.exp(-(p.angleTo(centre[o]) ** 2) / (2 * SIG * SIG));
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("aM", new THREE.BufferAttribute(aM, 1));
  for (const a of ["aA", "aB", "aSA", "aSB", "aTA", "aTB", "aLA", "aLB"]) g.setAttribute(a, new THREE.BufferAttribute(new Float32Array(M), 1));
  const pts = new THREE.Points(g, gridMat); pts.frustumCulled = false;
  earth.add(pts);

  grid = { meta, days: meta.days, N, C, M, cell, day, seen, val, show, avail, light, nb, W, stats, norm, geom: g, pair: [-1, -1] };
}
function grid0(meta, j) {        // index of the first patch in latitude band j
  if (!meta._off) { meta._off = [0]; for (let b = 0; b < 179; b++) meta._off.push(meta._off[b] + meta.n_lon[b]); }
  return meta._off[j];
}

// one day's blended value and edge taper for every dot
function dayField(d, V, T) {
  const { M, cell, show, avail, nb, W } = grid, v = show[d], sn = avail[d];
  for (let m = 0; m < M; m++) {
    let s = 0, w = 0, all = 0;
    for (let q = 0; q < 9; q++) {
      const wt = W[m * 9 + q]; all += wt;
      const o = nb[cell[m] * 9 + q];
      if (wt > 0 && sn[o]) { s += wt * v[o]; w += wt; }
    }
    V[m] = w > 0 ? s / w : 0;
    // share of the neighbourhood that was measured: ~1 inside a strip, lower at its edge
    const e = all > 0 ? w / all : 0, t = Math.min(1, Math.max(0, (e - 0.3) / 0.6));
    T[m] = t * t * (3 - 2 * t);
  }
}

// point the cross-fade at days a -> b
function setPair(a, b) {
  if (grid.pair[0] === a && grid.pair[1] === b) return;
  const { geom, cell, avail, light, M } = grid, at = geom.attributes;
  if (grid.pair[1] === a) {          // usual case, moving forward: yesterday's "to" becomes today's "from"
    for (const [x, y] of [["aA", "aB"], ["aTA", "aTB"], ["aSA", "aSB"], ["aLA", "aLB"]]) at[x].array.set(at[y].array);
  } else {
    dayField(a, at.aA.array, at.aTA.array);
    for (let m = 0; m < M; m++) { at.aSA.array[m] = avail[a][cell[m]] ? 1 : 0; at.aLA.array[m] = light[a][cell[m]]; }
  }
  dayField(b, at.aB.array, at.aTB.array);
  for (let m = 0; m < M; m++) { at.aSB.array[m] = avail[b][cell[m]] ? 1 : 0; at.aLB.array[m] = light[b][cell[m]]; }
  grid.pair = [a, b];
  for (const n of ["aA", "aB", "aSA", "aSB", "aTA", "aTB", "aLA", "aLB"]) at[n].needsUpdate = true;
}

// ---------------------------------------------------------------- satellites (fly mode)

function panelTexture() {
  const c = document.createElement("canvas"); c.width = 512; c.height = 256;
  const x = c.getContext("2d");
  x.fillStyle = "#0b1736"; x.fillRect(0, 0, 512, 256);
  const cols = 8, rows = 4, pad = 6;
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
    const w = 512 / cols, h = 256 / rows;
    const g = x.createLinearGradient(i * w, j * h, (i + 1) * w, (j + 1) * h);
    g.addColorStop(0, "#1d3a7a"); g.addColorStop(1, "#0f2152");
    x.fillStyle = g; x.fillRect(i * w + pad / 2, j * h + pad / 2, w - pad, h - pad);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const PANEL_TEX = panelTexture();

function buildModel() {
  const sat = new THREE.Group();
  const metal = new THREE.MeshStandardMaterial({ color: "#4a525b", metalness: 0.7, roughness: 0.35 });
  const gold = new THREE.MeshStandardMaterial({ color: "#c9a24a", metalness: 0.9, roughness: 0.32, emissive: "#2a1d05" });
  const dark = new THREE.MeshStandardMaterial({ color: "#07090b", metalness: 0.2, roughness: 0.8 });
  const cells = new THREE.MeshStandardMaterial({ map: PANEL_TEX, metalness: 0.35, roughness: 0.28, emissive: "#050b1c" });
  sat.add(new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.42, 0.95), metal));
  const foil = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.02, 0.88), gold);
  foil.position.y = 0.215; sat.add(foil);
  for (const sx of [-1, 1]) {
    const wing = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.025, 0.82), [metal, metal, cells, dark, metal, metal]);
    wing.position.set(sx * (0.49 + 0.95), 0.1, 0); wing.rotation.x = 0.55; sat.add(wing);
  }
  const aperture = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.07, 32), dark);
  aperture.position.set(0, -0.24, 0.12); sat.add(aperture);
  sat.scale.setScalar(SAT_SCALE);
  return sat;
}

function beamMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(0.5, 0.9, 0.85) }, uOn: { value: 1 } },
    vertexShader: /* glsl */ `
      varying float vY; varying vec3 vN, vV;
      void main() {
        vY = -position.y;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uOn; uniform vec3 uColor; varying float vY; varying vec3 vN, vV;
      void main() {
        float scan = 0.55 + 0.45 * sin(vY * 70.0 - uTime * 9.0);
        float edge = 0.35 + 0.65 * pow(1.0 - abs(dot(vN, vV)), 1.5);
        gl_FragColor = vec4(uColor * (0.035 + 0.16 * vY * vY) * scan * edge * uOn, 1.0);
      }`,
  });
}

function buildRig(name) {
  const rig = new THREE.Group();
  rig.add(buildModel());
  const top = -0.29 * SAT_SCALE, bottom = -(ALT - 0.02), h = top - bottom;
  const g = new THREE.CylinderGeometry(0.1, (260 / 6371) * R * WIDEN / 2 * 1.05, 1, 64, 1, true);   // beam lands as wide as the strip
  g.translate(0, -0.5, 0);
  const mat = beamMaterial();
  const beam = new THREE.Mesh(g, mat);
  beam.scale.set(1, h, 0.28); beam.position.set(0, top, 0.12 * SAT_SCALE);
  rig.add(beam);
  const el = document.createElement("div");
  el.className = "tag"; el.textContent = name;
  const tag = new CSS2DObject(el); tag.position.set(0, 1.25, 0);
  rig.add(tag);
  rig.visible = false; tag.visible = false;   // the label renderer only checks the label itself
  scene.add(rig);
  return { rig, beamMat: mat, tagEl: el, tag };
}
const rigs = SATS.map((s) => ({ ...s, ...buildRig(s.name) }));

const trailMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  uniforms: { uNow: { value: 0 }, uSize: { value: 0.13 * Math.min(1, 0.5 + WIDEN / 6) }, uPR: { value: renderer.getPixelRatio() }, uLift: { value: LIFT }, uR: { value: R }, uGain: { value: 0 } },
  vertexShader: /* glsl */ `
    attribute float aT, aV;
    uniform float uNow, uSize, uPR, uLift, uR, uGain;
    varying vec3 vC;
    ${TURBO_GLSL}
    ${LINEAR}
    void main() {
      float age = uNow - aT;
      if (age < 0.0 || uGain <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
      vec3 p = normalize(position) * (uR * 1.004 + aV * uLift);
      float fresh = exp(-age / 420.0);
      vC = lin(turbo(aV)) * (0.13 + 0.2 * aV) * (1.0 + 2.2 * fresh) * uGain;
      vec4 mv = modelViewMatrix * vec4(p, 1.0);
      gl_Position = projectionMatrix * mv;
      gl_PointSize = uSize * uPR * 600.0 / -mv.z * (1.0 + 0.8 * fresh);
    }`,
  fragmentShader: /* glsl */ `
    varying vec3 vC;
    void main() {
      float d = length(gl_PointCoord - 0.5);
      if (d > 0.5) discard;
      gl_FragColor = vec4(vC * (smoothstep(0.5, 0.36, d) + 0.18 * smoothstep(0.5, 0.0, d)) * ${DOT_GAIN.toFixed(3)}, 1.0);   // crisp core, faint halo
    }`,
});

const flyCache = new Map();   // day index -> { sats, tStart, tEnd, total, objects }
let fly = null;

async function fetchTrack(name) {
  const meta = await (await fetch(`data/${name}.json`, { cache: "no-cache" })).json();
  const buf = await (await fetch(`data/${name}.bin`, { cache: "no-cache" })).arrayBuffer();
  const n = meta.rows, X = meta.xtrack;
  let o = 0;
  const T = Float64Array.from(new Float32Array(buf, o, n)); o += 4 * n;
  const sLat = new Float32Array(buf, o, n); o += 4 * n;
  const sLon = new Float32Array(buf, o, n); o += 4 * n;
  const fLat = new Int16Array(buf, o, n * X); o += 2 * n * X;
  const fLon = new Int16Array(buf, o, n * X); o += 2 * n * X;
  const fVal = new Uint8Array(buf, o, n * X);
  return { meta, n, X, T, sLat, sLon, fLat, fLon, fVal };
}

function buildTrack(s, tStart, mat) {
  const { n, X, meta, T, sLat, sLon, fLat, fLon, fVal } = s;
  const [vlo, vhi] = meta.value_range;
  const wm2 = (q) => vlo + (q / 254) * (vhi - vlo);
  const pos = [], aT = [], aV = [];
  s.rowHeat = new Float32Array(n);
  const p = new THREE.Vector3(), c = new THREE.Vector3(), fp = Array.from({ length: X }, () => new THREE.Vector3());
  for (let r = 0; r < n; r++) {
    c.set(0, 0, 0);
    for (let k = 0; k < X; k++) { vec(fLat[r * X + k] / 100, fLon[r * X + k] / 100, fp[k]); c.add(fp[k]); }
    c.normalize();
    let hs = 0, hn = 0;
    for (let k = 0; k < X; k++) {
      const q = fVal[r * X + k];
      if (q === 255) continue;
      const w = wm2(q); hs += w; hn++;
      p.copy(fp[k]).sub(c).multiplyScalar(WIDEN).add(c).normalize().multiplyScalar(R);
      pos.push(p.x, p.y, p.z); aT.push(T[r] - tStart); aV.push((w - C_LO) / (C_HI - C_LO));
    }
    s.rowHeat[r] = hn ? hs / hn : NaN;
  }
  const tg = new THREE.BufferGeometry();
  tg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pos), 3));
  tg.setAttribute("aT", new THREE.BufferAttribute(new Float32Array(aT), 1));
  tg.setAttribute("aV", new THREE.BufferAttribute(new Float32Array(aV), 1));
  s.trail = new THREE.Points(tg, mat); s.trail.frustumCulled = false;

  s.U = Array.from({ length: n }, (_, r) => vec(sLat[r], sLon[r]));
  const segStart = new Int32Array(n), segEnd = new Int32Array(n);
  for (let r = 0, a = 0; r < n; r++) { if (r > 0 && T[r] - T[r - 1] > 60) a = r; segStart[r] = a; }
  for (let r = n - 1, b = n - 1; r >= 0; r--) { if (r < n - 1 && T[r + 1] - T[r] > 60) b = r; segEnd[r] = b; }
  s.F = s.U.map((u, r) => {
    const a = Math.max(segStart[r], r - 25), b = Math.min(segEnd[r], r + 25);
    const f = s.U[b].clone().sub(s.U[a]);
    return f.addScaledVector(u, -f.dot(u)).normalize();
  });
  const nodes = [];
  for (let r = 1; r < n; r++) if (sLat[r - 1] < 0 && sLat[r] >= 0 && T[r] - T[r - 1] < 60) {
    const f = -sLat[r - 1] / (sLat[r] - sLat[r - 1]);
    const dl = ((sLon[r] - sLon[r - 1] + 540) % 360) - 180;
    nodes.push([T[r - 1] + f * (T[r] - T[r - 1]), sLon[r - 1] + f * dl]);
  }
  const per = [], shift = [];
  for (let i = 1; i < nodes.length; i++) {
    const dt = nodes[i][0] - nodes[i - 1][0];
    if (dt < 7000) { per.push(dt); shift.push(((nodes[i][1] - nodes[i - 1][1] + 540) % 360) - 180); }
  }
  const med = (a) => a.sort((x, y) => x - y)[a.length >> 1];
  s.P = med(per); s.D = med(shift) * D2R;
  s.st = { u: new THREE.Vector3(), f: new THREE.Vector3(), r: -1, k: 0, est: false };
}

async function loadDay(i) {
  if (flyCache.has(i)) return flyCache.get(i);
  const names = grid.meta.fly[grid.days[i]];
  const tracks = await Promise.all(names.map(fetchTrack));
  const tStart = Math.min(...tracks.map((s) => s.T[0])), tEnd = Math.max(...tracks.map((s) => s.T[s.n - 1]));
  // each day has its own copy of the dot material, so pulse can fade days in and out independently
  const mat = trailMat.clone();
  mat.uniforms.uPR.value = renderer.getPixelRatio();
  tracks.forEach((s) => { buildTrack(s, tStart, mat); s.trail.visible = false; earth.add(s.trail); });
  const d = { tracks, tStart, tEnd, total: (tEnd - tStart) / SIM_PER_SEC, mat, gain: 0 };
  flyCache.set(i, d);
  return d;
}

function rowAt(T, t) {
  let lo = 0, hi = T.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (T[mid] <= t) lo = mid; else hi = mid - 1; }
  return lo;
}
function measured(s, t, u, f) {
  const T = s.T;
  if (t < T[0] || t > T[s.n - 1]) return -1;
  const r = rowAt(T, t), r2 = Math.min(r + 1, s.n - 1), span = T[r2] - T[r];
  if (span > GAP_MIN) return -1;
  const a = span > 0 ? (t - T[r]) / span : 0;
  u.lerpVectors(s.U[r], s.U[r2], a).normalize();
  f.lerpVectors(s.F[r], s.F[r2], a);
  f.addScaledVector(u, -f.dot(u)).normalize();
  return r;
}
const spin = new THREE.Quaternion();
function locate(s, t) {
  const st = s.st;
  st.r = measured(s, t, st.u, st.f);
  st.est = st.r < 0; st.k = 0;
  if (!st.est) return st;
  for (let k = 1; k < 20; k++) for (const kk of [k, -k]) {    // a gap: borrow the neighbouring orbit, turned by the Earth's spin
    const r = measured(s, t - kk * s.P, st.u, st.f);
    if (r < 0) continue;
    spin.setFromAxisAngle(Y, kk * s.D);
    st.u.applyQuaternion(spin); st.f.applyQuaternion(spin);
    st.r = r; st.k = kk;
    return st;
  }
  return st;
}
const _m = new THREE.Matrix4(), _s = new THREE.Vector3();
function holdQuat(st, out) {
  const { u, f } = st;
  _s.crossVectors(f, u);
  _m.set(_s.x, _s.y, _s.z, 0, u.x, u.y, u.z, 0, -f.x, -f.y, -f.z, 0, 0, 0, 0, 1);
  return out.setFromRotationMatrix(_m);
}

// ---------------------------------------------------------------- state

let mode = "pulse", modeBlend = 1;           // modeBlend 0 -> 1 eases into the current mode
let playing = true, speed = 1, last = performance.now();
let pd = 0;                                  // pulse clock, in days (0 .. N)
let flyDay = 0, fp = 0;                      // fly: day index and playback seconds
let ride = 0, rideFrom = 0, rideBlend = 1;
const qFrom = new THREE.Quaternion(), qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), qt = new THREE.Quaternion();
const uw = new THREE.Vector3(), fw = new THREE.Vector3(), xw = new THREE.Vector3();
const ease = (x) => x * x * (3 - 2 * x);
const fmtDay = (iso, opts = { month: "short", day: "numeric" }) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-US", { ...opts, timeZone: "UTC" });
const llOf = (u) => {
  const lat = Math.asin(Math.max(-1, Math.min(1, u.y))) / D2R, lon = Math.atan2(-u.z, u.x) / D2R;
  return `${Math.abs(lat).toFixed(1)}°${lat >= 0 ? "N" : "S"} ${Math.abs(lon).toFixed(1)}°${lon >= 0 ? "E" : "W"}`;
};
const PER_DAY = DAY_HOLD + DAY_FADE;

// ---------------------------------------------------------------- timeline

let TL_MIN = 8, TL_MAX = 28;                         // circle diameter, px (smaller when there are many days)
const tlX = (i) => ((i + 0.5) / grid.N) * 100;       // a day's centre, % of the timeline
function tlColour(t) {                               // cooler (blue) -> warmer (red) than the month
  const a = [72, 128, 232], m = [150, 165, 178], b = [236, 84, 58];
  const [p, q, u] = t < 0.5 ? [a, m, t * 2] : [m, b, (t - 0.5) * 2];
  return `rgb(${p.map((v, k) => Math.round(v + (q[k] - v) * u)).join(",")})`;
}
function buildTimeline() {
  const g = grid.stats.map((s) => s.global), lo = Math.min(...g), hi = Math.max(...g);
  // many days: smaller circles, and only every 5th date written (the current day's always shows)
  const dense = grid.N > 15;
  if (dense) { TL_MIN = 5; TL_MAX = 17; }
  $("timeline").classList.toggle("dense", dense);
  $("tlDays").innerHTML = grid.days.map((d, i) => {
    const t = hi > lo ? (g[i] - lo) / (hi - lo) : 0.5, size = TL_MIN + (TL_MAX - TL_MIN) * t, c = tlColour(t);
    const dn = +d.slice(8), quiet = dense && i > 0 && dn % 5 !== 0;
    return `<button class="tl-day" data-i="${i}" style="left:${tlX(i)}%;--glow:${c}" title="${fmtDay(d)}: ${g[i].toFixed(1)} W/m²">` +
      `<i style="width:${size}px;height:${size}px;background:${c}"></i><span${quiet ? ' class="quiet"' : ""}>${i === 0 ? fmtDay(d) : dn}</span></button>`;
  }).join("");
}
function markDay(i) { for (const b of $("tlDays").children) b.classList.toggle("on", +b.dataset.i === i); }
function setHead(pos) { $("tlHead").style.left = `${pos}%`; }

// dragging along the timeline scrubs the pulse; clicking a circle in fly mode flies that day
function pdFromX(clientX) {
  const r = $("timeline").getBoundingClientRect();
  const u = Math.min(grid.N - 1, Math.max(0, ((clientX - r.left) / r.width) * grid.N - 0.5));
  const i = Math.floor(u), t = u - i, hold = DAY_HOLD / PER_DAY;
  return Math.min(grid.N - 1e-4, t > 0 ? i + hold + t * (1 - hold) : i);
}
let dragging = false;
$("timeline").addEventListener("pointerdown", (ev) => {
  const day = ev.target.closest(".tl-day");
  if (mode === "fly") { if (day) setMode("fly", +day.dataset.i); return; }
  dragging = true; $("timeline").setPointerCapture(ev.pointerId);
  pd = day ? +day.dataset.i : pdFromX(ev.clientX); setPlaying(false);
});
$("timeline").addEventListener("pointermove", (ev) => { if (dragging) pd = pdFromX(ev.clientX); });
$("timeline").addEventListener("pointerup", () => { dragging = false; });
$("timeline").addEventListener("keydown", (ev) => {
  const step = ev.key === "ArrowRight" ? 1 : ev.key === "ArrowLeft" ? -1 : 0;
  if (!step) return;
  ev.preventDefault();
  const cur = mode === "fly" ? flyDay : Math.round(pd);
  const next = (cur + step + grid.N) % grid.N;
  if (mode === "fly") setMode("fly", next); else { pd = next; setPlaying(false); }
});

async function setMode(m, day = flyDay) {
  if (m === "fly") {
    $("status").textContent = "Loading the day's orbits…"; $("status").style.display = "grid";
    const d = await loadDay(day);
    $("status").style.display = "none";
    fly = d; flyDay = day; fp = 0;
    $("scrub").max = fly.total; $("scrub").step = 0.01;
    markDay(day); setHead(tlX(day));
  } else {
    if (mode === "fly") pd = flyDay;          // the pulse resumes on the day you were flying
    if (speed > 3) document.querySelector('.speed [data-s="1"]').click();   // 10× is fly-only
  }
  if (m !== mode) { qFrom.copy(earth.quaternion); modeBlend = 0; goHome(m); }
  mode = m;
  document.body.className = m;
  for (const b of document.querySelectorAll("[data-mode]")) b.setAttribute("aria-pressed", b.dataset.mode === m);
  setPlaying(true);
}

function setRide(i) {
  if (i === ride) return;
  rideFrom = ride; ride = i; rideBlend = 0;
  for (const b of document.querySelectorAll("[data-ride]")) b.setAttribute("aria-pressed", +b.dataset.ride === i);
}

// ---------------------------------------------------------------- per frame

function applyPulse() {
  const N = grid.N, x = ((pd % N) + N) % N;
  const i = Math.floor(x), f = x - i;
  const hold = DAY_HOLD / PER_DAY;
  const mix = f < hold ? 0 : ease((f - hold) / (1 - hold));
  setPair(i, (i + 1) % N);
  gridMat.uniforms.uMix.value = mix;
  const shown = mix < 0.5 ? i : (i + 1) % N;
  markDay(shown);
  const st = grid.stats[shown];
  $("pDate").textContent = fmtDay(grid.days[shown], { weekday: "short", month: "short", day: "numeric" });
  $("pSeen").textContent = `${Math.round(grid.meta.coverage[shown] * 100)}% of the globe`;
  $("pGlobal").textContent = `${st.global.toFixed(0)} W/m²`;
  $("pNorth").textContent = `${st.north.toFixed(0)} W/m²`;
  $("pTrop").textContent = `${st.trop.toFixed(0)} W/m²`;
  $("pSouth").textContent = `${st.south.toFixed(0)} W/m²`;
  $("timeOut").textContent = `${st.global.toFixed(1)} W/m²`;
  setHead(tlX(i) + (i + 1 < N ? (tlX(i + 1) - tlX(i)) * mix : 0));   // the last day fades back to the first without sweeping across
  return { a: i, b: (i + 1) % N, mix };
}

function applyFly(dt) {
  const now = fly.tStart + fp * SIM_PER_SEC;
  for (const s of fly.tracks) locate(s, now);
  rideBlend = Math.min(1, rideBlend + dt / 1.2);
  // on a day only one satellite recorded, hold that one
  const pick = (i) => fly.tracks.find((s) => s.meta.satellite === SATS[i].name) || fly.tracks[0];
  holdQuat(pick(rideFrom).st, qa); holdQuat(pick(ride).st, qb);
  qt.slerpQuaternions(qa, qb, ease(rideBlend));
  return now;
}

function placeRigs(show) {
  for (const g of rigs) if (!fly.tracks.some((s) => s.meta.satellite === g.name)) {
    g.rig.visible = g.tag.visible = false;
    for (const k of ["Orbit", "Where", "Heat"]) $(`s${g.id}${k}`).textContent = k === "Heat" ? "no data this day" : "–";
  }
  fly.tracks.forEach((s) => {
    const g = rigs.find((r) => r.name === s.meta.satellite), st = s.st;
    g.rig.visible = show;
    g.tag.visible = show;
    if (!show) return;
    uw.copy(st.u).applyQuaternion(earth.quaternion);
    fw.copy(st.f).applyQuaternion(earth.quaternion);
    xw.crossVectors(fw, uw);
    g.rig.position.copy(uw).multiplyScalar(R + ALT);
    _m.makeBasis(xw, uw, fw.negate());
    g.rig.quaternion.setFromRotationMatrix(_m);
    const h = st.est ? NaN : s.rowHeat[st.r];
    const on = st.est ? 0.12 : Number.isNaN(h) ? 0.3 : 1;
    g.beamMat.uniforms.uOn.value += (on - g.beamMat.uniforms.uOn.value) * 0.15;
    if (!Number.isNaN(h)) {
      const [cr, cg, cb] = turbo((h - C_LO) / (C_HI - C_LO));
      g.beamMat.uniforms.uColor.value.setRGB(cr, cg, cb, THREE.SRGBColorSpace);
    }
    g.tagEl.classList.toggle("est", st.est);
    g.tagEl.textContent = st.est ? `${g.name} · gap in data` : g.name;
    const orbit = s.meta.orbits.find((o) => st.r >= o.start && st.r < o.start + o.count)?.orbit + st.k;
    $(`s${g.id}Orbit`).textContent = st.est ? `#${orbit} (est.)` : `#${orbit}`;
    $(`s${g.id}Where`).textContent = (st.est ? "≈ " : "") + llOf(st.u);
    $(`s${g.id}Heat`).textContent = st.est ? "gap in data" : Number.isNaN(h) ? "no reading" : `${h.toFixed(0)} W/m²`;
  });
}

const TRAIL = 0.7;     // dot brightness (both sides of the ball add up without a globe, so a little under 1)
const ALL = 1e6;      // a time after every footprint: the whole day shown

// each day's dots fade on their own: pulse cross-fades day a -> b; fly paints one day from empty
function setDay(d, gain, now) {
  d.mat.uniforms.uGain.value = gain;
  d.mat.uniforms.uNow.value = now;
  for (const s of d.tracks) s.trail.visible = gain > 0.002;
}

function frame(dt) {
  modeBlend = Math.min(1, modeBlend + dt / SWITCH);
  const e = ease(modeBlend);
  if (mode === "pulse") {
    applyPulse();
    earth.quaternion.slerpQuaternions(qFrom, PULSE_Q, e);
    gridMat.uniforms.uGhost.value = 1 - e;
    gridMat.uniforms.uGain.value = SHOW_FILL ? 0.35 + 0.65 * e : e;
    for (const [i, d] of flyCache) {
      if (fly && i === flyDay && e < 1) {
        // leaving fly: the rest of the day paints in quickly while the strips fade into the dot globe
        const t0 = fp * SIM_PER_SEC;
        setDay(d, TRAIL * (1 - e), t0 + (fly.tEnd - fly.tStart - t0) * e);
      } else setDay(d, 0, ALL);
    }
    if (fly) placeRigs(e < 0.5);
  } else {
    const now = applyFly(dt);
    earth.quaternion.slerpQuaternions(qFrom, qt, e);
    gridMat.uniforms.uGhost.value = e;
    gridMat.uniforms.uGain.value = SHOW_FILL ? 1 - 0.65 * e : 1 - e;   // no average under the satellites
    for (const [i, d] of flyCache) setDay(d, i === flyDay ? TRAIL : 0, i === flyDay ? now - fly.tStart : ALL);
    placeRigs(e > 0.5);
    const d = new Date(Date.parse(grid.days[flyDay] + "T00:00:00Z") + now * 1000);
    $("rTime").textContent = fmtDay(grid.days[flyDay]) + " · " + d.toISOString().slice(11, 19);
    $("timeOut").textContent = `${((now - fly.tStart) / 3600).toFixed(1)} h of 24`;
    $("scrub").value = fp;
  }
}

// ---------------------------------------------------------------- controls

function setPlaying(p) { playing = p; $("playBtn").textContent = p ? "❚❚" : "▶"; $("playBtn").setAttribute("aria-label", p ? "Pause" : "Play"); }
$("playBtn").onclick = () => { if (mode === "fly" && !playing && fp >= fly.total) fp = 0; setPlaying(!playing); };
$("scrub").oninput = (ev) => { fp = +ev.target.value; setPlaying(false); };
for (const b of document.querySelectorAll(".speed button")) b.onclick = () => {
  speed = +b.dataset.s;
  for (const x of document.querySelectorAll(".speed button")) x.setAttribute("aria-pressed", x === b);
};
for (const b of document.querySelectorAll("[data-mode]")) b.onclick = () => setMode(b.dataset.mode);
for (const b of document.querySelectorAll("[data-ride]")) b.onclick = () => setRide(+b.dataset.ride);
addEventListener("keydown", (ev) => {
  if (ev.code === "Space") { ev.preventDefault(); $("playBtn").click(); }
  if (ev.key === "Escape" && rec) { stopRecording(false); return; }
  if (ev.key === "Escape" && document.documentElement.classList.contains("clean")) { setClean(false); return; }
  if ((ev.key === "v" || ev.key === "V") && !ev.metaKey && !ev.ctrlKey && !rec) setClean(!document.documentElement.classList.contains("clean"));
  if (ev.key === "Escape") goHome();
  if ((ev.key === "s" || ev.key === "S") && !ev.metaKey && !ev.ctrlKey) saveImage();
  if (mode === "fly" && (ev.key === "1" || ev.key === "2")) setRide(+ev.key - 1);
});

function resize() {
  renderer.setSize(innerWidth, innerHeight);
  labels.setSize(innerWidth, innerHeight);
  composer.setSize(innerWidth, innerHeight);
  bloom.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener("resize", resize);
resize();

// ---------------------------------------------------------------- save a high-resolution image of the current view

// re-renders this exact frame at SAVE_SCALE x the window's size (only the globe and stars, no text) and downloads a PNG
const SAVE_SCALE = 4;
let saving = false;
function saveImage(scale = SAVE_SCALE) {
  if (saving) return;
  saving = true;
  const btn = $("saveImg"), label = btn.textContent;
  btn.textContent = "Saving…";
  // let the label paint before the heavy render
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const pr = renderer.getPixelRatio();
    const mats = [gridMat, trailMat, ...[...flyCache.values()].map((d) => d.mat)];
    const setPR = (v) => {
      renderer.setPixelRatio(v); composer.setPixelRatio(v);
      composer.setSize(innerWidth, innerHeight);
      bloom.setSize(innerWidth, innerHeight);   // glow computed as on screen, so the image matches what you see
      for (const m of mats) m.uniforms.uPR.value = v;
    };
    let shot;
    try {
      setPR(scale);
      composer.render();
      // copy the frame out straight away (WebGL may clear it after this task), then encode it at leisure
      shot = document.createElement("canvas");
      shot.width = renderer.domElement.width; shot.height = renderer.domElement.height;
      shot.getContext("2d").drawImage(renderer.domElement, 0, 0);
    } finally {
      setPR(pr);
      resize();
    }
    const day = mode === "fly" ? grid.days[flyDay] : grid.days[Math.round(pd) % grid.N];
    shot.toBlob((blob) => {
      saving = false;
      if (!blob) { btn.textContent = "Too large - try a smaller window"; setTimeout(() => (btn.textContent = label), 3000); return; }
      const url = URL.createObjectURL(blob), a = document.createElement("a");
      a.href = url; a.download = `earth-heat-${day}-${mode}.png`;
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      btn.textContent = `Saved ${shot.width}×${shot.height} ✓`;
      setTimeout(() => (btn.textContent = label), 2500);
    }, "image/png");
  }));
}
$("saveImg").onclick = () => saveImage();

// ---------------------------------------------------------------- clean view and video

let noteTimer = 0;
function note(text, ms = 2500) {
  $("note").textContent = text; $("note").classList.add("show");
  clearTimeout(noteTimer);
  if (ms) noteTimer = setTimeout(() => $("note").classList.remove("show"), ms);
}
function setClean(on) {
  document.documentElement.classList.toggle("clean", on);
  if (on && !rec) note("Clean view - V or Esc to bring the panels back");
}
$("cleanBtn").onclick = () => setClean(true);

// Record video: clean view, rewind, record, then download. Pulse: exactly one loop of the month from Jan 1.
// Fly: the picked day from 00:00 to its end (about 5 min at 1x, 30 s at 10x).
// The browser records the globe plus a redrawn copy of the timeline (it can't capture the page's HTML itself).
let rec = null;
function startRecording() {
  if (rec) return;
  if (!window.MediaRecorder) { note("This browser can't record video - use Clean view and a screen recording instead", 5000); return; }
  const kind = mode;
  setClean(true);
  goHome(kind);
  if (kind === "fly") fp = 0; else pd = 0;
  setPlaying(false);
  const src = renderer.domElement, c = document.createElement("canvas");
  c.width = src.width; c.height = src.height;
  const types = ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm"];
  const type = types.find((t) => MediaRecorder.isTypeSupported(t)) || "";
  const mr = new MediaRecorder(c.captureStream(60), { mimeType: type, videoBitsPerSecond: 24e6 });
  const chunks = [];
  mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const day = kind === "fly" ? grid.days[flyDay] : "january-2025";
  rec = { c, ctx: c.getContext("2d"), mr, chunks, type, adv: 0, keep: true, started: false, kind, name: `earth-heat-${day}-${kind}` };
  // give the camera a moment to settle on the whole Earth before rolling
  setTimeout(() => { if (!rec) return; mr.start(250); rec.started = true; setPlaying(true); }, SWITCH * 1000 + 200);
  note(kind === "fly" ? `Recording ${fmtDay(grid.days[flyDay])} - Esc to cancel` : "Recording one loop of January - Esc to cancel", 3000);
}
function stopRecording(keep = true) {
  if (!rec) return;
  const r = rec; rec = null;
  r.keep = keep;
  r.mr.onstop = () => {
    setClean(false);
    if (!r.keep) { note("Recording cancelled"); return; }
    const blob = new Blob(r.chunks, { type: r.type || "video/webm" });
    const url = URL.createObjectURL(blob), a = document.createElement("a");
    a.href = url; a.download = `${r.name}.${(r.type || "webm").includes("mp4") ? "mp4" : "webm"}`;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 20000);
    note(`Saved video (${(blob.size / 1e6).toFixed(0)} MB)`, 4000);
  };
  if (r.mr.state !== "inactive") r.mr.stop(); else r.mr.onstop();
}
$("recBtn").onclick = () => startRecording();

// each frame: the WebGL picture, then the timeline drawn on top where it sits on screen
function recordFrame(dt) {
  const { ctx, c } = rec, k = c.width / innerWidth;
  ctx.drawImage(renderer.domElement, 0, 0);
  const line = document.querySelector(".tl-line").getBoundingClientRect();
  ctx.fillStyle = "rgba(255,255,255,0.16)";
  ctx.fillRect(line.left * k, line.top * k, line.width * k, Math.max(1, line.height * k));
  ctx.font = `${11 * k}px "IBM Plex Mono", monospace`; ctx.textBaseline = "middle";
  for (const b of $("tlDays").children) {
    const dot = b.querySelector("i"), r = dot.getBoundingClientRect(), on = b.classList.contains("on");
    const cx = (r.left + r.width / 2) * k, cy = (r.top + r.height / 2) * k, rad = (r.width / 2) * k;
    if (on) { ctx.beginPath(); ctx.arc(cx, cy, rad + 3 * k, 0, 7); ctx.strokeStyle = "#7ff0d6"; ctx.lineWidth = 1.2 * k; ctx.stroke(); }
    ctx.globalAlpha = on ? 1 : 0.72;
    ctx.beginPath(); ctx.arc(cx, cy, rad, 0, 7); ctx.fillStyle = dot.style.background; ctx.fill();
    ctx.globalAlpha = 1;
    const sp = b.querySelector("span");
    if (getComputedStyle(sp).display !== "none") {
      const sr = sp.getBoundingClientRect();
      ctx.fillStyle = on ? "#e8f1f4" : "#9fb0b8";
      ctx.fillText(sp.textContent, sr.left * k, (sr.top + sr.height / 2) * k);
    }
  }
  const hd = $("tlHead").getBoundingClientRect();
  ctx.save(); ctx.shadowColor = "rgba(127,240,214,0.7)"; ctx.shadowBlur = 8 * k; ctx.fillStyle = "#7ff0d6";
  ctx.fillRect(hd.left * k, hd.top * k, Math.max(1.5 * k, hd.width * k), hd.height * k); ctx.restore();
  if (rec.kind === "fly") {
    // satellite name tags (page text, so redrawn here) and the day's progress bar
    ctx.font = `${11 * k}px "IBM Plex Mono", monospace`; ctx.textAlign = "center";
    for (const g of rigs) {
      if (!g.tag.visible) continue;
      const tr = g.tagEl.getBoundingClientRect();
      ctx.fillStyle = g.tagEl.classList.contains("est") ? "#5f7079" : "#7ff0d6";
      ctx.fillText(g.tagEl.textContent, (tr.left + tr.width / 2) * k, (tr.top + tr.height / 2) * k);
    }
    ctx.textAlign = "start";
    const sr = $("scrub").getBoundingClientRect(), f = fly.total ? fp / fly.total : 0;
    ctx.fillStyle = "rgba(255,255,255,0.14)"; ctx.fillRect(sr.left * k, (sr.top + sr.height / 2 - 1.5) * k, sr.width * k, 3 * k);
    ctx.fillStyle = "#7ff0d6"; ctx.fillRect(sr.left * k, (sr.top + sr.height / 2 - 1.5) * k, sr.width * f * k, 3 * k);
    ctx.beginPath(); ctx.arc((sr.left + sr.width * f) * k, (sr.top + sr.height / 2) * k, 5.5 * k, 0, 7); ctx.fill();
    if (rec.started && fp >= fly.total) stopRecording(true);
    return;
  }
  // one full loop of the month, then stop
  if (rec.started && playing) { rec.adv += (dt * speed) / PER_DAY; if (rec.adv >= grid.N) stopRecording(true); }
}

function tick(nowMs) {
  const dt = Math.min(0.1, (nowMs - last) / 1000); last = nowMs;
  if (playing) {
    if (mode === "pulse") pd = (pd + (dt * speed) / PER_DAY) % grid.N;
    else { fp += dt * speed; if (fp >= fly.total) { fp = fly.total; setPlaying(false); } }
  }
  frame(dt);
  for (const g of rigs) g.beamMat.uniforms.uTime.value = nowMs / 1000;
  stepCamera(dt);
  controls.update();
  composer.render();
  labels.render(scene, camera);
  if (rec) recordFrame(dt);
  requestAnimationFrame(tick);
}

loadGrid().then(async () => {
  buildTimeline();
  $("status").style.display = "none";
  earth.quaternion.copy(PULSE_Q); qFrom.copy(PULSE_Q);

  // e.g. #d=2.7 opens the pulse paused there; #mode=fly&day=2&t=0.5&ride=2 opens a day in fly mode
  const h = new URLSearchParams(location.hash.slice(1));
  if (h.get("mode") === "fly") {
    if (h.get("ride") === "2") { ride = rideFrom = 1; for (const b of document.querySelectorAll("[data-ride]")) b.setAttribute("aria-pressed", b.dataset.ride === "1"); }
    await setMode("fly", Math.min(grid.N - 1, +(h.get("day") || 0)));
    modeBlend = 1; goHome("fly", true);
    if (h.get("t") !== null) { fp = +h.get("t") * fly.total; setPlaying(false); }
  } else if (h.get("d") !== null) { pd = +h.get("d"); setPlaying(false); }
  else setPlaying(true);
  requestAnimationFrame(tick);
}).catch((err) => { $("status").textContent = "Could not load January: " + err.message; });
