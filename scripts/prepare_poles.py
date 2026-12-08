"""
Grid PREFIRE 2B-FLX outgoing longwave radiation (OLR) onto two polar maps for the heat-terrain view.

2B-FLX only computes flux poleward of 60 degrees, which is exactly what we want: the heat each pole
sends to space, in W/m^2, one value per footprint. This script bins every valid footprint into a
40-km grid on a polar (Lambert azimuthal equal-area) projection, one grid per pole, and writes
one frame per day. Each frame averages a 3-day window centred on that day, because a single day
only covers ~58% of the cap; a whole week covers all of it.

Output: poles/data/poles.json, with each frame's OLR packed as uint8 (base64) for small size.

Monthly mode (--year) builds the month stack instead: for each month it downloads a sample of days
with earthaccess (needs a saved Earthdata login in ~/.netrc), grids the whole sample into one monthly
mean per pole, deletes the raw files, and moves on. Each finished month is cached in
poles/data/raw/, so an interrupted run picks up where it stopped. Output: poles/data/months.json.

Usage:
    python scripts/prepare_poles.py                       # reads poles/data/raw/*.nc, daily frames
    python scripts/prepare_poles.py --files poles/data/raw --window 3 --cell 40
    python scripts/prepare_poles.py --year 2025           # month stack, days 1,6,11,16,21,26 of each month
"""

import argparse
import base64
import glob
import json
from datetime import date
from pathlib import Path

import h5py
import numpy as np

R_EARTH = 6371.0         # km
EDGE_LAT = 60.0          # 2B-FLX stops here
OLR_MIN, OLR_MAX = 100.0, 280.0   # W/m^2 range packed into 0..254 (255 = no data)


def read_granule(path):
    """Return valid footprints from one orbit file: lat, lon, olr, cloudy (bool), day (date)."""
    with h5py.File(path, "r") as h:
        olr = h["Flx/olr"][:]
        lat = h["Geometry/latitude"][:]
        lon = h["Geometry/longitude"][:]
        q = h["Flx/flx_quality_flag"][:]      # 0 = clear sky, 1 = cloudy, -99 = not computed
        t = h["Geometry/time_UTC_values"][:]  # year, month, day, hour, min, sec, ms
    ok = (olr > -9000) & (q >= 0)
    days = np.array([date(int(y), int(m), int(d)).toordinal() if y > 0 else -1 for y, m, d in t[:, :3]])
    days = np.broadcast_to(days[:, None], olr.shape)
    return lat[ok], lon[ok], olr[ok], q[ok] == 1, days[ok]


def project(lat, lon, north):
    """Lambert azimuthal equal-area centred on the pole, in km (equal-area, so every cell is the same
    patch of ground). Standard polar orientation: x = rho sin(lon), y = -/+ rho cos(lon)."""
    colat = np.radians(90.0 - (lat if north else -lat))
    rho = 2 * R_EARTH * np.sin(colat / 2)
    lam = np.radians(lon)
    return rho * np.sin(lam), (-rho * np.cos(lam)) if north else (rho * np.cos(lam))


def fill_and_smooth(grid, count, passes=1):
    """Fill one-cell holes from neighbours, then a light 3x3 smoothing so the terrain reads as hills.
    Cells with no data anywhere nearby stay NaN."""
    g = np.where(count > 0, grid, np.nan)
    for _ in range(passes):
        pad = np.pad(g, 1, constant_values=np.nan)
        stack = np.stack([pad[1 + dy:pad.shape[0] - 1 + dy, 1 + dx:pad.shape[1] - 1 + dx]
                          for dy in (-1, 0, 1) for dx in (-1, 0, 1)])
        n = np.sum(~np.isnan(stack), axis=0)
        mean = np.nansum(stack, axis=0) / np.maximum(n, 1)
        g = np.where(np.isnan(g) & (n >= 3), mean, g)
    pad = np.pad(g, 1, constant_values=np.nan)
    stack = np.stack([pad[1 + dy:pad.shape[0] - 1 + dy, 1 + dx:pad.shape[1] - 1 + dx]
                      for dy in (-1, 0, 1) for dx in (-1, 0, 1)])
    w = np.array([1, 2, 1, 2, 4, 2, 1, 2, 1], float)[:, None, None]
    valid = ~np.isnan(stack)
    sm = np.nansum(stack * w, axis=0) / np.maximum(np.sum(valid * w, axis=0), 1e-9)
    return np.where(np.isnan(g), np.nan, sm)


