# Heatwave

Heatwave is interactive visualization of Earth's heat emission through the eyes of NASA's PREFIRE satellites, spotting evidence of 2026's El Niño and its effect on weather around the world.

**[Open the slideshow](https://natsuki615.github.io/heatwave/)**

By the start of December 2026, Pittsburgh had seen only a trace of snow, which is a record snowless start to the winter season. That fall, NOAA reported a very strong El Niño in the Pacific, and scientists tracked the earliest breakdown of the polar vortex on record. The polar vortex should have sent cold Arctic air into mid-latitude regions like North America, yet Pittsburgh's November still ended about 4 °F warmer than average. To explore this phenomenon, this project dives into satellite data and asks whether that El Niño can be seen from space. It is a short, museum-style slideshow built around a glowing 3D globe. 

## Main Ideas

- **Heatwave makes a weather pattern visible**: El Niño is usually explained with charts of ocean and air temperature, but here, you can see storms and warm air move across the globe through heat emission changes in real satellite data.
- **Heatwave leverages a brand-new instrument**: PREFIRE launched in 2024 to measure far-infrared heat in Earth's polar regions, a part of Earth's glow that had never been systematically measured from space. Much of the Arctic's heat escapes at these wavelengths, so it matters for weather trend analysis and warming.
- **Global data to one city**: The story starts with a question anyone in Pittsburgh or East of the U.S. might ask, and follows it out to the middle of the Pacific Ocean.

## How it's used

The slideshow is designed for a large screen, ideally in a museum or exhibition site, where visitors click through at their own pace. It also works in any web browser, on a laptop or a phone.

1. **Introduction**: Five short slides on the missing snow, El Niño, the polar vortex, how to read the globe, and four places where El Niño should leave evidence. On the last one, there are animated arrows to show how a typical El Niño moves storms and winds to help with interpretation on the later scenes.
2. **Three Novembers**: November data of 2024, 2025 and 2026 side by side, each showing the month's average. Drag any globe to turn all three together, and the tabs at the bottom jump to each of the four places discussed in the earlier slideshow.
3. **Detailed globe**: Click a globe to enlarge it and play its November day by day. The view can spin, drag, or click again on the screen to examine the entire globe. 
4. **Change analysis**: The "What Changed" button on the top right shows data of 2026 minus data of the earlier years(the difference), in blue where less heat escaped and red where more did, with an explanation for each place.

**How to read the globe:** red, raised areas send out a lot of heat, such as warm land or sea under clear sky. Blue, low areas send out little, such as ice or the cold tops of tall storm clouds.

## What it found

Average heat leaving Earth, November 1–28, in watts per square meter:

| Region | 2024 | 2025 | 2026 | 2026 vs both years |
|---|---|---|---|---|
| Central Pacific | 309 | 300 | 248 | −58 |
| Indonesia | 249 | 228 | 259 | +18 |
| Gulf Coast | 290 | 291 | 266 | −24 |
| North America | 236 | 236 | 240 | +4 |

The drop in the central Pacific is the clearest sign of El Niño. Warm water there fed tall storms, and their cold tops let much less heat escape. Indonesia, where those storms usually gather, sent out more heat. The Gulf Coast was cloudier, which fits El Niño pulling the jet stream south. North America sent out a little more heat than in either earlier year, which fits a milder north.

### Gaps, what it can't show

- Three Novembers are a comparison, not a long-term average.
- The data shows El Niño's storms, but it doesn't prove they caused Pittsburgh's weather. That link comes from NOAA's research on El Niño winters, and El Niño shifts the odds rather than deciding the weather.
- The satellites measure heat, not winds, so the polar vortex itself can't be seen here.
- 11 of the 168 satellite-days are missing from NASA's archive.

## Technical Stack

**The data**: PREFIRE is a pair of shoebox-sized satellites that measure Earth's infrared glow in 63 wavelength channels. This project uses their calibrated measurements on spectral radiance (1B-RAD) for November 1–28 in 2024, 2025 and 2026, about 2,400 orbits in all. The total brightness is converted to an estimate of heat flux in W/m² (total radiance × π) (Note: NASA has open source datasets of PREFIRE's spectral flux, but it only covers the polar regions, since this project is concerned about the whole globe, flux is estimated with mathematical calculations instead).
The datasets can be found at https://www.earthdata.nasa.gov/data/catalog/larc-cloud-prefire-sat1-1b-rad-r01 and https://www.earthdata.nasa.gov/data/catalog/larc-cloud-prefire-sat2-1b-rad-r01

**The processing (Python)**

1. Each day of data is downloaded from NASA Earthdata, reduced to a grid of about 41,000 equal-area patches (each about 1° across), and deleted. This keeps about 60 GB of raw files off the disk.
2. The two satellites see the same channels at slightly different wavelengths. To keep instrument differences from looking like weather, each satellite is compared only with itself across the years, and the two results are then averaged.
3. Each region's numbers come with a range of uncertainty, estimated by resampling the days.
4. The result is packed into a single 3.7 MB file that the web page loads.

**The visualization (JavaScript and Three.js)** The globe has about 165,000 points of light. Their color and height come from the heat measurements, and their glow comes from a bloom effect. All four globes share one camera, so they always turn together. The El Niño arrows are animated particles along curved paths, labeled as an illustration rather than data.

**The story** Context comes from NOAA's El Niño reports and ocean temperature index, the National Weather Service in Pittsburgh, and news coverage of the polar vortex. Every number on the slides was checked against these sources.

## Run it locally

From this folder:

```
python -m http.server
```

Then open http://localhost:8000. Add `?idle=30` to the address to change how many seconds the slideshow waits before returning to the start, or `?idle=0` to turn this off.

The data the pages need is already included. To rebuild the slideshow's data, you need a free [NASA Earthdata](https://urs.earthdata.nasa.gov) login saved in `~/.netrc`:

```
pip install -r requirements.txt scipy
python scripts/prepare_november.py --years 2024 2025 2026 --days $(seq 1 28)
python scripts/build_november.py
```

## Previous experiments

- **[Heatwave](https://natsuki615.github.io/heatwave/orbit/pulse.html)** (`orbit/`): a globe that pulses with Earth's heat through January 2025, with a mode that follows the satellites.
- **[Heat - monthly](https://natsuki615.github.io/heatwave/poles/stack.html)** (`poles/stack.html`): heat leaving the Arctic and Antarctic, month by month through 2025.
- **[Heat - daily](https://natsuki615.github.io/heatwave/poles/)** (`poles/`): the same polar regions day by day, in late October 2026.
- **[Spectral player](https://natsuki615.github.io/heatwave/player/)** (`player/`): turns one day of the satellites' infrared measurements into sound.

## Sources

- Heat: NASA PREFIRE, 1B-RAD (slideshow, Heatwave, spectral player) and 2B-FLX (polar views)
- Ocean temperatures: [NOAA Oceanic Niño Index](https://www.cpc.ncep.noaa.gov/data/indices/oni.ascii.txt)
- El Niño patterns: [NOAA, What are El Niño and La Niña?](https://oceanservice.noaa.gov/facts/ninonina.html)
- Pittsburgh weather: [National Weather Service Pittsburgh](https://www.weather.gov/pbz/)
- Polar vortex: [CNN](https://www.cnn.com/2026/11/12/weather/polar-vortex-stratospheric-warming-cold-el-nino), [Severe Weather Europe](https://www.severe-weather.eu/polar-vortex-forecast/)
- Coastlines: [world-atlas](https://github.com/topojson/world-atlas)
