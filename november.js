// Three Novembers: 2024, 2025 and 2026 side by side, seen by PREFIRE-1 & 2.
//   intro   - the opening slides (words in SLIDES below), beside the 2026 Earth.
//   compare - three Earths, each the November average. One camera, so they always turn together.
//   close   - click an Earth: it fills the screen and plays November day by day.
//   diff    - 2026 minus the earlier years, with a short guided tour of what changed.
// Data: data/globe.{json,bin}, made by scripts/build_november.py. Look and shaders follow orbit/pulse.js.
// Links: #slide=2  #compare  #close=2026  #diff  #region=gulf (combine with &). Returns to the first slide after 1 idle minute; ?idle=30 changes the seconds, ?idle=0 turns it off.

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { Pass } from "three/addons/postprocessing/Pass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

const $ = (id) => document.getElementById(id);
const D2R = Math.PI / 180, R = 10;
const C_LO = 150, C_HI = 320;      // colour and height scale, W/m2 (same as Heatwave)
const D_SHOW = 60;                 // difference scale: -60 .. +60 W/m2
const SUB = 2, RELIEF = 1.4, DOT_GAIN = 0.6;
const DAY_SEC = 1.5;               // seconds per day in the close-up
const MOVE = 1.2;                  // seconds for an Earth to grow or the camera to turn
const DIST = 54.6, FIT = 0.325;    // camera distance, tan(half field of view) when one Earth fills the screen
const IDLE = +(new URLSearchParams(location.search).get("idle") ?? 60);   // seconds without a touch before returning to the first slide
const PITTSBURGH = [40.44, -79.99];

// the opening slides. aim = where the globe faces [lat, lon], box = outline the central Pacific, scale = show the colour bar
const SLIDES = [
  { aim: [30, -84], head: "Can somebody tell the clouds it's winter?", next: "Begin →",
    text: ["Why we are having a record snowless season"],
    source: "National Weather Service Pittsburgh, as of December 2, 2026." },
  { aim: [10, -128], box: true, head: "The Pacific is running hot",
    text: ["Every few years the tropical Pacific warms up. This is El Niño, and this year’s is very strong. From September to November, the water in this box averaged <b>2.7 °C (4.9 °F) above normal</b>. In 2024 and 2025 it was slightly below.",
      "El Niño can pull the winter jet stream south, which often leaves the northern US milder. "],
    source: "Ocean temperatures: NOAA Climate Prediction Center, Oceanic Niño Index." },
  { aim: [68, -84], head: "The polar vortex broke early",
    text: ["The polar vortex is a ring of strong winds high above the Arctic that helps keep the coldest air up north. But around November 10, those winds reversed directions, which is <b>the earliest vortex breakdown on record</b>.",
      "A broken vortex can send cold Arctic air down south, but Pittsburgh’s November still ended about 4 °F warmer than average.",
      "So why is it still warm? El Niño is a big suspect, and we can look for it using satellite maps that show heat leaving Earth"],
    source: "Vortex: CNN, November 12, 2026, and Severe Weather Europe. Temperature: National Weather Service Pittsburgh." },
  { aim: [12, -122], scale: true, head: "Looking for El&nbsp;Niño from space", 
    text: ["Here, we use two small NASA satellites, called PREFIRE, that measures the heat Earth sends out to space.",
      "<b>Red and raised:</b> a lot of heat gets out, from warm land or sea under clear sky.<br><b>Blue and low:</b> little heat gets out, because of ice or the cold tops of tall storm clouds."],
    source: "Heat: NASA PREFIRE satellites. This globe is the average for November 1–28, 2026." },
  { aim: [6, -172], places: true, head: "Four places to look", next: "Compare three Novembers →",
    text: ["El Niño tends to push storms and winds around in a familiar way. If it’s at work this year, these four places should show evidence."],
    source: "The arrows illustrate a typical El Niño, described by NOAA. They are not measurements." },
];

// the "four places" slide: each place in turn, where the globe faces, and why it matters
const PLACES = [
  { r: "pacific", aim: [6, -172], why: "Warm water spreads to the pacific, and tall storms follow it." },
  { r: "indonesia", aim: [4, 148], why: "Storms usually gather here, but El Niño would draw them away." },
  { r: "gulf", aim: [24, -108], why: "The jet stream shifts south, bringing more storms." },
  { r: "namerica", aim: [36, -108], why: "Mild Pacific air spreads across the north." },
];
const PLACE_SEC = 5;               // seconds on each place
// arrows drawn on the globe: which places they belong to, and their path as [lat, lon > 0 going east]
const FLOWS = [
  { r: ["pacific", "indonesia"], color: "#a9d4ff", size: 46, wide: 5, n: 70, speed: 0.16, path: [[-2, 122], [2, 145], [2, 170], [0, 195], [0, 214]] },   // storms
  { r: ["gulf"], color: "#ffffff", size: 15, wide: 2.2, n: 90, speed: 0.34, path: [[36, 190], [36, 212], [31, 236], [27, 258], [28, 276], [34, 294]] },    // jet stream
  { r: ["namerica"], color: "#ffb37a", size: 26, wide: 5, n: 80, speed: 0.2, path: [[44, 200], [50, 222], [51, 242], [49, 262], [46, 280]] },              // mild air
];

