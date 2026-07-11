# CBR Bus Flow: Canberra Bus Headway Simulator & Optimizer

An interactive, high-fidelity single-page web dashboard designed to simulate Canberra's bus rapid transit (R2, R6) and local (56) routes, measure spacing (headway regularity) on shared corridors, and optimize schedules using automated search algorithms to prevent bus bunching.

![CBR Bus Flow Preview](https://img.shields.io/badge/Canberra-Transit--Simulation-blue.svg)
![Leaflet.js](https://img.shields.io/badge/Map-Leaflet.js-green.svg)
![OSRM Routing](https://img.shields.io/badge/Routing-OSRM--API-orange.svg)

## 🚀 Key Features

*   **Geographical Interactive Map**: Uses **Leaflet.js** with CartoDB Dark Matter tiles. Supports native zooming, panning, and pinch-to-zoom to inspect specific segments of the network.
*   **Offline-Reliable Baked Geometries**: Corridors use official Transport Canberra transit shapes baked into `data/links.json`, rather than shortest-path car routes. The developer script `scripts/bake_geometries.py` refreshes those shapes from Transport Canberra's published KML feed.
*   **Real Weekday Timetables**: Features a toggle to switch between:
    *   **Theoretical Mode**: Simulates schedules based on custom frequencies (slider-controlled) and offsets.
    *   **Actual Weekday Mode**: Loads real weekday timetable schedules (8:00 AM to 12:00 PM) for routes **R2**, **R6**, and local route **56**.
*   **Real-time Interactive Controllers**: 
    *   In Theoretical Mode, adjust frequencies and start offsets.
    *   In Actual Mode, frequencies are locked, but the sliders convert to **timetable shifts (-7 to +7 minutes)**, letting you slide departure lists forward/backward.
*   **Corridor Inspector**: Click any road segment to view sharing routes, upcoming arrivals (with live ETA calculations), and a **Live Spacing Timeline** plotting recent bus gaps.
*   **Automated Headway Optimizer**:
    *   In Theoretical Mode, runs a **coordinate descent local search** on offsets.
    *   In Actual Mode, performs an **exhaustive grid search** across all $15^3 = 3,375$ combinations of timetable shifts.
    *   Runs analytically in `<5ms` in the browser, showing a "Before vs After" comparison of network-wide headway regularity.

## 🛠️ Tech Stack & Architecture

*   **Frontend Core**: Vanilla HTML5, CSS3 (variables, transitions, glassmorphic panels), and JavaScript (ES6+).
*   **External Assets (Zero Build Overhead)**:
    *   [Leaflet.js](https://leafletjs.com/) (loaded via CDN) for map visualization and polyline rendering.
    *   [OSRM API](http://project-osrm.org/) for dynamic driving-route snapping.
    *   [Google Fonts: Outfit & JetBrains Mono](https://fonts.google.com/) for modern styling.
*   **Repository Footprint**: Extremely lightweight (<100KB total), requiring no package managers, compilers, or bundlers.

## 📁 File Structure

```text
├── index.html       # Dashboard HTML layout and Modal overlays
├── style.css        # Premium glassmorphic dark-mode CSS styles
├── app.js           # Simulation engine, Leaflet managers, and mathematical optimizers
├── plan.md          # Original system architecture and design specifications
├── DEV_NOTES.md     # Decision log documenting math formulas, metrics, and fixes
├── ROUTE_DATA.md    # Route sources, directional geometry, and refresh guide
├── data/            # Modular JSON configuration files
│   ├── nodes.json   # Stops list (GPS coordinates and names)
│   ├── links.json   # Physical links (corridors, distances, speeds)
│   ├── routes.json  # Route metadata (paths, frequencies, colors, speeds)
│   └── timetables.json # Weekday departure timetable listings
├── reference_maps/  # Official Transport Canberra reference map PDFs
│   ├── TC-rapid-map.pdf
│   └── TC-Inner-south-map.pdf
└── .gitignore       # Repository file exclusions
```

## 🚥 How to Run Locally

Since the app performs asynchronous OSRM HTTP requests, it should be run from a local server to prevent browser CORS boundary warnings.

### One-command start (Recommended)

From the repository folder, run:

```bash
./start.sh
```

The launcher picks an available port (starting at 8000), prints the address, and opens it in your browser. Press `Ctrl+C` to stop it. To require a particular port, run `PORT=8080 ./start.sh`.

### Manual Python start

Alternatively, run:
```bash
python3 -m http.server 8000
```
Open **[http://localhost:8000](http://localhost:8000)** in your browser.

### Node.js
If you have Node installed, you can use `npx serve`:
```bash
npx serve
```
Open the URL shown in the terminal (usually `http://localhost:3000`).

## Route data maintenance

See [ROUTE_DATA.md](ROUTE_DATA.md) for authoritative sources, the geometry refresh workflow, and details of direction-dependent streets such as the R6 return path through Kingston.

### Validation

The project has no build step. Before publishing route changes, validate the configuration and JavaScript with:

```bash
python3 -m json.tool data/nodes.json >/dev/null
python3 -m json.tool data/routes.json >/dev/null
python3 -m json.tool data/links.json >/dev/null
node --check app.js
bash -n start.sh
```

---

## 📈 Regularity Metric Calculation

Corridor regularity is measured using the **Coefficient of Variation ($CV$)** of headways (the gap in minutes between consecutive arrivals):

$$CV = \frac{\sigma_h}{\bar{h}}$$

Where:
*   $\bar{h}$ is the mean headway of the last 10 arrivals.
*   $\sigma_h$ is the standard deviation of those headways.

The **Regularity Index (Score)** is calculated as:

$$\text{Regularity} = \max\left(0, 100 \times \left(1 - \frac{\sigma_h}{\bar{h}}\right)\right)$$

*   **100% (Regular)**: Buses are perfectly spaced (e.g. exactly 15 minutes apart).
*   **<50% (Bunched)**: Large gaps followed by consecutive arrivals (poor spacing).
