// "What am I hearing?" explainer: real spectra from the player's day of data, each playable.

const $ = (id) => document.getElementById(id);
const INK = { primary: "#e6e6ea", secondary: "#c3c2b7", muted: "#8a8d98", grid: "#24262d", axis: "#383835", surface: "#13151b" };
const SERIES = ["#3987e5", "#d95926", "#199e70", "#c98500"]; // validated dark categorical slots 1–4
const INFERNO = ["#000004", "#1b0c41", "#4a0c6b", "#781c6d", "#a52c60", "#cf4446", "#ed6925", "#fb9b06", "#fcffa4"];

// real measurements from one day, picked by scripts/prepare_guide.py
const data = await fetch("data/guide.json").then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
  .catch((e) => { $("status").textContent = `Could not load data/guide.json (${e.message}). Run scripts/prepare_guide.py and serve the project folder.`; throw e; });
const nums = (row) => row.map((v) => v ?? NaN);
const WL = data.wavelength_um.map((w, c) => w ?? 0.84 * (c + 1));
const C = WL.length;
const lo = nums(data.lo), hi = nums(data.hi);          // the loudness range each channel has in the player
const good = (c) => data.quality[c] === 0;             // NASA: 0 good, 1 low confidence, 2 masked (switched off)
const masked = (c) => data.quality[c] === 2;
const orbit = { ...data.orbit, rad: data.orbit.rad.map(nums) };

// relative loudness, exactly as the player's default "Relative" mode hears it
const relative = (L) => L.map((x, c) => (Number.isFinite(x) ? clamp01((x - lo[c]) / (hi[c] - lo[c])) : NaN));
const toBT = (L) => L.map((x, c) => brightnessTemp(WL[c], x));
const pitch = (c) => chorusPitch(WL[c], WL);

const BANDS = [
  { key: "short", from: 0, to: 4.5, short: "Short", name: "Shortest waves (under 4.5 µm)", sees: "Earth gives off very little heat at these wavelengths, so the readings are noisy." },
  { key: "h2o", from: 4.5, to: 7.6, short: "H₂O", name: "Water vapour (near 6 µm)", sees: "Partly blocked by water vapour, so it sees air partway up, colder than the ground." },
  { key: "win", from: 8, to: 12.5, short: "Window", name: "Window (8–12 µm)", sees: "Air is nearly transparent here, so these channels see the ground or cloud tops. Biggest swings." },
  { key: "co2", from: 12.5, to: 17, short: "CO₂", name: "CO₂ (around 15 µm)", sees: "CO₂ blocks much of the view, so it sees colder air higher up. The middle of this band is switched off in this detector." },
  { key: "fir", from: 17, to: 54, short: "Far-infrared", name: "Far-infrared (over 17 µm)", sees: "Humid air hides the ground here; dry polar air lets it through. PREFIRE's main target. Past 30 µm the readings are noisier." },
];
const bandOf = (w) => BANDS.find((b) => w >= b.from && w < b.to) ?? null;

const windowChannels = WL.map((w, c) => c).filter((c) => WL[c] >= 10 && WL[c] <= 12);
const windowT = (L) => windowChannels.reduce((s, c) => s + brightnessTemp(WL[c], L[c]), 0) / windowChannels.length;

const PLACES = [
  { key: "sea", name: "Arabian Sea, clear", note: "Warm sea under humid air. The window channels see almost to the surface, while the far-infrared is held back by water vapour." },
  { key: "storm", name: "Pacific storm top", note: "A tall storm in the central Pacific, just north of the El Niño region. The cloud top is so cold and high that all of these channels drop, and the chord almost disappears." },
  { key: "desert", name: "Namibia, daytime", note: "The hottest ground of the day. The window channels are at their loudest, but the far-infrared looks much like it does over the sea." },
  { key: "ice", name: "Greenland, polar night", note: "Cold and nearly silent. But the window and the far-infrared read almost the same temperature, because the dry air hides so little." },
].map((p, i) => ({ ...p, ...data.places[p.key], color: SERIES[i], L: nums(data.places[p.key].rad) }));
const where = (p) => `${Math.abs(p.lat).toFixed(0)}°${p.lat < 0 ? "S" : "N"}, ${Math.abs(p.lon).toFixed(0)}°${p.lon < 0 ? "W" : "E"}`;

