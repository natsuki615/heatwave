"""
Reduce PREFIRE 1B-RAD for several Novembers to small per-day grids, to compare one year with others.

Usage:
    python scripts/prepare_november.py --years 2024 2025 2026 --days 1 4 7 10 13 16 19 22 25 28

Raw files are streamed: one satellite-day is downloaded to a temporary folder, reduced, then deleted.
Re-running skips satellite-days already done. Uses the Earthdata login in ~/.netrc.
Separate from the January globe: reads only the grid helpers from prepare_pulse.py, writes only to data/raw/.

Output: data/raw/s{sat}_{date}.npz, on the same ~1 degree equal-area cells as prepare_pulse.py.
For each quantity, {name}_s = sum and {name}_n = count per cell:
  win_day, win_night   ~11.5 um brightness temperature (K), sun up / sun down. Near the surface
                       temperature when clear; cloud tops when cloudy.
  flux                 Channel_0 total radiance x pi (approx. W/m2)
  co2_lo, co2_hi       brightness temperature (K) on either side of the 15 um CO2 band (see CH)
win_max                warmest ~11.5 um value in the cell that day (least cloudy view), NaN if none
"""
import argparse
import shutil
import tempfile
import time
from datetime import date
from pathlib import Path

import h5py
import numpy as np

from prepare_pulse import N_CELLS, cell_of

# The two instruments have different channel centres (um), so compare each satellite only with itself.
CH = {1: {"win": 11.41, "co2_lo": 13.04, "co2_hi": 15.96},
      2: {"win": 11.80, "co2_lo": 13.87, "co2_hi": 16.89}}


def reduce_file(path, sat, day, acc):
    with h5py.File(path, "r") as f:
        utc = f["Geometry/time_UTC_values"][:, :3]
        lat, lon = f["Geometry/latitude"][:], f["Geometry/longitude"][:]
        sza = f["Geometry/solar_zenith_angle"][:]
        rad, rq = f["Channel_0/channel_0_radiance"][:], f["Channel_0/channel_0_radiance_quality_flag"][:]
        wl = f["Radiance/wavelength"][:]
        bts = {}
        for name, um in CH[sat].items():
            c = int(np.argmin(np.abs(wl.max(axis=0) - um)))
            assert abs(wl[:, c].max() - um) < 0.1, f"{path}: no channel near {um} um"
            bt, q = f["BT/spectral_BT"][:, :, c], f["BT/BT_quality_flag"][:, :, c]
            bts[name] = np.where((bt > 100) & (bt < 400) & (q >= 0) & (q <= 1), bt, np.nan)
    on_day = (utc == [day.year, day.month, day.day]).all(axis=1)[:, None]
    geo = on_day & (np.abs(lat) <= 90) & (np.abs(lon) <= 180)
    flux = np.where((rad > -9000) & (rq >= 0) & (rq <= 1), rad * np.pi, np.nan)
    sun = (sza >= 0) & (sza < 90)
    night = sza >= 90
    for name, v, m in [("win_day", bts["win"], sun), ("win_night", bts["win"], night), ("flux", flux, True),
                       ("co2_lo", bts["co2_lo"], True), ("co2_hi", bts["co2_hi"], True)]:
        ok = geo & np.isfinite(v) & m
        c = cell_of(lat[ok], lon[ok])
        acc[name + "_s"] += np.bincount(c, v[ok], N_CELLS)
        acc[name + "_n"] += np.bincount(c, None, N_CELLS)
    ok = geo & np.isfinite(bts["win"])
    np.fmax.at(acc["win_max"], cell_of(lat[ok], lon[ok]), bts["win"][ok])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--years", type=int, nargs="+", default=[2024, 2025, 2026])
    ap.add_argument("--month", type=int, default=11)
    ap.add_argument("--days", type=int, nargs="+", default=list(range(1, 29, 3)))
    ap.add_argument("--sats", type=int, nargs="+", default=[1, 2])
    ap.add_argument("--out", type=Path, default=Path("data/raw"))
    a = ap.parse_args()
    import earthaccess
    earthaccess.login(strategy="netrc")
    a.out.mkdir(parents=True, exist_ok=True)

    for d in a.days:
        for year in a.years:
            for sat in a.sats:
                day = date(year, a.month, d)
                iso, npz = day.isoformat(), a.out / f"s{sat}_{day.isoformat()}.npz"
                if npz.exists():
                    continue
                for attempt in range(3):
                    tmp = Path(tempfile.mkdtemp(prefix=f"prefire_nov_s{sat}_{iso}_"))
                    try:
                        gr = earthaccess.search_data(short_name=f"PREFIRE_SAT{sat}_1B-RAD", version="R01",
                                                     temporal=(iso, iso + "T23:59:59"))
                        gr = list({g.data_links()[0]: g for g in gr}.values())
                        if not gr:
                            print(f"NO DATA  PREFIRE-{sat} {iso}", flush=True)
                            break
                        t = time.time()
                        files = earthaccess.download(gr, local_path=str(tmp), show_progress=False)
                        if len(files) != len(gr):
                            raise RuntimeError(f"got {len(files)} of {len(gr)} files")
                        acc = {f"{k}_{x}": np.zeros(N_CELLS) for x in "sn"
                               for k in ("win_day", "win_night", "flux", "co2_lo", "co2_hi")}
                        acc["win_max"] = np.full(N_CELLS, np.nan)
                        for p in files:
                            reduce_file(p, sat, day, acc)
                        np.savez_compressed(npz, orbits=len(files), **{k: v.astype(np.float32) for k, v in acc.items()})
                        n = acc["win_day_n"] + acc["win_night_n"]
                        print(f"done     PREFIRE-{sat} {iso}: {len(files)} orbits, {(n > 0).mean():.0%} of cells, "
                              f"mean window {(acc['win_day_s'] + acc['win_night_s']).sum() / max(n.sum(), 1):.1f} K, "
                              f"{time.time() - t:.0f} s", flush=True)
                        break
                    except Exception as e:
                        print(f"retry {attempt + 1}  PREFIRE-{sat} {iso}: {type(e).__name__}: {e}", flush=True)
                        time.sleep(10)
                    finally:
                        shutil.rmtree(tmp, ignore_errors=True)
                else:
                    print(f"FAILED   PREFIRE-{sat} {iso}", flush=True)


if __name__ == "__main__":
    main()
