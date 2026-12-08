"""
Build the data for the pulsing globe (orbit/pulse.html) from PREFIRE 1B-RAD, both satellites.

Usage:
    python scripts/prepare_pulse.py --year 2025 --month 1 --days 1 6 11 16 21 26

Raw orbit files are streamed: each satellite-day is downloaded to a temporary folder, reduced, and
deleted straight away, so nothing raw stays on disk (peak ~450 MB while one day is in flight).
Needs a saved Earthdata login in ~/.netrc.

Heat value: Channel_0 total radiance x pi, an approximate flux in W/m2.
2B-FLX can't be used here: it only computes flux poleward of 60 degrees.

Output (orbit/data/):
  grid.bin / grid.json   whole-globe cells (~1 degree, equal area). Per sampled day: the value
                         (gaps filled from the month mean) and which satellites measured it.
  fly_s{N}_{date}.bin/json   that satellite's raw track for that day: t, sub-point, 8 footprints and values per row,
                         t = seconds after 00:00 UTC. Loaded only when Fly mode picks the day.
"""
import argparse
import json
import shutil
import tempfile
from datetime import date
from pathlib import Path

import h5py
import numpy as np
from scipy.spatial import cKDTree

V_LO, V_HI = 120.0, 330.0   # W/m2 packed into 0..254, 255 = no value
XT = 8

# ~1 degree equal-area grid: 180 latitude bands, each with longitude cells in proportion to cos(lat)
BAND_LAT = np.arange(180) - 89.5
N_LON = np.maximum(1, np.round(360 * np.cos(np.radians(BAND_LAT)))).astype(int)
OFFSET = np.concatenate([[0], np.cumsum(N_LON)[:-1]])
N_CELLS = int(N_LON.sum())


def cell_of(lat, lon):
    j = np.clip(np.floor(lat + 90).astype(int), 0, 179)
    i = np.floor((lon + 180) / 360 * N_LON[j]).astype(int) % N_LON[j]
    return OFFSET[j] + i


def cell_centres():
    lat = np.repeat(BAND_LAT, N_LON)
    lon = np.concatenate([(np.arange(n) + 0.5) / n * 360 - 180 for n in N_LON])
    return lat, lon


def unit(lat, lon):
    p, l = np.radians(lat), np.radians(lon)
    return np.stack([np.cos(p) * np.cos(l), np.cos(p) * np.sin(l), np.sin(p)], axis=-1)


def pack(v):
    return np.where(np.isnan(v), 255, np.clip(np.round((v - V_LO) / (V_HI - V_LO) * 254), 0, 254)).astype(np.uint8)


def read_day(path, day_ord):
    """Rows of one orbit file that fall on the given UTC day (orbits straddle midnight)."""
    with h5py.File(path, "r") as f:
        utc = f["Geometry/time_UTC_values"][:]
        sub_lat = f["Geometry/subsat_latitude"][:].astype(np.float32)
        sub_lon = f["Geometry/subsat_longitude"][:].astype(np.float32)
        lat = f["Geometry/latitude"][:].astype(np.float32)
        lon = f["Geometry/longitude"][:].astype(np.float32)
        rad = f["Channel_0/channel_0_radiance"][:].astype(np.float32)
        q = f["Channel_0/channel_0_radiance_quality_flag"][:]
    ok_t = utc[:, 0] > 0
    d = np.array([date(*map(int, r[:3])).toordinal() if k else -1 for r, k in zip(utc, ok_t)])
    sec = utc[:, 3] * 3600.0 + utc[:, 4] * 60 + utc[:, 5] + utc[:, 6] / 1000
    keep = (d == day_ord) & (np.abs(lat) <= 90).all(axis=1) & (np.abs(sub_lat) <= 90)
    flux = np.where((rad > -9000) & (q >= 0) & (q <= 1), rad * np.pi, np.nan)
    orbit = int(Path(path).stem.split("_")[-1])
    return dict(orbit=orbit, t=sec[keep], sub_lat=sub_lat[keep], sub_lon=sub_lon[keep],
                lat=lat[keep], lon=lon[keep], flux=flux[keep])


