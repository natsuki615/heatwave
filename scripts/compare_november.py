"""Compare November 2026 with 2024 and 2025 from data/raw/*.npz -> data/comparison.png + printed table.

Each satellite is compared only with itself, sun-up and sun-down separately, then the differences are averaged
(weighted by how many footprints both sides have). Brightness temperature includes cloud tops: not surface air temperature."""
import json
from pathlib import Path
import numpy as np
from scipy.spatial import cKDTree
import matplotlib; matplotlib.use("Agg")
import matplotlib.pyplot as plt
from prepare_pulse import cell_centres, unit, N_CELLS

D = Path("data/raw"); YEARS = (2024, 2025, 2026); DAYS = range(1, 29)
lat, lon = cell_centres()
Z = {}
for p in D.glob("*.npz"):
    s, iso = p.stem.split("_"); y, m, d = map(int, iso.split("-"))
    with np.load(p) as z: Z[int(s[1]), y, d] = {k: z[k].astype(float) for k in z.files}

box = lambda a, b, w, e: (lat >= a) & (lat <= b) & (lon >= w) & (lon <= e)
REG = {"Northeast US": box(38, 47, -82, -67), "North America 35-60N": box(35, 60, -125, -65),
       "Eastern Europe": box(45, 60, 20, 50), "Siberia": box(50, 70, 60, 130),
       "Arctic >65N": lat > 65, "Central Pacific (El Nino)": box(-5, 5, -170, -120)}
KEYS = {"win": ("win_day", "win_night"), "flux": ("flux",), "co2_lo": ("co2_lo",), "co2_hi": ("co2_hi",)}

def region_diff(mask, q, base, days):
    """2026 minus base years, K or W/m2; days = {year: list of days (may repeat, for the bootstrap)}"""
    num = den = 0
    for s in (1, 2):
        for k in KEYS[q]:
            def mean(years):
                S = N = 0
                for y in years:
                    for d in days[y]:
                        z = Z.get((s, y, d))
                        if z: S += z[k + "_s"][mask].sum(); N += z[k + "_n"][mask].sum()
                return S, N
            a, na = mean([2026]); b, nb = mean(base)
            if min(na, nb) > 200:
                w = na * nb / (na + nb); num += w * (a / na - b / nb); den += w
    return num / den if den else np.nan

rng = np.random.default_rng(0)
print(f"{'':28}{'vs 2024+2025 [90% range]':>30}{'vs 2024':>9}{'vs 2025':>9}")
full = {y: list(DAYS) for y in YEARS}
for q in ("win", "flux"):
    print("\n" + {"win": "Window temperature, K", "flux": "Total heat, W/m2"}[q])
    for name, m in REG.items():
        boot = [region_diff(m, q, (2024, 2025), {y: rng.choice(list(DAYS), len(DAYS)) for y in YEARS}) for _ in range(300)]
        lo, hi = np.nanpercentile(boot, [5, 95])
        print(f"  {name:26}{region_diff(m, q, (2024, 2025), full):+9.1f}  [{lo:+6.1f}, {hi:+6.1f}]   "
              f"{region_diff(m, q, (2024,), full):+9.1f}{region_diff(m, q, (2025,), full):+9.1f}")

cap = lat > 65
print("\nArctic >65N by date, CO2-edge channels (K)")
co2 = {}
for s in (1, 2):
    for q in ("co2_lo", "co2_hi"):
        for y in YEARS:
            v = []
            for d in DAYS:
                z = Z.get((s, y, d)); n = z[q + "_n"][cap].sum() if z else 0
                v.append(z[q + "_s"][cap].sum() / n if n > 5000 else np.nan)
            co2[s, q, y] = v
            print(f"  PREFIRE-{s} {q} {y}: " + " ".join(f"{x:6.1f}" for x in v))

# map: smooth each satellite/sun group over ~300 km, then difference
tree = cKDTree(unit(lat, lon)); r = 900 / 6371
glat, glon = np.meshgrid(np.arange(-89, 90, 2.0), np.arange(-179, 180, 2.0), indexing="ij")
near = tree.query_ball_point(unit(glat.ravel(), glon.ravel()), r)
import scipy.sparse as sp
gi = np.repeat(np.arange(len(near)), [len(n) for n in near]); ci = np.concatenate(near).astype(int)
dist = np.linalg.norm(unit(glat.ravel(), glon.ravel())[gi] - unit(lat, lon)[ci], axis=1)
W = sp.csr_matrix((np.exp(-0.5 * (dist * 6371 / 300) ** 2), (gi, ci)), shape=(len(near), N_CELLS))

def diff_map(q, base):
    num = np.zeros(len(near)); den = np.zeros(len(near))
    for s in (1, 2):
        for k in KEYS[q]:
            def tot(years):
                S = np.zeros(N_CELLS); N = np.zeros(N_CELLS)
                for (ss, y, d), z in Z.items():
                    if ss == s and y in years: S += z[k + "_s"]; N += z[k + "_n"]
                return W @ S, W @ N
            (a, na), (b, nb) = tot([2026]), tot(base)
            ok = (na > 20) & (nb > 20); w = np.where(ok, na * nb / np.maximum(na + nb, 1), 0)
            num += w * np.where(ok, a / np.maximum(na, 1e-9) - b / np.maximum(nb, 1e-9), 0); den += w
    return np.where(den > 0, num / np.maximum(den, 1e-9), np.nan).reshape(glat.shape)

topo = json.loads(Path("data/land-110m.json").read_text())   # world-atlas 2.0.2
sc, tr = np.array(topo["transform"]["scale"]), np.array(topo["transform"]["translate"])
coast = [np.cumsum(np.array(a), axis=0) * sc + tr for a in topo["arcs"]]
fig = plt.figure(figsize=(15, 15)); gs = fig.add_gridspec(3, 2, height_ratios=[1.35, .75, .7])
def draw(ax, q, base, lim, title):
    im = ax.pcolormesh(glon, glat, diff_map(q, base), cmap="RdBu_r", vmin=-lim, vmax=lim, shading="nearest")
    for c in coast:
        c = c.copy(); c[1:][np.abs(np.diff(c[:, 0])) > 180] = np.nan; ax.plot(c[:, 0], c[:, 1], "k", lw=.6)
    ax.set(xlim=(-180, 180), ylim=(-90, 90), title=title, xticks=[], yticks=[]); fig.colorbar(im, ax=ax, shrink=.8, label="K")
draw(fig.add_subplot(gs[0, :]), "win", (2024, 2025), 15, "Window temperature: November 2026 minus November 2024+2025")
draw(fig.add_subplot(gs[1, 0]), "win", (2024,), 20, "2026 minus 2024 only"); draw(fig.add_subplot(gs[1, 1]), "win", (2025,), 20, "2026 minus 2025 only")
for s in (1, 2):
    ax = fig.add_subplot(gs[2, s - 1])
    for y, c in zip(YEARS, ("0.65", "0.35", "crimson")): ax.plot(list(DAYS), co2[s, "co2_hi", y], "o-", color=c, label=y)
    ax.axvline(10, ls=":", color="k"); ax.set(title=f"Arctic >65N, PREFIRE-{s}, {(15.96, 16.89)[s-1]} um", xlabel="November day", ylabel="K"); ax.legend()
fig.tight_layout(); fig.savefig("data/comparison.png", dpi=80)