// names, camera aim [lat, lon] and the tour's words. Numbers are filled in from globe.json.
const REGIONS = {
  pacific: { name: "Central Pacific", aim: [10, -128], head: "The storms moved here",
    text: ["El Niño warms this stretch of the ocean, and warm water creates tall storm clouds, and their cold tops let much less heat out to space, resulting in the negative difference in heat emission.",
      "The blue strand shows cold storm cloud tops."] },
  indonesia: { name: "Indonesia", aim: [8, 128], head: "And thinned out here",
    text: ["The Pacific’s biggest storms usually gather around Indonesia. This year, the storms moved to the pacific, which mean more heat got out.",
      "The rise in heat emission is large against 2025 and smaller against 2024, so this is a supporting clue of strong El Niño."] },
  gulf: { name: "Gulf Coast", aim: [22, -98], head: "A cloudier southern US",
    text: ["El Niño often pulls the winter jet stream south, steering storms along the Gulf Coast. A blue dent here fits this El Niño pattern."] },
  namerica: { name: "North America", aim: [38, -92], head: "Warmer toward home",
    text: ["A little more heat left North America than in either earlier year. When the jet stream runs south, mild Pacific air can spread across the north.",
      "That tilts Pittsburgh toward a mild winter."] },
};
const KEYS = Object.keys(REGIONS);

// ---------------------------------------------------------------- colours

const TURBO = [[0.13572138, 4.6153926, -42.66032258, 132.13108234, -152.94239396, 59.28637943],
  [0.09140261, 2.19418839, 4.84296658, -14.18503333, 4.27729857, 2.82956604],
  [0.1066733, 12.64194608, -60.58204836, 110.36276771, -89.90310912, 27.34824973]];
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ease = (x) => x * x * (3 - 2 * x);
const turbo = (t) => { const x = clamp(t); return TURBO.map((c) => clamp(c.reduceRight((s, k) => s * x + k, 0))); };
const COOL = [0.16, 0.5, 1.0], MID = [0.36, 0.4, 0.43], WARM = [1.0, 0.36, 0.16];
const diverge = (t) => { const d = clamp(t) * 2 - 1, e = d < 0 ? COOL : WARM, k = Math.abs(d) ** 0.7; return MID.map((m, i) => m + (e[i] - m) * k); };
const css = (c) => `rgb(${c.map((v) => Math.round(v * 255)).join(",")})`;
const g = (c) => `vec3(${c.map((v) => v.toFixed(8)).join(",")})`;
const COLOUR_GLSL = `
  vec3 turbo(float t) {
    return clamp(${[0, 1, 2, 3, 4].map((i) => `${g(TURBO.map((c) => c[i]))} + t * (`).join("")}${g(TURBO.map((c) => c[5]))}${")".repeat(5)}, 0.0, 1.0);
  }
  vec3 diverge(float t) { float d = t * 2.0 - 1.0; return mix(${g(MID)}, d < 0.0 ? ${g(COOL)} : ${g(WARM)}, pow(abs(d), 0.7)); }`;

// ---------------------------------------------------------------- scene

const renderer = new THREE.WebGLRenderer({ antialias: false });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setClearColor(new THREE.Color().setRGB(0.0006, 0.0012, 0.0015, THREE.SRGBColorSpace));   // becomes #020405 after the output pass
$("view").append(renderer.domElement);
const canvas = renderer.domElement;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 500);
const controls = new OrbitControls(camera, canvas);
Object.assign(controls, { enableDamping: true, enablePan: false, minDistance: 14, maxDistance: 80 });

const vec = (lat, lon, r = 1) => {
  const la = lat * D2R, lo = lon * D2R, c = Math.cos(la);
  return new THREE.Vector3(c * Math.cos(lo), Math.sin(la), -c * Math.sin(lo)).multiplyScalar(r);
};
scene.add(new THREE.Mesh(new THREE.SphereGeometry(R * 0.998, 128, 96), new THREE.MeshBasicMaterial({ color: 0 })));   // hides the far side

// the Earths. rect = where each one is drawn, as fractions of the screen [left, top, width, height]
const YEARS = [2024, 2025, 2026];
const globes = [...YEARS, "diff"].map((id, i) => ({ id, i, rect: [0, 0, 1, 1], from: null, to: null, group: new THREE.Group(), mix: 1, fade: 0, key: null }));
for (const q of globes) scene.add(q.group);

const portrait = () => innerWidth < innerHeight * 0.9;
function rectFor(q, mode, active) {
  const off = (side) => (portrait() ? [0, side < 0 ? -0.4 : 1, 1, 0.3] : [side < 0 ? -1 / 3 : 1, 0, 1 / 3, 1]);
  if (mode === "intro") return q === globes[2] ? (portrait() ? [0, 0, 1, 0.42] : [0.42, 0, 0.58, 1]) : q.id === "diff" ? rectFor(q, "compare") : off(-1);
  if (mode === "compare") return q.id === "diff" ? (portrait() ? [0, 1, 1, 1] : [1, 0, 0.7, 1]) : portrait() ? [0, 0.1 + q.i * 0.26, 1, 0.26] : [q.i / 3, 0, 1 / 3, 0.86];   // 0.86: sit above the middle, leaving room for the captions
  if (mode === "close") return q === active ? [0, 0, 1, portrait() ? 0.85 : 0.93] : off(q.i < active.i ? -1 : 1);
  return q.id === "diff" ? (portrait() ? [0, 0.1, 1, 0.42] : [0, 0, 0.72, 1]) : off(-1);
}
function aimCamera(q) {                            // set the shared camera up for one Earth's slice of the screen
  const w = q.rect[2] * innerWidth, h = q.rect[3] * innerHeight;
  const t = Math.max(FIT, 0.24 / (w / h));         // narrow slice: widen the view until the whole Earth fits
  camera.aspect = w / h; camera.fov = (2 * Math.atan(t)) / D2R;
  camera.updateProjectionMatrix();
  return (FIT / t) * (h / 900);                    // how big this Earth is, for dot sizes
}
const onScreen = (q) => q.rect[0] < 0.999 && q.rect[0] + q.rect[2] > 0.001 && q.rect[1] < 0.999 && q.rect[1] + q.rect[3] > 0.001;

