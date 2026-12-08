// Shared physics, used by the player (app.js) and the explainer (guide.html).

const MISSING = 255;
const C1 = 1.191042e8;   // W µm^4 m^-2 sr^-1  (2hc^2)
const C2 = 1.4387752e4;  // µm K               (hc/k)

const clamp01 = (x) => Math.min(1, Math.max(0, x));

const brightnessTemp = (wl, L) => (L > 0 ? C2 / (wl * Math.log(1 + C1 / (wl ** 5 * L))) : NaN);

// wavenumber (1/λ) on a log scale: shorter wavelength = higher pitch
function chorusPitch(wl, allWl, fLow = 90, fHigh = 2400) {
  const nus = allWl.map((w) => 1 / w);
  const lnMin = Math.log(Math.min(...nus)), lnMax = Math.log(Math.max(...nus));
  const x = (Math.log(1 / wl) - lnMin) / (lnMax - lnMin);
  return fLow * (fHigh / fLow) ** x;
}