// ---------------------------------------------------------------- audio

let actx = null, out = null;

function playSpectrum(vals, seconds = 2.4, delay = 0) {
  actx ??= new AudioContext();
  if (!out) {
    const comp = actx.createDynamicsCompressor();
    comp.threshold.value = -18;
    out = actx.createGain();
    out.gain.value = 0.7;
    out.connect(comp).connect(actx.destination);
  }
  actx.resume();
  const now = actx.currentTime + delay, scale = 0.55 / Math.sqrt(C);
  vals.forEach((v, c) => {
    if (!Number.isFinite(v) || v < 0.02) return;
    const osc = actx.createOscillator(), g = actx.createGain();
    osc.frequency.value = pitch(c);
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(v * v * scale * (good(c) ? 1 : 0.35), now + 0.15);   // low-confidence channels are quiet, as in the player
    g.gain.setTargetAtTime(0, now + seconds - 0.5, 0.18);
    osc.connect(g).connect(out);
    osc.start(now);
    osc.stop(now + seconds + 0.6);
  });
}

// ---------------------------------------------------------------- svg helpers

const lin = (d0, d1, r0, r1) => (v) => r0 + ((v - d0) / (d1 - d0)) * (r1 - r0);

function linePath(xs, ys) {
  let d = "", pen = false;
  xs.forEach((x, i) => {
    if (!Number.isFinite(ys[i])) { pen = false; return; }
    d += `${pen ? "L" : "M"}${x.toFixed(1)},${ys[i].toFixed(1)}`;
    pen = true;
  });
  return d;
}

function tooltip(chartEl) {
  let tip = chartEl.querySelector(".tip");
  if (!tip) { tip = document.createElement("div"); tip.className = "tip"; tip.hidden = true; chartEl.append(tip); }
  return {
    show(html, x, y) {
      tip.innerHTML = html;
      tip.hidden = false;
      const w = tip.offsetWidth, maxX = chartEl.clientWidth - w - 6;
      tip.style.left = `${Math.max(6, Math.min(x + 14, maxX))}px`;
      tip.style.top = `${y + 14}px`;
    },
    hide() { tip.hidden = true; },
  };
}

// ---------------------------------------------------------------- spectrum charts (sections 1 + 2)