class EarthsPass extends Pass {
  constructor() { super(); this.needsSwap = false; }
  render(r, write, read) {
    const W = read.width, H = read.height, auto = r.autoClear;
    r.autoClear = false;
    read.viewport.set(0, 0, W, H); read.scissorTest = false;
    r.setRenderTarget(read); r.clear();
    for (const q of globes) {
      if (!onScreen(q) || !q.points) continue;
      const [x, y, w, h] = q.rect, box = [x * W, (1 - y - h) * H, w * W, h * H].map(Math.round);
      read.viewport.set(...box); read.scissor.set(...box); read.scissorTest = true;
      const size = aimCamera(q);
      for (const o of globes) o.group.visible = o === q;
      q.points.material.uniforms.uSize.value = 90 * size * r.getPixelRatio();
      // three small Earths get a little more light in front; it fades out as one grows to fill the screen
      if (q.id !== "diff") q.points.material.uniforms.uFront.value = 0.3 * clamp((1 - q.rect[2]) * 1.5);
      r.setRenderTarget(read); r.render(scene, camera);
    }
    read.viewport.set(0, 0, W, H); read.scissorTest = false;
    r.autoClear = auto;
  }
}
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.55, 0.5, 0.55);
composer.addPass(new EarthsPass()); composer.addPass(bloom); composer.addPass(new OutputPass());

const dotMaterial = (div) => new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  uniforms: { uMix: { value: 1 }, uSize: { value: 90 }, uFront: { value: div ? 1 : 0 }, uDim: { value: 1 } },
  vertexShader: `
    attribute float aA, aB, aLA, aLB;
    uniform float uMix, uSize, uFront, uDim;
    varying vec3 vC;
    ${COLOUR_GLSL}
    void main() {
      float v = clamp(mix(aA, aB, uMix), 0.0, 1.0), light = 1.9 * uDim * mix(aLA, aLB, uMix);
      vec3 p = position * (${(R * 1.002).toFixed(3)} + v * ${RELIEF.toFixed(2)});
      vC = ${div ? "pow(diverge(v), vec3(2.2)) * (0.1 + 0.5 * abs(v * 2.0 - 1.0))" : "pow(turbo(v), vec3(2.2)) * (0.13 + 0.2 * v)"} * light;
      vec4 mv = modelViewMatrix * vec4(p, 1.0);
      // uFront 0: Heatwave's light (quiet front, glowing rim). 1: evened out, so small or pale Earths read clearly
      vC *= mix(1.0, 0.3 + 2.6 * max(0.0, dot(normalize(normalMatrix * position), normalize(-mv.xyz))), uFront);
      gl_Position = projectionMatrix * mv;
      gl_PointSize = uSize / -mv.z;
      vC *= min(1.0, gl_PointSize * gl_PointSize);   // a dot can't be drawn under 1 px, so on small screens dim it instead
    }`,
  fragmentShader: `
    varying vec3 vC;
    void main() {
      float d = length(gl_PointCoord - 0.5);
      if (d > 0.5) discard;
      gl_FragColor = vec4(vC * (smoothstep(0.5, 0.36, d) + 0.18 * smoothstep(0.5, 0.0, d)) * ${DOT_GAIN}, 1.0);
    }`,
});

// ---------------------------------------------------------------- data

let meta, C, M, cell, nb, W, cLat, cLon, off, masks;

