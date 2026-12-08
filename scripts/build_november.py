"""
Pack data/raw/*.npz (from prepare_november.py) into the files index.html loads.

Output: data/globe.bin + data/globe.json. Cells are the ~1 degree equal-area grid of prepare_pulse.py.
  mean[year]        November average heat leaving Earth (W/m2), lightly smoothed (~110 km)
  day[year][28]     each day's measured value, 255 where neither satellite looked
  diff[3]           2026 minus (2024 and 2025, 2024, 2025), smoothed ~250 km. Each satellite is compared only
                    with itself, then the two are averaged, so instrument differences do not look like weather.
Region numbers come from the unsmoothed footprints; ranges are 90% bootstrap ranges over days.
"""
import json
from pathlib import Path
import numpy as np
import scipy.sparse as sp
from scipy.spatial import cKDTree
from prepare_pulse import N_CELLS, N_LON, V_HI, V_LO, cell_centres, pack, unit

YEARS, DAYS, NEW = (2024, 2025, 2026), range(1, 29), 2026
BASES = {"both": (2024, 2025), "2024": (2024,), "2025": (2025,)}
D_LIM = 100.0                                  # diff packed as -100..100 W/m2 -> 0..254
REGIONS = {"pacific": (-5, 5, -170, -120), "indonesia": (-10, 5, 95, 140),
           "gulf": (22, 32, -98, -72), "namerica": (35, 60, -125, -65)}      # south, north, west, east
OUT = Path("data")

lat, lon = cell_centres()
S = np.zeros((2, 3, 28, N_CELLS)); N = np.zeros_like(S)
for s in (1, 2):
    for y, year in enumerate(YEARS):
        for d in DAYS:
            p = OUT / f"raw/s{s}_{year}-11-{d:02d}.npz"
            if p.exists():
                with np.load(p) as z:
                    S[s - 1, y, d - 1], N[s - 1, y, d - 1] = z["flux_s"], z["flux_n"]


def smoother(km):
    u = unit(lat, lon); near = cKDTree(u).query_ball_point(u, 3 * km / 6371)
    i = np.repeat(np.arange(N_CELLS), [len(n) for n in near]); j = np.concatenate([np.array(n) for n in near]).astype(int)
    w = np.exp(-0.5 * (np.linalg.norm(u[i] - u[j], axis=1) * 6371 / km) ** 2)
    return sp.csr_matrix((w, (i, j)), shape=(N_CELLS, N_CELLS))


def same_sat_diff(a, na, b, nb, least):
    """new minus base per satellite (axis 0), averaged with weight on what both sides saw"""
    ok = (na > least) & (nb > least)
    w = np.where(ok, na * nb / np.maximum(na + nb, 1e-9), 0)
    d = np.where(ok, a / np.maximum(na, 1e-9) - b / np.maximum(nb, 1e-9), 0)
    return (w * d).sum(0) / np.where(w.sum(0) > 0, w.sum(0), np.nan)


near110, near250 = smoother(110), smoother(250)
tot_s, tot_n = S.sum(2), N.sum(2)                                   # sat, year, cell
mean = [(near110 @ tot_s[:, y].sum(0)) / (near110 @ tot_n[:, y].sum(0)) for y in range(3)]
ds, dn = S.sum(0), N.sum(0)
day = np.where(dn > 0, ds / np.maximum(dn, 1), np.nan)               # year, day, cell
smooth = lambda m, x: np.stack([m @ x[0], m @ x[1]])
diff = []
for base in BASES.values():
    b = [YEARS.index(y) for y in base]
    diff.append(same_sat_diff(smooth(near250, tot_s[:, 2]), smooth(near250, tot_n[:, 2]),
                              smooth(near250, tot_s[:, b].sum(1)), smooth(near250, tot_n[:, b].sum(1)), 20))

for x in mean + diff:                        # the orbits never pass right over the poles: borrow the nearest cells
    gap = ~np.isfinite(x)
    if gap.any():
        print(f"filled {gap.sum()} cells, all poleward of {np.abs(lat[gap]).min():.1f} deg")
        x[gap] = x[~gap][cKDTree(unit(lat[~gap], lon[~gap])).query(unit(lat[gap], lon[gap]))[1]]

rng, regions = np.random.default_rng(0), {}
for name, (s0, n0, w0, e0) in REGIONS.items():
    m = (lat >= s0) & (lat <= n0) & (lon >= w0) & (lon <= e0)
    rs, rn = S[..., m].sum(-1), N[..., m].sum(-1)                    # sat, year, day
    regions[name] = {"box": [s0, n0, w0, e0],
                     "mean": {str(y): round(float((rs[:, i].sum(1) / rn[:, i].sum(1)).mean()), 1) for i, y in enumerate(YEARS)},
                     "diff": {}}
    for key, base in BASES.items():
        b = [YEARS.index(y) for y in base]
        def est(pick):
            f = lambda x, i: x[:, i][:, pick[i]].sum(1)
            return float(same_sat_diff(f(rs, 2), f(rn, 2), sum(f(rs, i) for i in b), sum(f(rn, i) for i in b), 200))
        boot = [est(rng.integers(0, 28, (3, 28))) for _ in range(500)]
        lo, hi = np.nanpercentile(boot, [5, 95])
        regions[name]["diff"][key] = [round(x, 1) for x in (est(np.tile(np.arange(28), (3, 1))), lo, hi)]
    print(name, regions[name])

pack_d = lambda v: np.clip(np.round((v + D_LIM) / (2 * D_LIM) * 254), 0, 254).astype(np.uint8)
blob = b"".join([pack(v).tobytes() for v in mean] + [pack(v).tobytes() for v in day.reshape(-1, N_CELLS)] + [pack_d(v).tobytes() for v in diff])
(OUT / "globe.bin").write_bytes(blob)
(OUT / "globe.json").write_text(json.dumps({
    "source": "PREFIRE-1 & 2 1B-RAD R01, Channel_0 total radiance x pi (approx. W/m2), November 1-28",
    "years": YEARS, "days": 28, "cells": N_CELLS, "n_lon": N_LON.tolist(), "value_range": [V_LO, V_HI], "diff_range": [-D_LIM, D_LIM],
    "diff_keys": list(BASES), "regions": regions, "layout": "uint8 mean[3][cells], day[3][28][cells] (255 = not measured), diff[3][cells]"}))
print("diff range", [(round(float(x.min())), round(float(x.max()))) for x in diff], "| daily coverage",
      [round(float((dn[y] > 0).mean()), 2) for y in range(3)], f"| {len(blob) / 1e6:.1f} MB")