def pack(a, lo, hi):
    """Scale to uint8 (255 = missing) and base64-encode."""
    q = np.full(a.shape, 255, np.uint8)
    ok = ~np.isnan(a)
    q[ok] = np.clip(np.round((a[ok] - lo) / (hi - lo) * 254), 0, 254).astype(np.uint8)
    return base64.b64encode(q.tobytes()).decode()


def grid_sums(lat, lon, olr, cloudy, north, radius, cell, n):
    """Sum, count and cloudy-count of footprints per grid cell for one pole."""
    m = (lat > 0) if north else (lat < 0)
    x, y = project(lat[m], lon[m], north)
    ix = np.clip(((x + radius) / cell).astype(int), 0, n - 1)
    iy = np.clip(((y + radius) / cell).astype(int), 0, n - 1)
    s = np.zeros((n, n)); c = np.zeros((n, n)); cl = np.zeros((n, n))
    np.add.at(s, (iy, ix), olr[m]); np.add.at(c, (iy, ix), 1); np.add.at(cl, (iy, ix), cloudy[m])
    return s, c, cl


def months_mode(year, sample_days, cell, out_path, sat=1):
    """Download a sample of days per month, grid each month into a mean per pole, delete raw files."""
    import calendar
    import shutil
    import earthaccess

    earthaccess.login(strategy="netrc")
    radius = 2 * R_EARTH * np.sin(np.radians((90 - EDGE_LAT) / 2))
    n = int(np.ceil(2 * radius / cell))
    cache = Path("poles/data/raw"); cache.mkdir(parents=True, exist_ok=True)
    out = {"cell_km": cell, "n": n, "radius_km": radius, "edge_lat": EDGE_LAT, "olr_range": [OLR_MIN, OLR_MAX],
           "year": year, "sample_days": sample_days, "months": [], "orbits": [], "day_dates": [],
           "poles": {"arctic": {}, "antarctic": {}}}
    for k in out["poles"].values():
        k.update(olr=[], cloud=[], median=[], coverage=[], day_olr=[])
    yy, xx = np.mgrid[0:n, 0:n]
    disc = np.hypot((xx + 0.5) * cell - radius, (yy + 0.5) * cell - radius) <= radius

    for month in range(1, 13):
        tag = f"{year}-{month:02d}"
        npz = cache / f"{tag}.npz"
        # older caches only kept the monthly total; the per-day frames need a fresh download
        if not npz.exists() or "day_list" not in np.load(npz):
            tmp = cache / f"raw_{tag}"
            tmp.mkdir(exist_ok=True)
            last = calendar.monthrange(year, month)[1]
            granules = []
            for d in sample_days:
                if d > last:
                    continue
                day = f"{year}-{month:02d}-{d:02d}"
                granules += earthaccess.search_data(short_name=f"PREFIRE_SAT{sat}_2B-FLX", version="R01",
                                                    temporal=(day, day + "T23:59:59"))
            # a granule can straddle midnight and show up for two days; keep one copy
            granules = list({g.data_links()[0]: g for g in granules}.values())
            print(f"{tag}: downloading {len(granules)} orbits", flush=True)
            files = earthaccess.download(granules, local_path=str(tmp), show_progress=False)
            sums = {}
            days_here = [date(year, month, d).toordinal() for d in sample_days if d <= last]
            parts = [read_granule(p) for p in files]
            if parts:
                lat, lon, olr, cloudy, fday = (np.concatenate(x) for x in zip(*parts))
                for name, north in (("arctic", True), ("antarctic", False)):
                    sums[name] = grid_sums(lat, lon, olr, cloudy, north, radius, cell, n)
                    # one frame per sampled day, using each footprint's own date (orbits straddle midnight)
                    for k, d in enumerate(days_here):
                        sel = fday == d
                        ds, dc, _ = grid_sums(lat[sel], lon[sel], olr[sel], cloudy[sel], north, radius, cell, n)
                        sums[f"{name}_d{k}"] = (ds, dc)
            np.savez_compressed(npz, orbits=len(files), day_list=np.array(days_here),
                                **{f"{p}_{i}": a for p, v in sums.items() for i, a in enumerate(v)})
            shutil.rmtree(tmp)   # raw files are no longer needed
        z = np.load(npz)
        out["months"].append(tag)
        out["orbits"].append(int(z["orbits"]))
        # months topped up with --add-days play only the best-spread subset of days (same count as the
        # sample), chosen to cover the most of both caps; the monthly mean still uses every day
        nd = len(z["day_list"])
        frames_k = list(range(nd))
        if nd > len(sample_days) and "arctic_d0_1" in z:
            import itertools
            seen = [[(z[f"{p}_d{k}_1"] > 0) & disc for k in range(nd)] for p in ("arctic", "antarctic")]
            score = lambda c: sum(np.logical_or.reduce([m[i] for i in c]).sum() for m in seen)
            frames_k = list(max(itertools.combinations(range(nd), len(sample_days)), key=score))
        out["day_dates"].append([date.fromordinal(int(z["day_list"][k])).isoformat() for k in frames_k])
        for name in ("arctic", "antarctic"):
            p = out["poles"][name]
            if f"{name}_0" not in z:
                p["olr"].append(pack(np.full((n, n), np.nan), 0, 1)); p["cloud"].append(p["olr"][-1])
                p["median"].append(None); p["coverage"].append(0); p["day_olr"].append([])
                continue
            s, c, cl = z[f"{name}_0"], z[f"{name}_1"], z[f"{name}_2"]
            grid = fill_and_smooth(s / np.maximum(c, 1), c)
            p["olr"].append(pack(grid, OLR_MIN, OLR_MAX))
            p["cloud"].append(pack(np.where(c > 0, cl / np.maximum(c, 1), np.nan), 0, 1))
            p["median"].append(round(float(np.nanmedian(grid)), 1))
            # share of the map with data; low in Antarctic winter, when NASA's cloud mask (2B-MSK) is missing
            # over the dark interior and 2B-FLX skips those footprints
            p["coverage"].append(round(float(np.mean(~np.isnan(grid[disc]))), 3))
            # single days: ~58% of the cap each; the viewer fills their gaps from the monthly mean
            frames = []
            for k in frames_k:
                ds, dc = z[f"{name}_d{k}_0"], z[f"{name}_d{k}_1"]
                frames.append(pack(fill_and_smooth(ds / np.maximum(dc, 1), dc), OLR_MIN, OLR_MAX))
            p["day_olr"].append(frames)
        print(f"{tag}: {out['orbits'][-1]} orbits · arctic median {out['poles']['arctic']['median'][-1]} · "
              f"antarctic median {out['poles']['antarctic']['median'][-1]} W/m2", flush=True)

    Path(out_path).parent.mkdir(parents=True, exist_ok=True)
    Path(out_path).write_text(json.dumps(out))
    print(f"wrote {out_path} ({Path(out_path).stat().st_size / 1e6:.1f} MB)")