async function load() {
  const get = async (f) => { const r = await fetch(f, { cache: "no-cache" }); if (!r.ok) throw new Error(`${f}: ${r.status}`); return r; };
  const [m, bin, land] = await Promise.all([get("data/globe.json").then((r) => r.json()), get("data/globe.bin").then((r) => r.arrayBuffer()), get("data/land-110m.json").then((r) => r.json())]);
  meta = m; C = meta.cells;
  const buf = new Uint8Array(bin), D = meta.days, slice = (k) => buf.subarray(k * C, (k + 1) * C);
  if (buf.length !== C * (3 + 3 * D + 3)) throw new Error("globe.bin does not match globe.json: rerun build_november.py");
  off = [0]; for (let j = 0; j < 179; j++) off.push(off[j] + meta.n_lon[j]);
  cLat = new Float32Array(C); cLon = new Float32Array(C); nb = new Int32Array(C * 9).fill(-1);
  for (let j = 0, k = 0; j < 180; j++) for (let i = 0, n = meta.n_lon[j]; i < n; i++, k++) {
    cLat[k] = j - 89.5; cLon[k] = ((i + 0.5) / n) * 360 - 180;
    for (let dj = -1, q = 0; dj <= 1; dj++) for (let di = -1; di <= 1; di++, q++) {
      const jj = j + dj; if (jj < 0 || jj > 179) continue;
      const nn = meta.n_lon[jj]; nb[k * 9 + q] = off[jj] + (((Math.floor(((i + 0.5) / n) * nn) + di) % nn) + nn) % nn;
    }
  }
  masks = {};
  for (const r of KEYS) { const [s, n, w, e] = meta.regions[r].box; masks[r] = []; for (let k = 0; k < C; k++) if (cLat[k] >= s && cLat[k] <= n && cLon[k] >= w && cLon[k] <= e) masks[r].push(k); }

  // values as 0..1 on the display scale. Each day keeps a patch's last measurement until a satellite returns,
  // dimmer with age; before its first measurement it shows that November's average, dimmer still (as in Heatwave).
  const [lo, hi] = meta.value_range, norm = (b) => (lo + (b / 254) * (hi - lo) - C_LO) / (C_HI - C_LO);
  const full = new Float32Array(C).fill(1);
  for (const q of globes.slice(0, 3)) {
    const mean = Float32Array.from(slice(q.i), norm);
    q.fields = { avg: { v: mean, l: full } };
    const last = Float32Array.from(mean), when = new Int16Array(C).fill(-1);
    for (let d = 0; d < D; d++) {
      const raw = slice(3 + q.i * D + d), l = new Float32Array(C);
      for (let k = 0; k < C; k++) {
        if (raw[k] !== 255) { last[k] = norm(raw[k]); when[k] = d; }
        l[k] = when[k] < 0 ? 0.3 : Math.max(0.4, 1 - 0.22 * (d - when[k]));
      }
      q.fields[d] = { v: last.slice(), l };
    }
  }
  const [dlo, dhi] = meta.diff_range;
  globes[3].fields = Object.fromEntries(meta.diff_keys.map((k, i) =>
    [k, { v: Float32Array.from(slice(3 + 3 * D + i), (b) => (dlo + (b / 254) * (dhi - dlo)) / (2 * D_SHOW) + 0.5), l: full }]));

  // SUB x SUB dots per patch; each blends the patches around it so heights slope smoothly
  M = C * SUB * SUB; cell = new Uint32Array(M); W = new Float32Array(M * 9);
  const pos = new Float32Array(M * 3), centre = Array.from({ length: C }, (_, k) => vec(cLat[k], cLon[k])), SIG = 0.6 * D2R;
  for (let k = 0, i = 0; k < C; k++) {
    const width = 360 / meta.n_lon[Math.round(cLat[k] + 89.5)];
    for (let a = 0; a < SUB; a++) for (let b = 0; b < SUB; b++, i++) {
      const p = vec(cLat[k] + (a + 0.5) / SUB - 0.5, cLon[k] + ((b + 0.5) / SUB - 0.5) * width);
      p.toArray(pos, i * 3); cell[i] = k;
      let sum = 0;
      for (let q = 0; q < 9; q++) { const o = nb[k * 9 + q]; if (o >= 0) sum += W[i * 9 + q] = Math.exp(-p.distanceToSquared(centre[o]) / (2 * SIG * SIG)); }
      for (let q = 0; q < 9; q++) W[i * 9 + q] /= sum;
    }
  }
  const position = new THREE.BufferAttribute(pos, 3);
  for (const q of globes) {
    const geo = new THREE.BufferGeometry(); geo.setAttribute("position", position);
    for (const a of ["aA", "aB", "aLA", "aLB"]) geo.setAttribute(a, new THREE.BufferAttribute(new Float32Array(M), 1));
    q.points = new THREE.Points(geo, dotMaterial(q.id === "diff")); q.points.frustumCulled = false;
    q.group.add(q.points);
    const first = q.id === "diff" ? "both" : "avg";
    fadeTo(q, first, 0);
    addLines(q, land);
  }
  addFlows(globes[2]);
}

// the moving arrows of the "four places" slide
function addFlows(q) {
  const lift = R + RELIEF + 0.5, at = (p) => vec(p.x, p.y, lift);
  for (const f of FLOWS) {
    f.curve = new THREE.CatmullRomCurve3(f.path.map(([la, lo]) => new THREE.Vector3(la, lo, 0)));
    f.group = new THREE.Group(); f.group.visible = false; f.on = 0; q.group.add(f.group);
    f.line = new THREE.MeshBasicMaterial({ color: f.color, transparent: true, depthWrite: false });
    const pts = Array.from({ length: 41 }, (_, i) => at(f.curve.getPoint(i / 40))), tip = pts[40], dir = tip.clone().sub(pts[39]).normalize();
    f.group.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 80, 0.05, 6), f.line));
    const head = new THREE.Mesh(new THREE.ConeGeometry(0.34, 0.95, 20), f.line);
    head.position.copy(tip).addScaledVector(dir, 0.4); head.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir); f.group.add(head);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(f.n * 3), 3)); geo.setAttribute("aT", new THREE.BufferAttribute(new Float32Array(f.n), 1));
    f.seed = Array.from({ length: f.n }, () => [Math.random(), (Math.random() + Math.random() - 1) * f.wide]);      // start along the path, distance to its side
    geo.setAttribute("aSize", new THREE.BufferAttribute(Float32Array.from({ length: f.n }, () => 0.5 + 0.7 * Math.random()), 1));
    f.dots = new THREE.Points(geo, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { uSize: { value: 1 }, uOn: { value: 0 }, uColor: { value: new THREE.Color(f.color) } },
      vertexShader: `attribute float aT, aSize; uniform float uSize; varying float vA;
        void main() { vA = smoothstep(0.0, 0.2, aT) * smoothstep(1.0, 0.8, aT); vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv;
          vA *= smoothstep(0.15, 0.5, dot(normalize(normalMatrix * position), normalize(-mv.xyz)));   // fade toward the edge of the globe
          gl_PointSize = aSize * uSize / -mv.z * ${(54.6 - 11).toFixed(1)}; }`,
      fragmentShader: `uniform float uOn; uniform vec3 uColor; varying float vA;
        void main() { float d = length(gl_PointCoord - 0.5); gl_FragColor = vec4(uColor, 0.42 * uOn * vA * smoothstep(0.5, 0.05, d)); }`,
    }));
    f.dots.frustumCulled = false; f.group.add(f.dots);
  }
}
const CALM = matchMedia("(prefers-reduced-motion: reduce)").matches;
let place = 0, placeT = 0, placeAuto = true;
const onPlaces = () => mode === "intro" && !!SLIDES[slide].places;
function setPlace(i, auto) { place = i; placeT = 0; placeAuto = auto; turnTo(...PLACES[i].aim); paintPlace(); }
function paintPlace() {
  const here = PLACES[place].r;
  for (const b of document.querySelectorAll("#iBody .place-row")) b.setAttribute("aria-pressed", b.dataset.r === here);
  for (const t of placeTags) t.classList.toggle("on", t.dataset.r === here);
  for (const r of KEYS) globes[2].outline[r].material.color.set(!onPlaces() ? "#b4bcc0" : r === here ? "#ffffff" : "#59636a");
}
function moveFlows(now, dt) {
  const show = onPlaces(), dim = globes[2].points.material.uniforms.uDim;
  dim.value += ((show ? 0.5 : 1) - dim.value) * Math.min(1, dt * 4);
  if (show && placeAuto && !CALM && (placeT += dt) > PLACE_SEC) setPlace((place + 1) % PLACES.length, true);
  for (const f of FLOWS) {
    f.on = clamp(f.on + (show && f.r.includes(PLACES[place].r) ? dt : -dt) * 2);
    f.group.visible = f.on > 0;
    if (!f.on) continue;
    f.line.opacity = 0.75 * f.on;
    const u = f.dots.material.uniforms, pos = f.dots.geometry.attributes.position, aT = f.dots.geometry.attributes.aT;
    u.uOn.value = f.on; u.uSize.value = f.size * aimCamera(globes[2]) * renderer.getPixelRatio();
    f.seed.forEach(([s, side], i) => {
      const t = (s + (CALM ? 0 : (now / 1000) * f.speed)) % 1, p = f.curve.getPoint(t);
      vec(p.x + side, p.y, R + RELIEF + 0.4).toArray(pos.array, i * 3); aT.array[i] = t;
    });
    pos.needsUpdate = aT.needsUpdate = true;
  }
}