function spectrumChart(el, series, { height = 300, labelBands = true, surface = null, xMax = 54, trusted = false } = {}) {
  const svg = el.querySelector("svg");
  const W = svg.clientWidth || el.clientWidth - 28, H = height;
  const m = { l: 52, r: series.length > 1 ? 150 : 16, t: labelBands ? 22 : 8, b: 46 };
  const bts = series.map((s) => toBT(s.L).map((t, c) => (trusted && !good(c) ? NaN : t)));
  const all = bts.flatMap((bt) => bt.filter((t, c) => good(c) && Number.isFinite(t)));      // noisy channels don't set the scale
  const yMin = Math.floor(Math.min(...all) / 20) * 20, yMax = Math.ceil(Math.max(...all) / 20) * 20;
  const x = lin(0, xMax, m.l, W - m.r), y = lin(yMin, yMax, H - m.b, m.t);
  const xs = WL.map(x);

  let s = "";
  for (const b of BANDS) {
    const x0 = x(Math.max(b.from, WL[2])), x1 = x(Math.min(b.to, xMax));
    s += `<rect x="${x0}" y="${m.t}" width="${x1 - x0}" height="${H - m.b - m.t}" fill="#fff" opacity="${b.key === "win" ? 0.05 : 0.025}"/>`;
    if (labelBands) s += `<text x="${x0 + 3}" y="${m.t - 8}" fill="${INK.muted}" font-size="11">${b.short}</text>`;
  }
  for (let t = yMin; t <= yMax; t += 20) {
    s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(t)}" y2="${y(t)}" stroke="${INK.grid}"/>`;
    s += `<text x="${m.l - 8}" y="${y(t) + 4}" fill="${INK.muted}" font-size="11" text-anchor="end">${t}${t === yMax ? " K" : ""}</text>`;
  }
  if (surface) {
    s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(surface.T)}" y2="${y(surface.T)}" stroke="${INK.secondary}" opacity="0.6"/>`;
    s += `<text x="${W - m.r - 4}" y="${y(surface.T) - 6}" fill="${INK.secondary}" font-size="11" text-anchor="end">${surface.label} ≈ ${Math.round(surface.T)} K · anything below this line is seeing colder air</text>`;
  }
  s += `<line x1="${m.l}" x2="${W - m.r}" y1="${H - m.b}" y2="${H - m.b}" stroke="${INK.axis}"/>`;
  for (const t of [5, 10, 15, 20, 25, 30, 40, 50].filter((t) => t <= xMax && (t !== 25 || xMax < 40))) {
    const c = WL.findIndex((w) => w >= t);
    s += `<text x="${x(t)}" y="${H - m.b + 16}" fill="${INK.muted}" font-size="11" text-anchor="middle">${t} µm</text>`;
    s += `<text x="${x(t)}" y="${H - m.b + 32}" fill="${INK.muted}" font-size="10" text-anchor="middle" opacity="0.8">${Math.round(pitch(c))} Hz</text>`;
  }
  s += `<text x="${m.l}" y="${H - 2}" fill="${INK.muted}" font-size="10">wavelength · and the pitch it plays in chorus mode</text>`;

  bts.forEach((bt, i) => {
    const line = (keep, style) => `<path d="${linePath(xs, bt.map((t, c) => (keep(c) ? y(t) : NaN)))}" fill="none" stroke="${series[i].color}" stroke-linejoin="round" stroke-linecap="round" ${style}/>`;
    s += line(good, 'stroke-width="2"');
    if (!trusted) bt.forEach((t, c) => { if (!good(c) && t >= yMin && t <= yMax) s += `<circle cx="${xs[c]}" cy="${y(t)}" r="2" fill="${series[i].color}" opacity="0.45"/>`; });
  });

  if (series.length > 1) {
    // direct end labels, nudged apart so they never overlap
    const ends = bts.map((bt, i) => ({ i, y: y(bt.findLast(Number.isFinite)) })).sort((a, b) => a.y - b.y);
    for (let k = 1; k < ends.length; k++) ends[k].y = Math.max(ends[k].y, ends[k - 1].y + 14);
    for (const e of ends) {
      s += `<text x="${x(xMax) + 8}" y="${e.y + 4}" fill="${INK.secondary}" font-size="11">${series[e.i].name}</text>`;
    }
  }
  s += `<g class="hover"></g><rect class="hit" x="${m.l}" y="${m.t}" width="${W - m.l - m.r}" height="${H - m.b - m.t}" fill="transparent"/>`;

  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("height", H);
  svg.innerHTML = s;

  const tip = tooltip(el), hover = svg.querySelector(".hover");
  const hit = svg.querySelector(".hit");
  hit.onmousemove = (e) => {
    const r = svg.getBoundingClientRect();
    const px = e.clientX - r.left;
    let c = 0;
    xs.forEach((xx, k) => { if (WL[k] <= xMax && Math.abs(xx - px) < Math.abs(xs[c] - px)) c = k; });
    const band = bandOf(WL[c]);
    let g = `<line x1="${xs[c]}" x2="${xs[c]}" y1="${m.t}" y2="${H - m.b}" stroke="${INK.muted}"/>`;
    let rows = "";
    bts.forEach((bt, i) => {
      if (!Number.isFinite(bt[c])) return;
      if (bt[c] >= yMin && bt[c] <= yMax) g += `<circle cx="${xs[c]}" cy="${y(bt[c])}" r="4" fill="${series[i].color}" stroke="${INK.surface}" stroke-width="2"/>`;
      rows += `<div class="row"><span class="swatch" style="background:${series[i].color}"></span>${series.length > 1 ? series[i].name : "sees"}<span class="num">${bt[c].toFixed(0)} K</span></div>`;
    });
    hover.innerHTML = g;
    tip.show(
      `<b>Channel ${c + 1}</b> · ${WL[c].toFixed(1)} µm · ${Math.round(pitch(c))} Hz` +
      `<div class="k">${band ? band.name : "between bands"}</div>` +
      (masked(c) ? `<div class="k">switched off, silent</div>` : !good(c) ? `<div class="k">low confidence: noisy, played quietly</div>` : "") + rows,
      e.clientX - el.getBoundingClientRect().left, e.clientY - el.getBoundingClientRect().top);
  };
  hit.onmouseleave = () => { hover.innerHTML = ""; tip.hide(); };
}