def add_days(year, months, extra_days, cell, sat=1):
    """Download extra days for some months and merge them into the cached month files.

    Sampling every 5th day can land on the orbit's near-repeating ground track (it happened in
    Sep-Dec 2025: consecutive samples overlapped ~90%), leaving the same gaps every time. A day right
    after a sampled one is on shifted paths, so adding a few fills the month in."""
    import shutil
    import earthaccess

    earthaccess.login(strategy="netrc")
    radius = 2 * R_EARTH * np.sin(np.radians((90 - EDGE_LAT) / 2))
    n = int(np.ceil(2 * radius / cell))
    cache = Path("poles/data/raw")
    for month in months:
        tag = f"{year}-{month:02d}"
        npz = cache / f"{tag}.npz"
        if not npz.exists():
            raise SystemExit(f"{npz} missing: run --year {year} first")
        z = dict(np.load(npz))
        have = [int(d) for d in z["day_list"]]
        new = [date(year, month, d).toordinal() for d in extra_days if date(year, month, d).toordinal() not in have]
        if not new:
            print(f"{tag}: extra days already merged"); continue
        tmp = cache / f"raw_{tag}_extra"; tmp.mkdir(exist_ok=True)
        granules = []
        for d in new:
            day = date.fromordinal(d).isoformat()
            granules += earthaccess.search_data(short_name=f"PREFIRE_SAT{sat}_2B-FLX", version="R01",
                                                temporal=(day, day + "T23:59:59"))
        granules = list({g.data_links()[0]: g for g in granules}.values())
        print(f"{tag}: downloading {len(granules)} orbits for {len(new)} extra days", flush=True)
        files = earthaccess.download(granules, local_path=str(tmp), show_progress=False)
        parts = [read_granule(p) for p in files]
        lat, lon, olr, cloudy, fday = (np.concatenate(x) for x in zip(*parts))
        # only footprints from the new days: orbits straddling midnight also carry bits of sampled days
        keep = np.isin(fday, new)
        lat, lon, olr, cloudy, fday = lat[keep], lon[keep], olr[keep], cloudy[keep], fday[keep]
        days_all = have + new
        order = np.argsort(days_all)
        out = {"orbits": int(z["orbits"]) + len(files), "day_list": np.array(days_all)[order]}
        for name, north in (("arctic", True), ("antarctic", False)):
            add = grid_sums(lat, lon, olr, cloudy, north, radius, cell, n)
            for i in range(3):
                out[f"{name}_{i}"] = z.get(f"{name}_{i}", np.zeros((n, n))) + add[i]
            frames = [(z[f"{name}_d{k}_0"], z[f"{name}_d{k}_1"]) for k in range(len(have))]
            for d in new:
                sel = fday == d
                ds, dc, _ = grid_sums(lat[sel], lon[sel], olr[sel], cloudy[sel], north, radius, cell, n)
                frames.append((ds, dc))
            for k, j in enumerate(order):
                out[f"{name}_d{k}_0"], out[f"{name}_d{k}_1"] = frames[j]
        np.savez_compressed(npz, **out)
        shutil.rmtree(tmp)
        print(f"{tag}: now {len(days_all)} days, {out['orbits']} orbits", flush=True)