// coastlines and region outlines, drawn level so they stay smooth whatever the dots do
function addLines(q, land) {
  const at = (lat, lon) => vec(lat, lon, R + RELIEF * 0.6);
  const { scale, translate } = land.transform, seg = [];
  for (const arc of land.arcs) {
    let x = 0, y = 0, prev = null;
    for (const [dx, dy] of arc) {
      x += dx; y += dy;
      const p = at(clamp(y * scale[1] + translate[1], -89.9, 89.9), x * scale[0] + translate[0]);
      if (prev) seg.push(prev.x, prev.y, prev.z, p.x, p.y, p.z);
      prev = p;
    }
  }
  const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.Float32BufferAttribute(seg, 3));
  q.coast = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: "#dfeaf0", transparent: true, opacity: 0.28, depthWrite: false }));
  q.group.add(q.coast);
  q.outline = {};
  for (const r of KEYS) {
    const [s, n, w, e] = meta.regions[r].box, pts = [], edge = (a, b, f) => { const c = Math.ceil(Math.abs(b - a)); for (let i = 0; i < c; i++) pts.push(f(a + ((b - a) * i) / c)); };
    // a level outline just above the dots, so the frame stays the same shape on every Earth
    const lift = (lat, lon) => vec(lat, lon, R + RELIEF * 0.95);
    edge(w, e, (o) => lift(s, o)); edge(s, n, (a) => lift(a, e)); edge(e, w, (o) => lift(n, o)); edge(n, s, (a) => lift(a, w));
    const mesh = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), pts.length * 2, 0.03, 6, true), new THREE.MeshBasicMaterial({ color: "#b4bcc0" }));
    mesh.visible = false; q.group.add(mesh); q.outline[r] = mesh;
  }
}

// cross-fade an Earth from whatever it shows now to another field ("avg", a day number, or a comparison)
function fadeTo(q, key, seconds) {
  const at = q.points.geometry.attributes, f = q.fields[key], A = at.aA.array, B = at.aB.array, LA = at.aLA.array, LB = at.aLB.array, k = q.mix;
  for (let m = 0; m < M; m++) {
    A[m] += (B[m] - A[m]) * k; LA[m] += (LB[m] - LA[m]) * k;
    let s = 0;
    for (let i = m * 9, n = cell[m] * 9, e = i + 9; i < e; i++, n++) if (W[i]) s += W[i] * f.v[nb[n]];
    B[m] = s; LB[m] = f.l[cell[m]];
  }
  for (const a of Object.values(at)) if (a !== at.position) a.needsUpdate = true;
  q.key = key; q.fade = seconds; q.mix = seconds ? 0 : 1;
  q.points.material.uniforms.uMix.value = q.mix;
}

// ---------------------------------------------------------------- state

let mode = "intro", slide = 0, active = globes[2], region = "pacific", base = "both", playing = true;
let move = 1, cam = null;