function bandCards() {
  const tropics = toBT(PLACES[0].L);
  $("bandCards").innerHTML = BANDS.map((b) => {
    const cs = WL.map((w, c) => c).filter((c) => WL[c] >= b.from && WL[c] < b.to && !masked(c));
    const hz = cs.map(pitch);
    const ok = cs.filter(good), bt = ok.map((c) => Math.round(tropics[c])), a = Math.min(...bt), z = Math.max(...bt), f = hz.map(Math.round), range = (p, q) => (p === q ? p : `${p}–${q}`);
    return `<div class="panel card"><h4>${b.name}</h4><p>${b.sees}</p>
      <div class="hz">${cs.length} channels · ${range(Math.min(...f), Math.max(...f))} Hz · ${ok.length ? `sees ${range(a, z)} K here` : "low confidence"}</div></div>`;
  }).join("");
}

function placesExtras() {
  $("placesLegend").innerHTML = PLACES.map((p, i) =>
    `<button data-i="${i}"><span class="swatch" style="background:${p.color}"></span>${p.name}<span class="play-mini">▶</span></button>`).join("");
  $("placesLegend").onclick = (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const p = PLACES[+b.dataset.i];                  // the clear sea first, then the place, so a quiet place can be heard as a drop
    if (p !== PLACES[0]) playSpectrum(relative(PLACES[0].L), 1.4);
    playSpectrum(relative(p.L), 2.4, p === PLACES[0] ? 0 : 1.7);
  };
  $("placeCards").innerHTML = PLACES.map((p, i) =>
    `<div class="panel card"><h4><span class="swatch" style="background:${p.color}"></span>${p.name}</h4><p>${p.note}</p><div class="hz">${where(p)} · window ${Math.round(windowT(p.L))} K</div></div>`).join("");

  const picks = [5.5, 8.4, 11.4, 13, 18, 28].map((t) => WL.findIndex((w, c) => w >= t && good(c)));
  const bts = PLACES.map((p) => toBT(p.L));
  $("placesTable").innerHTML =
    `<tr><th>Place</th>${picks.map((c) => `<th>${WL[c].toFixed(1)} µm</th>`).join("")}</tr>` +
    PLACES.map((p, i) => `<tr><td>${p.name}</td>${picks.map((c) => `<td>${bts[i][c].toFixed(0)} K</td>`).join("")}</tr>`).join("");
}

// ---------------------------------------------------------------- pitch strip (section 3)

