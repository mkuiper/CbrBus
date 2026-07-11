# Developer Notes & Decision Log

This document records the architectural decisions, algorithms, and design choices made during the development of the Canberra Bus Timetable Simulator.

## Architectural Decisions

### 1. Technology Stack Selection
*   **Decision:** Single Page Application (SPA) using vanilla HTML5, CSS3, and JavaScript (ES6+).
*   **Rationale:** 
    *   **Zero Build Overhead:** No complex build systems (`npm`, `vite`, `webpack`) required to run. The app can be run simply by opening `index.html` in a web browser, or via a simple static file server.
    *   **High Performance Canvas:** Rendering hundreds of moving objects (buses) along coordinate paths is highly performant on HTML5 Canvas compared to SVG or DOM-based components.
    *   **Custom CSS Styling:** Vanilla CSS provides full flexibility to implement a premium glassmorphic dark-mode dashboard without the overhead of UI libraries.

### 2. Map & Network Modeling
*   **Decision:** Schematic Graph Model (Nodes and Edges) rather than real geographic shapefiles (GIS/GPX).
*   **Rationale:** 
    *   Geographic maps require heavy assets (Mapbox, Leaflet, tile servers) and are prone to network latency.
    *   A custom schematic layout (like a transit map) provides high visual clarity, letting us focus on the *relationship* between routes and shared corridors.
    *   Each link has a defined distance, and buses travel at a constant simulation speed along these links.

### 3. Shared Corridor Regularity Metrics
*   **Decision:** Use the coefficient of variation (CV) or standard deviation of headways (time intervals between consecutive arrivals) on shared links as the core optimization metric.
*   **Rationale:**
    *   If routes A and B both run every 20 minutes, a perfect schedule would stagger them so a bus passes every 10 minutes (0 deviation).
    *   A poor schedule might have them arrive at the exact same minute, leaving a 20-minute gap.
    *   By minimizing the variance of arrival gaps, we maximize the frequency and service quality of shared corridors.

### 4. Schedule Optimization Algorithm
*   **Decision:** Local Search (Greedy Hill-Climbing / Coordinate Descent) on route departure offsets.
*   **Rationale:**
    *   The optimization parameters are the **offsets** (start delay in minutes, e.g., 0 to 15 mins) for each route.
    *   A local search algorithm runs very quickly in the browser (in milliseconds), allowing real-time optimization directly when the user clicks the "Optimize" button.
    *   It iteratively tweaks each route's offset, measures the network-wide Regularity Score, and keeps changes that improve the score.

### 5. Arrival Event Synchronization
*   **Decision:** Record all corridor passage events at the *end* of each physical segment (when a bus arrives at the next Interchange node).
*   **Rationale:**
    *   Previously, the first segment was double-logged (at route spawn and segment completion), creating statistical bias in the regularity calculation.
    *   By shifting both the active simulator and the analytical evaluator to log strictly upon segment completion, we guarantee 100% congruence between the optimized mathematical predictions and the real-time simulation output.

## Geographical & Real-World Integration Updates

### 6. Geographical Mapping (Leaflet.js)
*   **Decision:** Transition from a schematic Canvas-based drawing space to a Leaflet-based interactive map utilizing CartoDB Dark Matter tiles.
*   **Rationale:**
    *   Provides native zooming, panning, and pinch-to-zoom, allowing users to focus on specific corridors or hubs.
    *   Enables the overlay of actual stop markers and road polylines directly on top of real street maps.
    *   Fits the dark-mode dashboard styling with sleek, minimal map tiles.

### 7. Dynamic Road Snapping (OSRM API Integration)
*   **Decision:** Query the Open Source Routing Machine (OSRM) public API asynchronously at startup to retrieve driving geometries for all physical links, falling back to straight lines if offline.
*   **Rationale:**
    *   Avoids shipping massive GeoJSON geometries, keeping the code payload extremely lightweight (<20KB).
    *   Recomputes exact segment distances from the road geometries, making bus traversal times highly realistic and responsive to road topography.