function setMode(m, q = active, instant = false) {
  const was = active;
  mode = m; active = m === "diff" ? globes[3] : q;
  document.body.className = m;
  for (const o of globes) { o.from = [...o.rect]; o.to = rectFor(o, m, active); if (instant) o.rect = [...o.to]; }
  move = instant ? 1 : 0;
  if (m !== "close" && was.id !== "diff" && was.key !== "avg") fadeTo(was, "avg", MOVE);
  if (m === "close") { if (was !== active && was.id !== "diff" && was.key !== "avg") fadeTo(was, "avg", MOVE); fadeTo(active, 0, MOVE); setPlaying(true); }
  turnTo(...(m === "intro" ? SLIDES[slide].aim : m === "compare" && region === "pacific" ? [12, -122] : REGIONS[region].aim), DIST, instant);
  paint();
}
function setRegion(r) { region = r; turnTo(...REGIONS[r].aim); paint(); }
function setBase(b) { base = b; fadeTo(globes[3], b, 0.8); paint(); }
function setPlaying(p) { playing = p; $("play").textContent = p ? "❚❚" : "▶"; $("play").setAttribute("aria-label", p ? "Pause" : "Play"); }
function setDay(d, seconds) { fadeTo(active, d, seconds); paintDay(); }
function startOver() { region = "pacific"; if (base !== "both") setBase("both"); slide = 0; setMode("intro", globes[2]); }
function setSlide(n) {
  if (n < 0) return;
  if (n >= SLIDES.length) return setMode("compare");
  slide = n; place = 0; placeT = 0; placeAuto = true; turnTo(...SLIDES[n].aim); paint();
}

function turnTo(lat, lon, dist = DIST, instant = false) {
  const p = camera.position, d0 = p.length() || 1;
  cam = { k: instant ? 1 : 0, a: [Math.asin(p.y / d0) / D2R, Math.atan2(-p.z, p.x) / D2R, d0], b: [lat, lon, dist] };
  cam.b[1] = cam.a[1] + ((((lon - cam.a[1] + 180) % 360) + 360) % 360) - 180;       // the short way round
}
controls.addEventListener("start", () => { cam = null; placeAuto = false; });       // turning the globe by hand stops the tour

// ---------------------------------------------------------------- words and numbers on screen

const signed = (x) => `${x > 0 ? "+" : "−"}${Math.abs(Math.round(x))}`;
const regionAvg = (q, d) => { let s = 0; for (const k of masks[region]) s += q.fields[d].v[k]; return C_LO + (s / masks[region].length) * (C_HI - C_LO); };

$("regions").innerHTML = KEYS.map((r) => `<button data-r="${r}">${REGIONS[r].name}</button>`).join("");
$("caps").innerHTML = YEARS.map((y, i) => `<button class="cap" data-i="${i}" aria-label="Open November ${y}"><b>${y}</b><span class="v"></span><small></small></button>`).join("");
const caps = [...$("caps").children];
const tags = globes.map(() => { const t = document.createElement("div"); t.className = "tag place"; t.textContent = "Pittsburgh"; document.body.append(t); return t; });
const placeTags = PLACES.map(({ r }) => { const t = document.createElement("div"); t.className = "tag area"; t.dataset.r = r; t.textContent = REGIONS[r].name; t.hidden = true; document.body.append(t); return t; });

function paint() {
  const R0 = REGIONS[region], S = meta.regions[region], show = (id, on) => { $(id).hidden = !on; };
  $("head").textContent = mode === "compare" ? "Late Autumns" : mode === "close" ? `November ${active.id}` : "What changed in 2026";
  $("sub").textContent = mode === "compare" ? "Average heat leaving Earth for space"
    : mode === "close" ? "Day by day. Click the globe to zoom in." : "November 2026 minus earlier Novembers.";
  $("back").textContent = "← All three years";
  const intro = mode === "intro"; show("intro", intro);
  show("back", mode !== "compare" && !intro); show("next", mode !== "diff" && !intro); show("reset", mode !== "close" && !intro); show("bases", mode === "diff"); show("story", mode === "diff");
  show("regions", !intro); show("caps", mode === "compare"); document.querySelector("footer").hidden = mode !== "close";
  for (const b of $("regions").children) b.setAttribute("aria-pressed", b.dataset.r === region);
  for (const b of $("bases").children) b.setAttribute("aria-pressed", b.dataset.b === base);
  for (const q of globes) { for (const r of KEYS) q.outline[r].visible = onPlaces() ? q === globes[2] : r === region && (!intro || !!SLIDES[slide].box); q.coast.material.opacity = mode === "close" ? 0.12 : 0.28; }   // daily relief is busy: keep coastlines faint
  caps.forEach((c, i) => { c.querySelector(".v").textContent = `${Math.round(S.mean[YEARS[i]])} W/m²`; c.querySelector("small").textContent = `${R0.name} average`; });

  const div = mode === "diff", scale = div ? diverge : turbo;
  $("bar").style.background = `linear-gradient(90deg, ${Array.from({ length: 13 }, (_, i) => css(scale(i / 12))).join(",")})`;
  $("barLabels").innerHTML = (div ? [`−${D_SHOW}`, "same", `+${D_SHOW}`] : [C_LO, (C_LO + C_HI) / 2, C_HI]).map((v) => `<span>${v}</span>`).join("");
  $("legTitle").textContent = div ? "Change in heat leaving Earth, W(Watts)/m²" : "Heat leaving Earth, W(Watts)/m²";
  $("legText").textContent = div ? ""
    : "Tall and red: warm ground or sea under clear sky. Low and blue: ice, or the cold tops of tall clouds.";
  if (intro) {
    const s = SLIDES[slide];
    $("intro").className = slide ? "" : "cover";
    $("iBody").innerHTML = `<h2>${s.head}</h2>${s.text.map((t) => `<p>${t}</p>`).join("")}`
      + (s.scale ? `<div class="bar" style="background:${$("bar").style.background}"></div><div class="bar-labels"><span>${C_LO} W/m²</span><span>${C_HI} W/m²</span></div>` : "")
      + (s.places ? `<div class="place-list">${PLACES.map((p) => `<button class="place-row" data-r="${p.r}"><b>${REGIONS[p.r].name}</b><span>${p.why}</span></button>`).join("")}</div>` : "");
    $("iBody").replaceWith($("iBody").cloneNode(true));      // restart the fade-in
    $("iSource").textContent = s.source;
    $("iBack").hidden = slide === 0; $("iNext").textContent = s.next || "Next →";
    $("iDots").innerHTML = SLIDES.map((_, i) => `<i class="${i === slide ? "on" : ""}"></i>`).join("");
    $("iDots").setAttribute("aria-label", `Slide ${slide + 1} of ${SLIDES.length}`);
  }
  paintPlace();
  if (div) {
    const [d, lo, hi] = S.diff[base];
    $("sHead").textContent = R0.head; $("sNum").textContent = `${signed(d)} W/m²`; $("sNum").style.color = css(diverge(d < 0 ? 0.1 : 0.9));
    $("sUnit").textContent = `${R0.name}, 2026 vs ${base === "both" ? "2024 and 2025" : base} (likely ${signed(lo)} to ${signed(hi)})`;
    $("sText").innerHTML = R0.text.map((t) => `<p class="text">${t}</p>`).join("");
  }
  if (mode === "close") {          // circles: the chosen region each day, on one scale for all three years
    const all = globes.slice(0, 3).flatMap((q) => Array.from({ length: meta.days }, (_, d) => regionAvg(q, d))), lo = Math.min(...all), hi = Math.max(...all);
    $("timeline").innerHTML = `<div class="tl-line"></div>` + Array.from({ length: meta.days }, (_, d) => {
      const t = (regionAvg(active, d) - lo) / (hi - lo), s = 7 + 17 * t, x = ((d + 0.5) / meta.days) * 100;
      return `<i data-d="${d}" style="left:${x}%;width:${s}px;height:${s}px;background:${css(turbo(0.12 + 0.76 * t))}"></i>${d % 7 === 0 ? `<span style="left:${x}%">Nov ${d + 1}</span>` : ""}`;
    }).join("");
    paintDay();
  }
}
function paintDay() {
  const d = active.key;
  for (const c of $("timeline").querySelectorAll("i")) c.classList.toggle("on", +c.dataset.d === d);
  $("dayOut").children[0].textContent = `Nov ${d + 1}, ${active.id}`;
  $("dayOut").children[1].textContent = `${REGIONS[region].name} ${Math.round(regionAvg(active, d))} W/m²`;   // each patch's latest measurement
  $("timeline").setAttribute("aria-valuenow", d + 1); $("timeline").setAttribute("aria-valuetext", `November ${d + 1}`);
}