def write_fly(parts, out, name, sat, day_iso, stride):
    parts = [p for p in parts if len(p["t"])]
    parts.sort(key=lambda p: p["t"][0])
    cat = lambda k: np.concatenate([p[k][::stride] for p in parts])
    blob = b"".join([
        cat("t").astype("<f4").tobytes(),
        cat("sub_lat").astype("<f4").tobytes(),
        cat("sub_lon").astype("<f4").tobytes(),
        np.round(cat("lat") * 100).astype("<i2").tobytes(),
        np.round(cat("lon") * 100).astype("<i2").tobytes(),
        pack(cat("flux")).tobytes(),
    ])
    (out / f"{name}.bin").write_bytes(blob)
    rows, start = [], 0
    for p in parts:
        n = len(p["t"][::stride])
        rows.append({"orbit": p["orbit"], "start": start, "count": n})
        start += n
    (out / f"{name}.json").write_text(json.dumps({
        "satellite": f"PREFIRE-{sat}", "source": "1B-RAD R01, Channel_0 total radiance x pi",
        "t0": f"{day_iso}T00:00:00Z", "rows": start, "xtrack": XT, "stride": stride,
        "value_range": [V_LO, V_HI], "orbits": rows,
        "layout": "float32 t[rows], float32 sub_lat[rows], float32 sub_lon[rows], "
                  "int16 lat[rows*8], int16 lon[rows*8] (degrees x100), uint8 value[rows*8]"}, indent=1))
    return len(blob)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--year", type=int, default=2025)
    ap.add_argument("--month", type=int, default=1)
    ap.add_argument("--days", type=int, nargs="+", default=[1, 6, 11, 16, 21, 26])
    ap.add_argument("--sats", type=int, nargs="+", default=[1, 2])
    ap.add_argument("--stride", type=int, default=2, help="fly tracks: keep every Nth snapshot")
    ap.add_argument("--out", type=Path, default=Path("orbit/data"))
    ap.add_argument("--cache", type=Path, default=None, help="where per-day sums are kept for resuming")
    a = ap.parse_args()

    import earthaccess
    earthaccess.login(strategy="netrc")
    a.out.mkdir(parents=True, exist_ok=True)
    cache = a.cache or Path(tempfile.gettempdir()) / "prefire_pulse_cache"
    cache.mkdir(parents=True, exist_ok=True)

    days = [date(a.year, a.month, d) for d in a.days]
    sums = np.zeros((len(days), N_CELLS)); counts = np.zeros((len(days), N_CELLS))
    seen = np.zeros((len(days), N_CELLS), np.uint8)       # bit 1: PREFIRE-1, bit 2: PREFIRE-2
    report = {}
    for k, day in enumerate(days):
        for sat in a.sats:
            iso = day.isoformat()
            npz = cache / f"s{sat}_{iso}.npz"
            fly = f"fly_s{sat}_{iso}"
            if not npz.exists() or not (a.out / f"{fly}.bin").exists():
                gr = earthaccess.search_data(short_name=f"PREFIRE_SAT{sat}_1B-RAD", version="R01",
                                             temporal=(iso, iso + "T23:59:59"))
                gr = list({g.data_links()[0]: g for g in gr}.values())
                if not gr:
                    print(f"PREFIRE-{sat} {iso}: no orbits (satellite outage), skipped", flush=True)
                    continue
                tmp = Path(tempfile.mkdtemp(prefix=f"prefire_s{sat}_{iso}_"))
                try:
                    print(f"PREFIRE-{sat} {iso}: downloading {len(gr)} orbits", flush=True)
                    files = earthaccess.download(gr, local_path=str(tmp), show_progress=False)
                    parts = [read_day(p, day.toordinal()) for p in files]
                finally:
                    shutil.rmtree(tmp, ignore_errors=True)    # raw files gone before anything else
                size = write_fly(parts, a.out, fly, sat, iso, a.stride)
                lat = np.concatenate([p["lat"].ravel() for p in parts])
                lon = np.concatenate([p["lon"].ravel() for p in parts])
                fl = np.concatenate([p["flux"].ravel() for p in parts])
                ok = np.isfinite(fl)
                c = cell_of(lat[ok], lon[ok])
                np.savez_compressed(npz, s=np.bincount(c, fl[ok], N_CELLS), n=np.bincount(c, None, N_CELLS),
                                    orbits=len(parts))
                print(f"  {len(parts)} orbits, {ok.mean():.0%} footprints valid, fly track {size / 1e6:.1f} MB", flush=True)
            if not npz.exists():
                continue
            z = np.load(npz)
            sums[k] += z["s"]; counts[k] += z["n"]
            seen[k] |= np.where(z["n"] > 0, sat, 0).astype(np.uint8)
            report[f"s{sat}_{iso}"] = {"orbits": int(z["orbits"]), "coverage": round(float((z["n"] > 0).mean()), 3)}

    # drop days neither satellite recorded
    keep = [k for k in range(len(days)) if seen[k].any()]
    days = [days[k] for k in keep]; sums, counts, seen = sums[keep], counts[keep], seen[keep]
    have = lambda s, d: (a.out / f"fly_s{s}_{d.isoformat()}.bin").exists()

    # month mean from every sampled day; cells never seen take their nearest seen neighbour
    clat, clon = cell_centres()
    mean = np.where(counts.sum(0) > 0, sums.sum(0) / np.maximum(counts.sum(0), 1), np.nan)
    if np.isnan(mean).any():
        tree = cKDTree(unit(clat[~np.isnan(mean)], clon[~np.isnan(mean)]))
        _, idx = tree.query(unit(clat[np.isnan(mean)], clon[np.isnan(mean)]))
        mean[np.isnan(mean)] = mean[~np.isnan(mean)][idx]
    day_vals = np.where(counts > 0, sums / np.maximum(counts, 1), mean[None, :])

    blob = b"".join([pack(mean).tobytes()] + [pack(v).tobytes() for v in day_vals] + [s.tobytes() for s in seen])
    (a.out / "grid.bin").write_bytes(blob)
    cover = [round(float((s > 0).mean()), 3) for s in seen]
    meta = {
        "source": "PREFIRE-1 & 2 1B-RAD R01, Channel_0 total radiance x pi (approx. W/m2)",
        "days": [d.isoformat() for d in days], "cells": N_CELLS, "n_lon": N_LON.tolist(),
        "band_lat": [-89.5, 89.5], "value_range": [V_LO, V_HI], "coverage": cover, "per_sat": report,
        "fly": {f"{d.isoformat()}": [f"fly_s{s}_{d.isoformat()}" for s in a.sats if have(s, d)] for d in days},
        "layout": "uint8 month_mean[cells], uint8 day_value[days][cells] (unmeasured = month mean), "
                  "uint8 seen[days][cells] (bit 1 PREFIRE-1, bit 2 PREFIRE-2). Cells: 180 bands of 1 deg "
                  "from -90, band j has n_lon[j] cells starting at lon -180.",
    }
    (a.out / "grid.json").write_text(json.dumps(meta, indent=1))
    print(f"{N_CELLS} cells; daily coverage {cover}; month median {np.nanmedian(mean):.0f} W/m2; "
          f"grid {len(blob) / 1e6:.2f} MB -> {a.out / 'grid.bin'}")


if __name__ == "__main__":
    main()