### 8. Timetable Source Modes (Theoretical vs. Actual)
*   **Decision:** Implement a dual-mode spawner: **Theoretical (interval-based)** and **Actual Weekday Timetable** (for routes **56**, **R2**, and **R6**).
*   **Rationale:**
    *   Loads actual weekday schedules between 8:00 AM and 12:00 PM based on real Canberra schedules.
    *   In Actual Mode, the frequency slider is locked, but the offset slider becomes a **Timetable Shift slider (-7 to +7 mins)**, letting the user shift the entire schedule block.

### 9. Exhaustive Timetable Shifts Optimization
*   **Decision:** Use an exhaustive grid search in Actual Timetable Mode to test all $15^3 = 3375$ shift combinations.
*   **Rationale:**
    *   Because we only run three routes, the search space is small enough to solve globally in less than 5ms in the browser.
    *   This guarantees finding the absolute mathematical optimum for scheduling shifts to minimize bunching on shared road segments.

### 10. R6 Route Map Alignment
*   **Decision:** Correct the Rapid 6 (R6) route definition to connect Woden Interchange to Belconnen Interchange via the Inner South (Kingston/Barton), Parkes (National Library), and City Interchange, instead of a direct Woden-Civic-Dickson route.
*   **Rationale:**
    *   Aligns with the actual Transport Canberra bus network maps (`TC-Inner-south-map.pdf`).
    *   Maintains the distinction between the Commonwealth Avenue Bridge corridor (used by R6 and 56 via Parkes) and the Kings Avenue Bridge corridor (used by R2 directly from Civic to Barton), which is a key real-world bottleneck.
    *   Creates a highly integrated network topology where all three routes converge on the Barton ↔ Kingston shared road corridor and City Interchange, providing a much richer test bed for headway spacing optimization.

### 11. Map Color Simplification & Spacing Alerts
*   **Decision:** Remove the Map Color Mode toggle box from the legend to save screen space, defaulting the map to Route Colors (matching the reference maps) while introducing dynamic **Bunched Corridor Alerts** (pulsing red glow animations directly on the Leaflet road path elements when regularity falls below 60%).
*   **Rationale:**
    *   Restores the map visual to be faithful to the official transit network colors by default.
    *   Keeps the UI cleaner and less cluttered.
    *   Alerts are applied dynamically to the SVG path nodes via class list toggling, ensuring bunching hotspots are still instantly visible.

### 12. Local Storage of Reference Maps
*   **Decision:** Download and store the official Transport Canberra Rapid network map and Inner South region map locally as PDFs in a `/reference_maps` directory.
*   **Rationale:**
    *   Ensures all future developers and reviewers have a single source of truth to verify stop placements, routing paths, and shared corridors against official ACT government transport documents.
    *   Maintains offline reference integrity without requiring a browser connection to look up official maps.

### 13. Active Bus Count Tracking & Future Accuracy Enhancements
*   **Decision:** Track and display active buses in real-time for each route card.
*   **Rationale:**
    *   The required active fleet size is mathematically defined as $N = \lceil T_{\text{round}} / F \rceil$ (where $T_{\text{round}}$ is round-trip time and $F$ is frequency). Showing the count (e.g., 4 or 5 active buses on R2) helps verify that the simulation engine is spawning and clearing buses correctly.
*   **Proposed Future Enhancements for Accuracy:**
    1.  **Dwell Times**: Add a fixed delay (e.g., 30–45 seconds) when a bus halts at intermediate interchanges (Barton, Kingston, Civic) to simulate passenger boarding/alighting.
    2.  **Layover Times**: Add a turnaround buffer (e.g., 5 minutes) when a bus reaches a terminus before starting the reverse route, mimicking actual driver rest periods and schedule padding.
    3.  **Peak-Hour Traffic Congestion**: Introduce a time-of-day speed multiplier (e.g., reducing speeds by 25% between 8:15 AM and 9:00 AM) to simulate rush hour delays on major arterial bridges.
    4.  **Stochastic Noise (Random Gaps)**: Introduce small random variances (e.g., $\pm10\%$) in travel times on each corridor to model traffic lights, simulating natural bus bunching even on independent runs.

## 14. Decoupled JSON Architecture
*   **Decision:** Move stop nodes, corridors/links, route metadata, and schedule timetables out of `app.js` into modular files under a `data/` subdirectory.
*   **Rationale:**
    *   Improves codebase maintainability by separating configuration data from business/runtime simulation logic.
    *   Allows adding or adjusting stops, physical links, and route sequences by editing simple JSON structures without modifying JavaScript source files.
    *   Enables independent version control and easy reviews of data configurations.