// ---------------------------------------------------------------- input

$("regions").onclick = (e) => { const r = e.target.dataset.r; if (r) setRegion(r); };
$("bases").onclick = (e) => { const b = e.target.dataset.b; if (b && b !== base) setBase(b); };
caps.forEach((c, i) => { c.onclick = () => setMode("close", globes[i]); });
$("next").onclick = () => { region = "pacific"; setMode("diff"); };
$("back").onclick = () => setMode("compare");
$("reset").onclick = startOver;
$("iNext").onclick = () => setSlide(slide + 1);
$("iBack").onclick = () => setSlide(slide - 1);
$("intro").addEventListener("click", (e) => { const b = e.target.closest(".place-row"); if (b) setPlace(PLACES.findIndex((p) => p.r === b.dataset.r), false); });
$("play").onclick = () => setPlaying(!playing);

const dayAt = (x) => { const r = $("timeline").getBoundingClientRect(); return clamp(Math.floor(((x - r.left) / r.width) * meta.days), 0, meta.days - 1); };
let drag = false;
$("timeline").onpointerdown = (e) => { drag = true; $("timeline").setPointerCapture(e.pointerId); setPlaying(false); setDay(dayAt(e.clientX), 0.25); };
$("timeline").onpointermove = (e) => { if (drag && dayAt(e.clientX) !== active.key) setDay(dayAt(e.clientX), 0.25); };
$("timeline").onpointerup = $("timeline").onpointercancel = () => { drag = false; };
addEventListener("keydown", (e) => {
  if (mode === "intro") {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); setSlide(slide + (e.key === "ArrowRight" ? 1 : -1)); }
    return;
  }
  if (e.key === "Escape" && mode !== "compare") setMode("compare");
  if (mode !== "close") return;
  if (e.key === " " && e.target.tagName !== "BUTTON") { e.preventDefault(); setPlaying(!playing); }
  const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  if (step) { e.preventDefault(); setPlaying(false); setDay((active.key + step + meta.days) % meta.days, 0.25); }
});

// a click (not a drag) opens an Earth, or zooms in on a spot once one is open
const ray = new THREE.Raycaster(), hit = new THREE.Vector3(), ball = new THREE.Sphere(new THREE.Vector3(), R * 1.06);
function pick(x, y) {
  const q = globes.find((o) => onScreen(o) && x / innerWidth >= o.rect[0] && x / innerWidth < o.rect[0] + o.rect[2] && y / innerHeight >= o.rect[1] && y / innerHeight < o.rect[1] + o.rect[3]);
  if (!q) return null;
  aimCamera(q); camera.updateMatrixWorld();
  ray.setFromCamera(new THREE.Vector2(((x / innerWidth - q.rect[0]) / q.rect[2]) * 2 - 1, 1 - ((y / innerHeight - q.rect[1]) / q.rect[3]) * 2), camera);
  return ray.ray.intersectSphere(ball, hit) ? q : null;
}
let down = null;
canvas.addEventListener("pointerdown", (e) => { down = [e.clientX, e.clientY, performance.now()]; });
canvas.addEventListener("pointerup", (e) => {
  if (mode === "intro" || !down || move < 1 || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5 || performance.now() - down[2] > 400) return;
  const q = pick(e.clientX, e.clientY);
  if (!q) { if (mode !== "compare" && camera.position.length() < DIST * 0.85) turnTo(...REGIONS[region].aim); return; }   // click the dark: whole Earth again
  if (mode === "compare") return setMode("close", q);
  const p = hit.clone().normalize();
  turnTo(Math.asin(p.y) / D2R, Math.atan2(-p.z, p.x) / D2R, Math.max(R + 6, camera.position.length() * 0.6));
});
canvas.addEventListener("pointermove", (e) => { if (!e.buttons && meta) canvas.style.cursor = mode !== "intro" && pick(e.clientX, e.clientY) ? "pointer" : "grab"; });

