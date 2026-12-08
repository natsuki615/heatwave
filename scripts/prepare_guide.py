"""
Pick real examples from the player's day of data for the "What am I hearing?" page (player/guide.html).

Usage (the same orbit files that made player/data/track.json):
    python scripts/prepare_guide.py --files player/data/raw

Output: player/data/guide.json, scene 1 only (the one the player plays):
  places   four single snapshots, each the kept snapshot closest to a chosen spot (PLACES)
  orbit    one whole orbit, every 10th snapshot as in the player
Radiances are the measured values. track.json can't be used for this: it cuts off the top and bottom 1% of each
channel to set loudness, which hides the coldest storms and hottest ground. Its lo/hi are copied so the page can
still play each snapshot exactly as loud as the player does.
"""
import argparse
import json
from pathlib import Path

import numpy as np

from prepare_data import expand, read_granule

PLAYER = Path(__file__).parent.parent / "player/data"
STRIDE = 10
PLACES = {"sea": (7, 18.6, 69.9), "storm": (1, 6.4, -150.9), "desert": (9, -20.7, 14.7), "ice": (13, 75.1, -36.8)}   # orbit, lat, lon
ORBIT = 9      # runs from the Arctic down over Africa to Antarctica

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("--files", type=Path, nargs="+", required=True)
a = ap.parse_args()

track = json.loads((PLAYER / "track.json").read_text())
names = [o["file"] for o in track["orbits"]]
paths = {p.name: p for p in expand(a.files)}
orbits = {k: read_granule(paths[names[k - 1]], STRIDE, False, False) for k in {ORBIT, *(p[0] for p in PLACES.values())}}

sig = lambda row: [None if np.isnan(x) else float(f"{x:.4g}") for x in row]
def geo(g, i):
    v = {k: float(g["geo"][n][i, 0]) for k, n in (("lat", "latitude"), ("lon", "longitude"), ("land", "land_fraction"), ("sun", "solar_zenith_angle"))}
    return {k: round(x, 2) for k, x in v.items()}

places = {}
for key, (k, lat, lon) in PLACES.items():
    g = orbits[k]
    i = int(np.argmin(np.hypot(g["geo"]["latitude"][:, 0] - lat, (g["geo"]["longitude"][:, 0] - lon) * np.cos(np.radians(lat)))))
    places[key] = {"orbit": k, **geo(g, i), "rad": sig(g["rad"][i, 0])}

g = orbits[ORBIT]
out = {"date": track["start_utc"][:10], "wavelength_um": track["wavelength_um"], "lo": track["lo"][0], "hi": track["hi"][0],
       "quality": track["detector_quality"][0], "places": places,
       "orbit": {"number": ORBIT, "seconds": [round(float(t - g["ctime"][0]), 1) for t in g["ctime"]],
                 "at": [geo(g, i) for i in range(len(g["ctime"]))], "rad": [sig(r) for r in g["rad"][:, 0]]}}
(PLAYER / "guide.json").write_text(json.dumps(out, separators=(",", ":")))
print(f"wrote {PLAYER / 'guide.json'} ({(PLAYER / 'guide.json').stat().st_size / 1e3:.0f} KB)", {k: (v["lat"], v["lon"], v["sun"]) for k, v in places.items()})
