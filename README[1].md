
# SWROW | Street Width Explorer

## Project Overview
SWROW (Street Width Right-of-Way) is a web-based GIS application developed as part of an NYC DOT internship project.

The application aims to help users explore NYC streets and view available sidewalk, roadbed, and right-of-way width measurements through an interactive map.

## Features
- Interactive NYC street map
- Street and location search
- Street-width measurement display
- Data sources and measurement details
- Responsive design for desktop and mobile

## Technologies
**Frontend**
- HTML
- CSS
- JavaScript
- Leaflet.js
- OpenStreetMap

**GIS Data Processing**
- Python
- GeoPandas
- pandas

## Data Sources
- NYC DCP LION: street centerlines and official street widths (cleaned file in `data/`)
- CycloMedia StreetSmart imagery: the team's manual measurements (`data/measurements.csv`)
- NYC OTI Roadbed and Sidewalk polygons: for automated cross-section measurements (in progress)

## Data Pipeline

The browser can't read shapefiles, so the map loads a GeoJSON file built from the LION data.

1. Install the Python packages: `pip install geopandas pyogrio`
2. From the project folder, run: `python scripts/build_geojson.py`
3. This writes `data/manhattan_streets.geojson`, which `script.js` loads.
   Use `--borough 3` for Brooklyn (1 Manhattan, 2 Bronx, 3 Brooklyn, 4 Queens, 5 Staten Island).

### Calculating widths from NYC Planimetrics

1. Download the NYC Planimetric Database **Roadbed** (i36f-5ih7) and **Sidewalk** (52n9-sdep) layers as GeoJSON from NYC Open Data, and save them as `data/planimetrics/roadbed.geojson` and `data/planimetrics/sidewalk.geojson`.
2. Run `python scripts/calculate_widths.py`. This writes `data/planimetrics_widths.csv`.
3. Run `python scripts/build_geojson.py` again so the map picks up the new widths.

Method: short lines are drawn straight across each block every 20 ft. Roadbed width = the part of each line on the roadbed polygon; right-of-way = the part on roadbed + sidewalk; sidewalk = (right-of-way − roadbed) ÷ 2. Each block uses the median, and blocks with fewer than 3 usable lines are skipped. The calculated right-of-way covers roadbed and paved sidewalk only, so it can be smaller than the legal right-of-way where buildings have front yards or areaways.

The included files cover a test area of the Upper West Side (about West 60th to West 90th Street).

### Adding team measurements

Add one row per measured street segment to `data/measurements.csv`, then rerun the script:

```
SegmentID,sidewalk_ft,roadbed_ft,row_ft,source
0034394,14.8,,,CycloMedia StreetSmart
```

- `SegmentID` is the 7-digit LION segment ID. Click a street on the map to see it.
- Leave a cell empty if that width wasn't measured.
- Measured segments are drawn as thicker lines on the map.

## How to Run Locally

1. Clone the repository.
2. Open the project folder in VS Code.
3. Open a terminal and run:

   python -m http.server 8000

4. Visit http://localhost:8000 in your browser.

## Project Status
- Manhattan street segments from LION are live on the map, colored by street width.
- Clicking or searching selects the nearest street and shows its widths in feet and meters.
- Team measurements are joined from `data/measurements.csv`.
- Roadbed, sidewalk and right-of-way widths are calculated from NYC Planimetrics for an Upper West Side test area.
- Next: other boroughs and automated cross-section measurements from the roadbed and sidewalk polygons.

## Team
NYC DOT SWROW Internship Project — Fall 2026

- Alexandra Rahman: Project Manager / Measurement Supervisor
- Rusha Limbu: Project Manager / Measurement Supervisor
- Lin Wang: Data/GIS Analyst