def resample_months(year, months, days, cell, sat=1, min_orbits=10):
    """Rebuild some months from a new set of days, replacing what was cached.

    PREFIRE's orbit nearly repeats its ground track every 5 days, and the lock-in tightens through 2025
    (days 5 apart overlap ~60% in January, ~94% in November). Days spread across the 5-day cycle
    (e.g. 1, 4, 7, 13, 19, 25) land on different paths. If a day has a data outage, the day 5 later
    (or earlier) stands in: it flies the same paths."""
    import calendar
    import shutil
    import earthaccess

    earthaccess.login(strategy="netrc")
    radius = 2 * R_EARTH * np.sin(np.radians((90 - EDGE_LAT) / 2))
    n = int(np.ceil(2 * radius / cell))
    cache = Path("poles/data/raw"); cache.mkdir(parents=True, exist_ok=True)
    search = lambda iso: earthaccess.search_data(short_name=f"PREFIRE_SAT{sat}_2B-FLX", version="R01",
                                                 temporal=(iso, iso + "T23:59:59"))
    for month in months:
        tag = f"{year}-{month:02d}"
        last = calendar.monthrange(year, month)[1]
        chosen, granules = [], []
        for d in days:
            for cand in (d, d + 5, d - 5, d + 10):           # same step of the 5-day cycle
                if not 1 <= cand <= last or date(year, month, cand).toordinal() in chosen:
                    continue
                g = search(date(year, month, cand).isoformat())
                if len(g) >= min_orbits:
                    chosen.append(date(year, month, cand).toordinal()); granules += g
                    if cand != d:
                        print(f"{tag}: day {d} had an outage, using day {cand}", flush=True)
                    break
        granules = list({g.data_links()[0]: g for g in granules}.values())
        tmp = cache / f"raw_{tag}"; tmp.mkdir(exist_ok=True)
        print(f"{tag}: downloading {len(granules)} orbits for days "
              f"{[date.fromordinal(c).day for c in sorted(chosen)]}", flush=True)
        files = earthaccess.download(granules, local_path=str(tmp), show_progress=False)
        parts = [read_granule(p) for p in files]
        lat, lon, olr, cloudy, fday = (np.concatenate(x) for x in zip(*parts))
        chosen = sorted(chosen)
        out = {"orbits": len(files), "day_list": np.array(chosen)}
        for name, north in (("arctic", True), ("antarctic", False)):
            tot = [np.zeros((n, n)) for _ in range(3)]
            for k, d in enumerate(chosen):
                sel = fday == d                                # each footprint's own date
                ds, dc, dcl = grid_sums(lat[sel], lon[sel], olr[sel], cloudy[sel], north, radius, cell, n)
                out[f"{name}_d{k}_0"], out[f"{name}_d{k}_1"] = ds, dc
                for t_, a_ in zip(tot, (ds, dc, dcl)):
                    t_ += a_
            for i in range(3):
                out[f"{name}_{i}"] = tot[i]
        np.savez_compressed(cache / f"{tag}.npz", **out)
        shutil.rmtree(tmp)
        print(f"{tag}: done, {len(files)} orbits", flush=True)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--files", default="poles/data/raw", help="folder of PREFIRE_SAT*_2B-FLX .nc files")
    ap.add_argument("--cell", type=float, default=40.0, help="grid cell size, km")
    ap.add_argument("--window", type=int, default=3, help="days averaged into each frame")
    ap.add_argument("--out", default=None, help="output JSON (default poles/data/poles.json, or months.json with --year)")
    ap.add_argument("--year", type=int, help="build the month stack for this year (downloads data)")
    ap.add_argument("--days", default="1,6,11,16,21,26", help="days sampled from each month with --year")
    ap.add_argument("--add-days", help="with --year and --months: extra days to merge in, e.g. 2,12,22")
    ap.add_argument("--months", help="months for --add-days or --resample, e.g. 9,10,11,12")
    ap.add_argument("--resample", help="with --year and --months: replace those months' days with these, e.g. 1,4,7,13,19,25")
    a = ap.parse_args()
    if a.year and a.resample:
        resample_months(a.year, [int(m) for m in a.months.split(",")], [int(d) for d in a.resample.split(",")], a.cell)
    if a.year and a.add_days:
        add_days(a.year, [int(m) for m in a.months.split(",")], [int(d) for d in a.add_days.split(",")], a.cell)
    if a.year:
        return months_mode(a.year, [int(d) for d in a.days.split(",")], a.cell, a.out or "poles/data/months.json")
    a.out = a.out or "poles/data/poles.json"

    paths = sorted(glob.glob(str(Path(a.files) / "*2B-FLX*.nc")))
    if not paths:
        raise SystemExit(f"no 2B-FLX files in {a.files}")
    parts = [read_granule(p) for p in paths]
    lat, lon, olr, cloudy, day = (np.concatenate(x) for x in zip(*parts))
    print(f"{len(paths)} orbits, {len(olr):,} polar footprints")

    radius = 2 * R_EARTH * np.sin(np.radians((90 - EDGE_LAT) / 2))
    n = int(np.ceil(2 * radius / a.cell))
    half = a.window // 2
    all_days = np.unique(day[day > 0])
    # only days whose whole window is inside the data, so every frame is equally filled
    frame_days = [d for d in all_days if d - half >= all_days.min() + 1 and d + half <= all_days.max() - 1] \
        or list(all_days)

    out = {"cell_km": a.cell, "n": n, "radius_km": radius, "edge_lat": EDGE_LAT,
           "olr_range": [OLR_MIN, OLR_MAX], "window_days": a.window,
           "source": [Path(p).name for p in (paths[0], paths[-1])],
           "days": [date.fromordinal(int(d)).isoformat() for d in frame_days], "poles": {}}

    for name, north in (("arctic", True), ("antarctic", False)):
        m = (lat > 0) if north else (lat < 0)
        x, y = project(lat[m], lon[m], north)
        ix = np.clip(((x + radius) / a.cell).astype(int), 0, n - 1)
        iy = np.clip(((y + radius) / a.cell).astype(int), 0, n - 1)
        frames, clouds, medians = [], [], []
        for d in frame_days:
            sel = np.abs(day[m] - d) <= half
            s = np.zeros((n, n)); c = np.zeros((n, n)); cl = np.zeros((n, n))
            np.add.at(s, (iy[sel], ix[sel]), olr[m][sel])
            np.add.at(c, (iy[sel], ix[sel]), 1)
            np.add.at(cl, (iy[sel], ix[sel]), cloudy[m][sel])
            grid = fill_and_smooth(s / np.maximum(c, 1), c)
            cf = np.where(c > 0, cl / np.maximum(c, 1), np.nan)
            frames.append(pack(grid, OLR_MIN, OLR_MAX))
            clouds.append(pack(cf, 0, 1))
            medians.append(round(float(np.nanmedian(grid)), 1))
            print(f"  {name} {date.fromordinal(int(d))}: {100 * np.mean(~np.isnan(grid)):.0f}% of grid, "
                  f"median {medians[-1]} W/m2")
        out["poles"][name] = {"olr": frames, "cloud": clouds, "median": medians}

    Path(a.out).parent.mkdir(parents=True, exist_ok=True)
    Path(a.out).write_text(json.dumps(out))
    print(f"wrote {a.out} ({Path(a.out).stat().st_size / 1e6:.1f} MB), {n}x{n} grid, {len(frame_days)} frames")


if __name__ == "__main__":
    main()