let lastTouch = performance.now();
for (const ev of ["pointerdown", "pointermove", "keydown", "wheel"]) addEventListener(ev, () => { lastTouch = performance.now(); }, { passive: true });
document.addEventListener("visibilitychange", () => { lastTouch = performance.now(); });      // time in another tab doesn't count

// ---------------------------------------------------------------- frame

function resize() {
  renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight); bloom.setSize(innerWidth, innerHeight);
  for (const q of globes) { q.to = rectFor(q, mode, active); q.rect = [...q.to]; }
  move = 1;
}
addEventListener("resize", resize);

const pin = vec(...PITTSBURGH), pinAt = new THREE.Vector3(), view = new THREE.Vector3();
function placeLabels() {
  globes.forEach((q, i) => {
    const t = tags[i];
    view.copy(camera.position).normalize();
    // hidden past the horizon, while Earths are moving, and where the label would sit over a neighbour
    if (!onScreen(q) || move < 1 || pin.dot(view) < R / camera.position.length() + 0.12) { t.hidden = true; return; }
    aimCamera(q); camera.updateMatrixWorld();
    pinAt.copy(pin).multiplyScalar(R * 1.002 + RELIEF * 0.5).project(camera);
    const x = (q.rect[0] + ((pinAt.x + 1) / 2) * q.rect[2]) * innerWidth, y = (q.rect[1] + ((1 - pinAt.y) / 2) * q.rect[3]) * innerHeight;
    t.hidden = Math.abs(pinAt.x) > 1 || Math.abs(pinAt.y) > 1;
    t.style.transform = `translate(${x + 7.5}px, ${y - 9.5}px)`;
  });
  placeTags.forEach((t) => {
    const [s, n, w, e] = meta.regions[t.dataset.r].box, north = t.dataset.r === "namerica", q = globes[2];
    const p = vec(north ? n : s, (w + e) / 2);
    if (!onPlaces() || move < 1 || p.dot(view.copy(camera.position).normalize()) < 0.42) { t.hidden = true; return; }
    aimCamera(q); camera.updateMatrixWorld(); p.multiplyScalar(R + RELIEF * 0.95).project(camera); t.hidden = false;
    t.style.transform = `translate(${(q.rect[0] + ((p.x + 1) / 2) * q.rect[2]) * innerWidth}px, ${(q.rect[1] + ((1 - p.y) / 2) * q.rect[3]) * innerHeight + (north ? -38 : 6)}px) translateX(-50%)`;
  });
  if (mode !== "compare") return;
  caps.forEach((c, i) => {
    const [x, y, w, h] = globes[i].rect, pw = w * innerWidth, ph = h * innerHeight;
    if (portrait()) { c.style.left = `${innerWidth - 70}px`; c.style.top = `${(y + h / 2) * innerHeight - 24}px`; }
    else { c.style.left = `${(x + w / 2) * innerWidth}px`; c.style.top = `${Math.min(innerHeight - 200, ph / 2 + Math.min(pw * 0.46, ph * 0.33) + 28)}px`; }
    c.style.opacity = move < 1 ? 0 : 1;
  });
}

let last = performance.now();
function tick(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (move < 1) { move = Math.min(1, move + dt / MOVE); const e = ease(move); for (const q of globes) q.rect = q.from.map((a, i) => a + (q.to[i] - a) * e); }
  for (const q of globes) if (q.mix < 1) { q.mix = Math.min(1, q.mix + dt / q.fade); q.points.material.uniforms.uMix.value = ease(q.mix); }
  if (mode === "close" && playing && move >= 1 && active.mix >= 1) setDay((active.key + 1) % meta.days, DAY_SEC);
  if (cam) {
    cam.k = Math.min(1, cam.k + dt / MOVE); const e = ease(cam.k), [la, lo, d] = cam.a.map((a, i) => a + (cam.b[i] - a) * e);
    camera.position.copy(vec(la, lo, d)); if (cam.k >= 1) cam = null;
  }
  controls.update();
  if (IDLE && now - lastTouch > IDLE * 1000) { lastTouch = now; if (mode !== "intro" || slide) startOver(); else turnTo(...SLIDES[0].aim); }
  moveFlows(now, dt);
  composer.render(); placeLabels();
  requestAnimationFrame(tick);
}

try {
  camera.position.copy(vec(12, -122, DIST));
  resize(); await load();
  const h = new URLSearchParams(location.hash.slice(1));
  if (REGIONS[h.get("region")]) region = h.get("region");
  const y = globes.find((q) => String(q.id) === h.get("close"));
  slide = clamp(Math.round(+h.get("slide") || 1), 1, SLIDES.length) - 1;
  setMode(h.has("diff") ? "diff" : y ? "close" : h.has("compare") || h.has("region") ? "compare" : "intro", y, true);
  $("status").remove();
  requestAnimationFrame((t) => { last = t; tick(t); });
} catch (err) { console.error(err); $("status").textContent = `Could not load: ${err.message}`; }