function pitchChart() {
  const el = $("pitchChart"), svg = el.querySelector("svg");
  const W = svg.clientWidth || el.clientWidth - 28;
  const rows = BANDS.length, rowH = 26, m = { l: 150, r: 16, t: 10, b: 30 }, H = m.t + rows * rowH + m.b;
  const fx = (f) => m.l + (Math.log(f / 80) / Math.log(2600 / 80)) * (W - m.l - m.r);
  let s = "";
  for (const [f, n] of [[110, "A2"], [220, "A3"], [440, "A4"], [880, "A5"], [1760, "A6"]]) {
    s += `<line x1="${fx(f)}" x2="${fx(f)}" y1="${m.t}" y2="${H - m.b}" stroke="${INK.grid}"/>`;
    s += `<text x="${fx(f)}" y="${H - m.b + 16}" fill="${INK.muted}" font-size="11" text-anchor="middle">${n} · ${f} Hz</text>`;
  }
  BANDS.forEach((b, r) => {
    const cy = m.t + r * rowH + rowH / 2;
    s += `<text x="${m.l - 12}" y="${cy + 4}" fill="${INK.secondary}" font-size="11" text-anchor="end">${b.name.replace(/ \(.*\)/, "")}</text>`;
    WL.forEach((w, c) => {
      if (bandOf(w) !== b || masked(c)) return;
      s += `<circle cx="${fx(pitch(c))}" cy="${cy}" r="4" fill="${SERIES[0]}" opacity="${good(c) ? 1 : 0.4}" stroke="${INK.surface}" stroke-width="2"><title>ch ${c + 1} · ${w.toFixed(1)} µm · ${Math.round(pitch(c))} Hz</title></circle>`;
    });
  });
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("height", H);
  svg.innerHTML = s;

  const on = WL.filter((w, c) => !masked(c)).length, fir = WL.filter((w, c) => w >= 17 && !masked(c)).length;
  $("farIrCount").innerHTML = `Because pitch follows <em>wavenumber</em>, <strong>${fir} of the ${on} working channels</strong> (the whole far-infrared) are packed into
    the lowest octave and a half (${Math.round(pitch(C - 1))}–${Math.round(pitch(WL.findIndex((w) => w >= 17)))} Hz). That's the thick
    bass you hear. Faded dots are channels NASA marks low confidence, which the player keeps quiet.`;
}

// ---------------------------------------------------------------- orbit (section 4)

const orbitBT = orbit.rad.map(windowT);

function makeLut(stops) {
  const rgb = stops.map((h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16)));
  return (v) => {
    const xx = clamp01(v) * (rgb.length - 1), k = Math.min(rgb.length - 2, Math.floor(xx)), f = xx - k;
    return rgb[k].map((a, j) => a + (rgb[k + 1][j] - a) * f);
  };
}
const inferno = makeLut(INFERNO);