## 15. Offline-Reliable Baked Geometries
*   **Decision:** Query OSRM routing shapes once and "bake" them directly into `data/links.json` under a `"geometry"` coordinate array field. Create a developer utility script `scripts/bake_geometries.py` to automate this process, and configure `app.js` to load the baked shapes offline.
*   **Rationale:**
    *   Eliminates dependencies on public online routing APIs at runtime, ensuring the simulator loads instantly and operates reliably 100% offline.
    *   Allows manually tweaking or editing coordinates in `data/links.json` directly to fix any routing deviations or map display issues.
    *   Accelerates app startup by removing asynchronous HTTP API calls.

## 16. R6 Route Realignment Correction
*   **Decision:** Realign the Rapid 6 (R6) route path to run from Woden via Jerrabomberra Ave (Narrabundah College stop) and Captain Cook Cres (Manuka stop) to Barton Bus Station, then via Parkes and Commonwealth Ave Bridge to City and Belconnen.
*   **Rationale:**
    *   **Official Network Consistency:** Cross-referencing `TC-rapid-map.pdf` and `TC-Inner-south-map.pdf` revealed that the green R6 line does not travel along the Wentworth Ave corridor or stop at Kingston Station. Bypassing Kingston Station is a major correction of the real-world route.
    *   **Stop Infrastructure:** Added new nodes `Jerrabomberra_Ave` (Narrabundah) and `Manuka` (Captain Cook Cres) and connected them with newly baked road geometries.
    *   **Optimized Flow Realism:** Under this new topology, R6 and R2 only share the corridor between Belconnen and Civic. R6 and 56 share the `Civic ↔ Parkes ↔ Barton` corridor, while R2 uses the Kings Ave Bridge directly to Barton, which accurately captures Canberra's actual peak hour bridge bottleneck distributions.

## 17. Refactoring to Generic Schedule Optimizer
*   **Decision:** Refactor `runOptimizer()` in Actual Mode to dynamically generate and evaluate combinations of departure shifts for any arbitrary number of active routes using a generic `.reduce` accumulation.
*   **Rationale:**
    *   **Scaling & Maintainability:** Replaces a fragile, hardcoded 3-loop nested search (which relied on `ROUTES[0]`, `ROUTES[1]`, `ROUTES[2]`) with a generic cartesian product solver.
    *   **Extensibility:** Allows adding new bus lines (like the R3 or R4) to the configuration files in the future without having to rewrite or modify the core optimizer logic.

## 18. Interactive Stop Location Editor & Configs Exporter
*   **Decision:** Add a Stop Location Editor in the Inspector panel, a Start Time selector in the header, a Route Highlight filter in the legend, and a Configs Exporter modal overlay.
*   **Rationale:**
    *   **Practical Debugging:** Allows developers and users to correct stop location coordinates (latitude and longitude) visually in the browser. When updated, the Leaflet marker updates immediately, and OSRM is queried dynamically to re-snap adjacent roads.
    *   **Configuration Portability:** The Configs Exporter tabulates `nodes.json`, `links.json`, `routes.json`, and `timetables.json` as text files that can be copied or downloaded directly, allowing changes made in the UI to be easily saved back to the database.
    *   **Network Scalability:** We added **R3 (Airport)** and **R4 (Tuggeranong)** to nodes, links, routes, and timetables. The Route Highlight filter allows focusing on a single route's path to preserve visual clarity in a dense transit network.
    *   **Temporal Flexibility:** The Start Time picker allows selecting different morning peak hours (8:00 AM - 11:00 AM) to analyze schedule behaviors across different time blocks.

## 19. Official and Directional Route Geometry

*   **Decision:** Bake street geometry from Transport Canberra's published transit KML and store a separate `reverseGeometry` for return travel.
*   **Rationale:** Generic car routing selected streets that buses do not use, while reversing one outbound polyline could not represent one-way streets or direction-dependent turns. This is visible on R6 around Kingston Shops when travelling toward the CBD.
*   **Runtime behavior:** The primary `geometry` is the solid corridor and `reverseGeometry` is a finer dashed overlay. Bus markers use `geometry` from `from` to `to` and `reverseGeometry` from `to` to `from`.
