# prefire-audio

Projects made from NASA PREFIRE satellite data. Serve this folder (`python -m http.server`) and open:

| Page | Folder | What it is |
|---|---|---|
| `/` | `index.html`, `november.js`, `data/` | The slideshow: El Niño and Pittsburgh’s missing snow |
| `/orbit/pulse.html` | `orbit/` | Heatwave: January 2025, day by day |
| `/poles/stack.html` | `poles/` | Heat - monthly |
| `/poles/` | `poles/` | Heat - daily |
| `/player/` | `player/` | Spectral player |

Each project keeps what its page loads in `data/`. Raw downloads sit in `data/raw/` and are not in git.
The Python scripts that make the data are in `scripts/`. Run them from this folder, e.g. `python scripts/build_november.py`.
