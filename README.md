# Heatwave

Pittsburgh had only a trace of snow by the start of December 2026, a record snowless start to the season. This interactive slideshow looks for one likely reason, a very strong El Niño, in the heat Earth sends out to space, as measured by NASA's two PREFIRE satellites.

**[Open the slideshow](https://natsuki615.github.io/heatwave/)**

## The slideshow

1. **Introduction.** Five short slides on the missing snow, El Niño, the polar vortex, how to read the globes, and the four places to look for evidence.
2. **Three Novembers.** 2024, 2025 and 2026 side by side, each showing the November average. Drag to turn all three together.
3. **Up close.** Click an Earth to play its November day by day.
4. **What changed.** 2026 minus the two earlier years, with an explanation for each of the four places.

Red, raised areas send out a lot of heat, such as warm land or sea under clear sky. Blue, low areas send out little, such as ice or the cold tops of tall storm clouds.

### What it shows

Average heat leaving Earth, November 1–28, in W/m²:

| Region | 2024 | 2025 | 2026 | 2026 vs both years |
|---|---|---|---|---|
| Central Pacific | 309 | 300 | 248 | −58 |
| Indonesia | 249 | 228 | 259 | +18 |
| Gulf Coast | 290 | 291 | 266 | −24 |
| North America | 236 | 236 | 240 | +4 |

The drop in the central Pacific is the clearest sign of El Niño: warm water there feeds tall storms, and their cold tops let less heat out. Indonesia, where those storms usually gather, sent out more.

### What it can't show

- Three Novembers are a comparison, not a long-term average.
- The data shows El Niño's storms, but doesn't prove that they caused Pittsburgh's weather. That link comes from NOAA's research on El Niño winters, and it shifts the odds rather than deciding the weather.
- Heat is estimated from measured radiance (total radiance × π).
- 11 of the 168 satellite-days are missing from NASA's archive.

## Run it locally

From this folder:

```
python -m http.server
```

Then open http://localhost:8000. After one minute without a touch, the slideshow returns to its first slide. Add `?idle=30` to the address to change the number of seconds, or `?idle=0` to turn this off.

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
- **[Spectral player](https://natsuki615.github.io/heatwave/player/)** (`player/`): turns the satellites' infrared measurements into sound.

## Sources

- Heat: NASA PREFIRE, 1B-RAD (slideshow, Heatwave, spectral player) and 2B-FLX (polar views)
- Ocean temperatures: [NOAA Oceanic Niño Index](https://www.cpc.ncep.noaa.gov/data/indices/oni.ascii.txt)
- Pittsburgh weather: [National Weather Service Pittsburgh](https://www.weather.gov/pbz/)
- Polar vortex: [CNN](https://www.cnn.com/2026/11/12/weather/polar-vortex-stratospheric-warming-cold-el-nino), [Severe Weather Europe](https://www.severe-weather.eu/polar-vortex-forecast/)
- Coastlines: [world-atlas](https://github.com/topojson/world-atlas)