let heatURL = null;
function heatmapImage() {
  if (heatURL) return heatURL;
  const N = orbit.rad.length, cv = document.createElement("canvas");
  cv.width = N; cv.height = C;
  const rel = orbit.rad.map(relative), g = cv.getContext("2d"), img = g.createImageData(N, C);
  for (let i = 0; i < N; i++) {
    for (let c = 0; c < C; c++) {
      const v = rel[i][c], p = (c * N + i) * 4, a = good(c) ? 1 : 0.4;        // low-confidence rows are faded, as in the player
      const [r, gg, b] = Number.isFinite(v) ? inferno(v).map((k, j) => k * a + [21, 22, 26][j] * (1 - a)) : [21, 22, 26];
      img.data[p] = r; img.data[p + 1] = gg; img.data[p + 2] = b; img.data[p + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return (heatURL = cv.toDataURL());
}

function orbitChart() {
  const el = $("orbitChart"), svg = el.querySelector("svg");
  const N = orbit.rad.length;
  const W = svg.clientWidth || el.clientWidth - 28;
  const ROW = 5, m = { l: 120, r: 16, t: 34 }, lineH = 130, gap = 14, heatH = C * ROW, H = m.t + lineH + gap + heatH + 30;
  const x = lin(0, N - 1, m.l, W - m.r);
  const btMin = 200, btMax = 320, y = lin(btMin, btMax, m.t + lineH, m.t);
  const heatTop = m.t + lineH + gap;
  const lat = orbit.at.map((a) => a.lat);
  const day = orbit.at.map((a) => a.sun < 90);

  let s = "";
  // day / night strip
  let start = 0;
  for (let i = 1; i <= N; i++) {
    if (i === N || day[i] !== day[start]) {
      s += `<rect x="${x(start)}" y="${m.t - 12}" width="${x(i - 1) - x(start)}" height="5" rx="2" fill="${day[start] ? "#c9c6b8" : "#2c2f3a"}"/>`;
      if (x(i - 1) - x(start) > 60) s += `<text x="${x(start) + 4}" y="${m.t - 16}" fill="${INK.muted}" font-size="10">${day[start] ? "day side" : "night side"}</text>`;
      start = i;
    }
  }
  for (let t = btMin; t <= btMax; t += 40) {
    s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(t)}" y2="${y(t)}" stroke="${INK.grid}"/>`;
    s += `<text x="${m.l - 8}" y="${y(t) + 4}" fill="${INK.muted}" font-size="11" text-anchor="end">${t} K</text>`;
  }
  s += `<text x="${m.l + 4}" y="${y(btMin) - 6}" fill="${INK.secondary}" font-size="11">window temperature</text>`;

  // where the orbit is: poles and equator crossings
  const events = [];
  for (let i = 1; i < N; i++) if (Math.sign(lat[i]) !== Math.sign(lat[i - 1]) && lat[i] !== 0) events.push([i, "equator"]);
  events.push([lat.indexOf(Math.max(...lat)), "Arctic"], [lat.indexOf(Math.min(...lat)), "Antarctic"]);
  const hot = orbitBT.indexOf(Math.max(...orbitBT));
  const tropics = orbitBT.map((bt, i) => (Math.abs(lat[i]) < 25 ? bt : Infinity));
  const storm = tropics.indexOf(Math.min(...tropics));
  for (const [i, label] of events) {
    s += `<line x1="${x(i)}" x2="${x(i)}" y1="${m.t}" y2="${heatTop + heatH}" stroke="${INK.axis}"/>`;
    s += `<text x="${x(i) + 4}" y="${m.t + 12}" fill="${INK.muted}" font-size="11">${label}</text>`;
  }
  s += `<path d="${linePath(orbitBT.map((_, i) => x(i)), orbitBT.map(y))}" fill="none" stroke="${SERIES[0]}" stroke-width="2" stroke-linejoin="round"/>`;
  s += `<circle cx="${x(storm)}" cy="${y(orbitBT[storm])}" r="4" fill="${SERIES[0]}" stroke="${INK.surface}" stroke-width="2"/>`;
  s += `<circle cx="${x(hot)}" cy="${y(orbitBT[hot])}" r="4" fill="${SERIES[0]}" stroke="${INK.surface}" stroke-width="2"/>`;
  s += `<text x="${x(storm) - 10}" y="${y(orbitBT[storm]) + 4}" text-anchor="end" fill="${INK.secondary}" font-size="11">storm top, Angola: ${Math.round(orbitBT[storm])} K</text>`;
  s += `<text x="${x(hot) + 10}" y="${y(orbitBT[hot]) + 4}" fill="${INK.secondary}" font-size="11">hot ground, Namibia: ${Math.round(orbitBT[hot])} K</text>`;

  // heatmap of every channel, short wavelength (high pitch) on top
  s += `<image href="${heatmapImage()}" x="${m.l}" y="${heatTop}" width="${W - m.l - m.r}" height="${heatH}" preserveAspectRatio="none"/>`;
  for (const b of BANDS) {
    const cs = WL.map((w, c) => c).filter((c) => WL[c] >= b.from && WL[c] < b.to);
    const y0 = heatTop + cs[0] * ROW, y1 = heatTop + (cs[cs.length - 1] + 1) * ROW;
    s += `<line x1="${m.l - 6}" x2="${m.l - 6}" y1="${y0 + 1}" y2="${y1 - 1}" stroke="${INK.muted}"/>`;
    s += `<text x="${m.l - 12}" y="${(y0 + y1) / 2 + 4}" fill="${INK.secondary}" font-size="11" text-anchor="end">${b.short}</text>`;
  }
  s += `<text x="${m.l}" y="${H - 8}" fill="${INK.muted}" font-size="11">0 min</text>`;
  s += `<text x="${W - m.r}" y="${H - 8}" fill="${INK.muted}" font-size="11" text-anchor="end">${Math.round(orbit.seconds[N - 1] / 60)} min</text>`;
  s += `<text x="${(m.l + W - m.r) / 2}" y="${H - 8}" fill="${INK.muted}" font-size="11" text-anchor="middle">dark = cold for that channel · bright = warm</text>`;
  s += `<g class="hover"></g><rect class="hit" x="${m.l}" y="${m.t}" width="${W - m.l - m.r}" height="${heatTop + heatH - m.t}" fill="transparent" style="cursor:pointer"/>`;

  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("height", H);
  svg.innerHTML = s;

  const tip = tooltip(el), hover = svg.querySelector(".hover"), hit = svg.querySelector(".hit");
  const frameAt = (e) => {
    const r = svg.getBoundingClientRect();
    return Math.round(((e.clientX - r.left - m.l) / (W - m.l - m.r)) * (N - 1));
  };
  hit.onmousemove = (e) => {
    const i = Math.max(0, Math.min(N - 1, frameAt(e)));
    const r = svg.getBoundingClientRect();
    const c = Math.floor((e.clientY - r.top - heatTop) / ROW);
    hover.innerHTML = `<line x1="${x(i)}" x2="${x(i)}" y1="${m.t}" y2="${heatTop + heatH}" stroke="${INK.primary}" opacity="0.6"/>` +
      `<circle cx="${x(i)}" cy="${y(orbitBT[i])}" r="4" fill="${SERIES[0]}" stroke="${INK.surface}" stroke-width="2"/>`;
    const land = orbit.at[i].land > 0.5 ? (Math.abs(lat[i]) > 66 ? "ice" : "land") : "ocean";
    let chan = "";
    if (c >= 0 && c < C) {
      const L = orbit.rad[i][c];
      chan = `<div class="k">ch ${c + 1} · ${WL[c].toFixed(1)} µm · ${Number.isFinite(L) ? brightnessTemp(WL[c], L).toFixed(0) + " K" + (good(c) ? "" : ", low confidence") : "switched off"}</div>`;
    }
    tip.show(`<b>${(orbit.seconds[i] / 60).toFixed(1)} min</b> · ${lat[i].toFixed(1)}° · ${land} · ${day[i] ? "day" : "night"}` +
      `<div class="row">window temperature<span class="num">${orbitBT[i].toFixed(0)} K</span></div>${chan}<div class="k">click to hear</div>`,
      e.clientX - el.getBoundingClientRect().left, e.clientY - el.getBoundingClientRect().top);
  };
  hit.onmouseleave = () => { hover.innerHTML = ""; tip.hide(); };
  hit.onclick = (e) => {
    const i = Math.max(0, Math.min(N - 1, frameAt(e)));
    playSpectrum(relative(orbit.rad[i]), 1.6);
  };
}

// ---------------------------------------------------------------- render

function renderAll() {
  spectrumChart($("tickChart"), [{ name: PLACES[0].name, color: SERIES[0], L: PLACES[0].L }], { surface: { T: windowT(PLACES[0].L), label: "window temperature" } });
  spectrumChart($("placesChart"), PLACES, { height: 340, labelBands: false, xMax: 30, trusted: true });
  pitchChart();
  orbitChart();
}

$("playTick").onclick = () => playSpectrum(relative(PLACES[0].L));
bandCards();
placesExtras();
renderAll();
let resizeTimer;
window.addEventListener("resize", () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(renderAll, 120); });
