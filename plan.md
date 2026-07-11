# Canberra Bus Timetable Simulator & Headway Optimizer Plan

This project will build an interactive, web-based simulation and optimization dashboard for Canberra's bus network. It is designed to model bus movements, measure service regularity on shared road segments, and optimize timetables to prevent buses from bunching or arriving at the same time on shared corridors.

## 1. Network Representation (Canberra Context)
We will model the core Canberra rapid transit network, focusing on key interchanges and the corridors connecting them:
*   **Key Interchanges (Nodes):**
    *   **Gungahlin Place** (North)
    *   **Belconnen Interchange** (West)
    *   **Dickson Interchange** (Inner North)
    *   **City Interchange (Civic)** (Central Hub)
    *   **Woden Interchange** (South-Central)
    *   **Tuggeranong Interchange** (South)
    *   **Fyshwick** (East)
*   **Shared Corridors:**
    *   *Belconnen $\leftrightarrow$ City* (shared by R2, R3, R4)
    *   *City $\leftrightarrow$ Woden* (shared by R4, R5, R6)
    *   *Gungahlin $\leftrightarrow$ City* (shared by Light Rail / R1, etc.)
    *   *Woden $\leftrightarrow$ Tuggeranong* (shared by R4)

## 2. Interactive Simulator Features
*   **Live Simulation Map:** A styled canvas-based schematic map of Canberra showing nodes, roads, and animated buses moving in real time.
*   **Time Control:** Play, pause, and speed up the simulation (e.g., 1x, 10x, 60x real-time).
*   **Interactive Corridor Inspector:** Click on any road segment to view its stats:
    *   Which routes share this segment.
    *   A timeline showing scheduled and actual bus arrivals.
    *   **Regularity Score:** How evenly spaced the buses are.
*   **Timetable Adjuster:** Edit the frequency and start offset (phase) of each route's schedule to manually see the effect.
*   **Optimization Engine:** 
    *   An automated optimizer (using a simple local search/greedy hill-climbing algorithm) that shifts the start offsets of routes to maximize the **Regularity Score** on shared corridors.

## 3. UI/UX Design (Premium Dark Mode Dashboard)
*   **Left Panel:** Control center (Simulation Speed, Route list, Optimizer button, overall network health/regularity score).
*   **Center Panel:** Interactive map with smooth-rendering animated bus indicators and color-coded road segments (green for well-spaced, orange/red for bunched/suboptimal).
*   **Right Panel:** Live stats of the selected corridor/stop, headway distribution graphs, and a real-time timetable board.

## 4. Technical Architecture
Since we want a fast, zero-dependency, and highly visual application, we will build a single-page dashboard using:
*   `index.html` - Core layout and UI elements.
*   `style.css` - Custom premium dark-mode theme, glassmorphism, responsive grid layout, and polished transition effects.
*   `app.js` - Simulation logic, canvas renderer, network definition, and the schedule optimization engine.

---

### Step-by-Step Implementation Strategy
1.  **Phase 1: Project Setup & UI Layout**
    *   Build the dashboard structure in HTML.
    *   Write the CSS styling for the dark mode theme, panels, buttons, and responsive grid.
2.  **Phase 2: Simulation Engine & Canvas Map**
    *   Define the Canberra network graph (nodes, links with distances, routes with stops).
    *   Implement the step-by-step simulator logic that moves buses along paths based on speed and stops.
    *   Build the HTML5 Canvas visualizer to render the nodes, connecting lines, and moving buses.
3.  **Phase 3: Regularity Metrics & Inspector Panels**
    *   Write calculations for *headways* (time between buses) on shared corridors.
    *   Create the UI charts and graphs showing how regularly buses are arriving.
4.  **Phase 4: Automated Schedule Optimizer**
    *   Implement a scheduler optimizer that shifts the starting offsets of different routes.
    *   Show a "Before vs. After" comparison of regularity scores and wait times.
5.  **Phase 5: Refinement & Polishing**
    *   Add sound effects or micro-animations, polish transitions, and verify performance.
