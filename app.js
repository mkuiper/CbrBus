/**
 * Canberra Bus Timetable Simulator & Headway Optimizer
 * Advanced Geographical Version using Leaflet.js and OSRM Road Mapping
 */

// ----------------------------------------------------
// 1. Data Definitions & Network Configuration
// ----------------------------------------------------

// Global configuration variables loaded dynamically from JSON configs
let NODES = {};
let PHYSICAL_LINKS = [];
let ROUTES = [];

async function loadConfigData() {
    const [resNodes, resLinks, resRoutes, resTimetables] = await Promise.all([
        fetch('data/nodes.json').then(r => r.json()),
        fetch('data/links.json').then(r => r.json()),
        fetch('data/routes.json').then(r => r.json()),
        fetch('data/timetables.json').then(r => r.json())
    ]);

    NODES = resNodes;
    PHYSICAL_LINKS = resLinks;
    ROUTES = resRoutes;

    // Map timetables onto route definitions
    ROUTES.forEach(route => {
        const tt = resTimetables[route.id];
        if (tt) {
            route.actualOutbound = tt.outbound;
            route.actualInbound = tt.inbound;
        }
    });
}

// ----------------------------------------------------
// 2. Global State Variables
// ----------------------------------------------------

let scheduleMode = 'theoretical'; // 'theoretical' | 'actual'
let mapColorMode = 'routes';       // 'regularity' | 'routes'
let routeFilter = 'all';           // Specific route ID or 'all'
let simTime = 8 * 3600;            // Starts at 8:00:00 AM (seconds since midnight)
let simSpeed = 5;                  // Multiplier
let isPlaying = true;
let activeBuses = [];
let nextBusId = 1;

let corridorLogs = {};
let selectedElement = null; // { type: 'node'|'link', id: string }

// Leaflet Map & Layer Objects
let map = null;
let mapLayers = {
    polylines: {}, // Corridor ID -> L.polyline
    returnPolylines: {}, // Corridor ID -> direction-specific return L.polyline
    stopMarkers: {}, // Stop ID -> L.circleMarker
    busMarkers: {} // Bus ID -> L.marker
};

function getLinkPolylines(linkId) {
    return [mapLayers.polylines[linkId], mapLayers.returnPolylines[linkId]].filter(Boolean);
}

function setLinkStyle(linkId, style) {
    getLinkPolylines(linkId).forEach(polyline => polyline.setStyle(style));
}

// ----------------------------------------------------
// 3. Leaflet & Geographic Helper Functions
// ----------------------------------------------------

// Spherical Distance (Haversine formula) in meters
function getDistanceMeters(p1, p2) {
    const R = 6371000;
    const dLat = (p2[0] - p1[0]) * Math.PI / 180;
    const dLng = (p2[1] - p1[1]) * Math.PI / 180;
    const a = Math.sin(dLat/2) * Math.sin(dLat/2) +
              Math.cos(p1[0] * Math.PI / 180) * Math.cos(p2[0] * Math.PI / 180) *
              Math.sin(dLng/2) * Math.sin(dLng/2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
    return R * c;
}

// Interpolate Lat/Lng coordinate along a detailed multi-coordinate path polyline
function getCoordinateAlongPath(path, progress) {
    if (!path || path.length === 0) return [0, 0];
    if (path.length === 1) return path[0];
    if (progress <= 0) return path[0];
    if (progress >= 1.0) return path[path.length - 1];

    const dists = [];
    let totalDist = 0;
    for (let i = 0; i < path.length - 1; i++) {
        const d = getDistanceMeters(path[i], path[i+1]);
        dists.push(d);
        totalDist += d;
    }

    const targetDist = progress * totalDist;
    let accumulatedDist = 0;

    for (let i = 0; i < dists.length; i++) {
        if (accumulatedDist + dists[i] >= targetDist) {
            const segProgress = (targetDist - accumulatedDist) / dists[i];
            const p1 = path[i];
            const p2 = path[i+1];
            return [
                p1[0] + (p2[0] - p1[0]) * segProgress,
                p1[1] + (p2[1] - p1[1]) * segProgress
            ];
        }
        accumulatedDist += dists[i];
    }
    return path[path.length - 1];
}

// Parse "HH:MM" string to seconds since midnight
function parseTimeStr(str) {
    const [h, m] = str.split(':').map(Number);
    return h * 3600 + m * 60;
}

// ----------------------------------------------------
// 4. Asynchronous OSRM Routing loader
// ----------------------------------------------------

async function fetchOSRMRoute(p1, p2) {
    const url = `https://router.project-osrm.org/route/v1/driving/${p1.lng},${p1.lat};${p2.lng},${p2.lat}?overview=full&geometries=geojson`;
    try {
        const response = await fetch(url);
        const data = await response.json();
        if (data.code === 'Ok' && data.routes && data.routes[0]) {
            // Convert OSRM [lon, lat] coordinates to Leaflet [lat, lon]
            const coords = data.routes[0].geometry.coordinates.map(c => [c[1], c[0]]);
            const distanceKm = data.routes[0].distance / 1000;
            return { coords, distanceKm };
        }
    } catch (e) {
        console.warn(`OSRM routing failed for segment ${p1.id} -> ${p2.id}, falling back to straight line.`, e);
    }
    return null;
}

async function loadCorridorGeometries() {
    console.log("Loading Canberra road map shapes...");
    for (const link of PHYSICAL_LINKS) {
        // If geometry is already baked in the JSON config, use it directly (offline reliability)
        if (link.geometry && link.geometry.length > 0) {
            console.log(`Using baked geometry for corridor ${link.id}: ${link.distance} km`);
            const poly = mapLayers.polylines[link.id];
            if (poly) {
                poly.setLatLngs(link.geometry);
            }
            continue;
        }

        const p1 = NODES[link.from];
        const p2 = NODES[link.to];
        
        // 1. Set straight line default geometry
        link.geometry = [[p1.lat, p1.lng], [p2.lat, p2.lng]];
        
        // 2. Fetch driving path shapes asynchronously
        fetchOSRMRoute(p1, p2).then(result => {
            if (result) {
                link.geometry = result.coords;
                // update distance from OSRM actual driving path
                link.distance = parseFloat(result.distanceKm.toFixed(2));
                
                // Re-draw polyline layer with road-snapped curves
                const poly = mapLayers.polylines[link.id];
                if (poly) {
                    poly.setLatLngs(link.geometry);
                }
                console.log(`Updated corridor ${link.id} with OSRM shape: ${link.distance} km`);
            }
        });
    }
}

// ----------------------------------------------------
// 5. Corridor logs database
// ----------------------------------------------------

function initCorridors() {
    corridorLogs = {};
    PHYSICAL_LINKS.forEach(link => {
        // Outbound
        corridorLogs[`${link.from}_${link.to}`] = {
            id: `${link.from}_${link.to}`,
            from: link.from,
            to: link.to,
            arrivals: [],
            regularity: 100,
            meanHeadway: 0,
            stdDev: 0
        };
        // Inbound
        corridorLogs[`${link.to}_${link.from}`] = {
            id: `${link.to}_${link.from}`,
            from: link.to,
            to: link.from,
            arrivals: [],
            regularity: 100,
            meanHeadway: 0,
            stdDev: 0
        };
    });
}

function getLinkTravelTimeSec(fromId, toId, busSpeedKmh) {
    const link = PHYSICAL_LINKS.find(l => 
        (l.from === fromId && l.to === toId) || (l.from === toId && l.to === fromId)
    );
    if (!link) return 0;
    return (link.distance / busSpeedKmh) * 3600;
}

// ----------------------------------------------------
// 6. Bus Simulation Object
// ----------------------------------------------------

class Bus {
    constructor(id, route, direction, startTime) {
        this.id = id;
        this.routeId = route.id;
        this.routeColor = route.color;
        this.routeNum = route.num;
        this.direction = direction; // 'outbound' | 'inbound'
        
        // Node sequence path
        this.nodesPath = direction === 'outbound' ? [...route.path] : [...route.path].reverse();
        this.currentPathIndex = 0; // index of the node we are traveling FROM
        this.progress = 0;         // 0 to 1 along current corridor
        this.speed = route.speed;
        this.startTime = startTime;
        
        this.segmentDuration = this.getSegmentDuration();
        this.marker = null;
        
        // Register marker on map
        this.createMarker();
    }

    getSegmentDuration() {
        if (this.currentPathIndex >= this.nodesPath.length - 1) return 0;
        return getLinkTravelTimeSec(
            this.nodesPath[this.currentPathIndex], 
            this.nodesPath[this.currentPathIndex + 1], 
            this.speed
        );
    }

    createMarker() {
        const initialLatLng = NODES[this.nodesPath[0]];
        
        const icon = L.divIcon({
            className: 'custom-bus-icon',
            html: `<div class="bus-marker-inner" style="--route-color: ${this.routeColor}">${this.routeNum}</div>`,
            iconSize: [24, 24],
            iconAnchor: [12, 12]
        });

        this.marker = L.marker([initialLatLng.lat, initialLatLng.lng], { icon }).addTo(map);
        
        // Bind hover tooltip
        this.marker.bindTooltip(`Bus ${this.id}: ${this.routeNum} Rapid (${this.direction})`, {
            direction: 'top',
            offset: [0, -10]
        });

        mapLayers.busMarkers[this.id] = this.marker;
    }

    update(dtSec) {
        if (this.currentPathIndex >= this.nodesPath.length - 1) return true; // complete

        const duration = this.segmentDuration;
        if (duration <= 0) return true;

        this.progress += dtSec / duration;

        if (this.progress >= 1.0) {
            const excessTime = (this.progress - 1.0) * duration;
            const reachedNode = this.nodesPath[this.currentPathIndex + 1];
            
            // Log arrival event on completed corridor
            const fromNode = this.nodesPath[this.currentPathIndex];
            const corridorKey = `${fromNode}_${reachedNode}`;
            logCorridorArrival(corridorKey, simTime - excessTime, this.routeId);

            this.currentPathIndex++;
            this.progress = 0;

            if (this.currentPathIndex >= this.nodesPath.length - 1) {
                // Completed full route
                this.destroy();
                return true;
            }

            this.segmentDuration = this.getSegmentDuration();
            if (this.segmentDuration > 0) {
                this.progress = excessTime / this.segmentDuration;
            }
        }

        // Update physical LatLng position of the marker on map
        this.syncMarkerLatLng();
        return false;
    }

    syncMarkerLatLng() {
        if (!this.marker) return;

        const fromNodeId = this.nodesPath[this.currentPathIndex];
        const toNodeId = this.nodesPath[this.currentPathIndex + 1];
        
        // Lookup physical corridor geometry
        const link = PHYSICAL_LINKS.find(l => 
            (l.from === fromNodeId && l.to === toNodeId) || (l.from === toNodeId && l.to === fromNodeId)
        );

        if (link && link.geometry) {
            // Published bus shapes can use different streets in each direction.
            const geometry = link.from === fromNodeId
                ? link.geometry
                : (link.reverseGeometry || [...link.geometry].reverse());
            const currentLatLng = getCoordinateAlongPath(geometry, this.progress);
            this.marker.setLatLng(currentLatLng);
        }
    }

    destroy() {
        if (this.marker) {
            map.removeLayer(this.marker);
            delete mapLayers.busMarkers[this.id];
        }
    }
}

// ----------------------------------------------------
// 7. Spacing & Logging Mechanics
// ----------------------------------------------------

function logCorridorArrival(corridorKey, arrivalTimeSec, routeId) {
    const log = corridorLogs[corridorKey];
    if (!log) return;

    log.arrivals.push({ time: arrivalTimeSec, routeId });
    
    // sliding window of 10 arrivals
    if (log.arrivals.length > 10) {
        log.arrivals.shift();
    }

    updateCorridorStats(log);
    updateGlobalMetricsDisplay();
    updateMapCorridorColors();

    if (selectedElement && selectedElement.type === 'link' && selectedElement.id === getPhysicalLinkIdFromCorridor(corridorKey)) {
        updateInspectorPanel();
    }
}

function updateCorridorStats(log) {
    if (log.arrivals.length < 2) {
        log.meanHeadway = 0;
        log.stdDev = 0;
        log.regularity = 100;
        return;
    }

    const sorted = [...log.arrivals].sort((a, b) => a.time - b.time);
    const headways = [];
    for (let i = 1; i < sorted.length; i++) {
        headways.push((sorted[i].time - sorted[i - 1].time) / 60);
    }

    const sum = headways.reduce((a, b) => a + b, 0);
    const mean = sum / headways.length;

    let variance = 0;
    headways.forEach(h => {
        variance += (h - mean) ** 2;
    });
    const stdDev = Math.sqrt(variance / headways.length);

    log.meanHeadway = mean;
    log.stdDev = stdDev;

    let score = 1.0;
    if (mean > 0) {
        score = 1.0 - (stdDev / mean);
    }
    log.regularity = Math.max(0, Math.min(100, Math.round(score * 100)));
}

function getPhysicalLinkIdFromCorridor(corridorKey) {
    const parts = corridorKey.split('_');
    const pLink = PHYSICAL_LINKS.find(l => 
        (l.from === parts[0] && l.to === parts[1]) || (l.from === parts[1] && l.to === parts[0])
    );
    return pLink ? pLink.id : null;
}

function getNetworkRegularityIndex() {
    let sum = 0;
    let count = 0;
    
    Object.values(corridorLogs).forEach(log => {
        const isUsed = ROUTES.some(route => {
            const path = route.path;
            for (let i = 0; i < path.length - 1; i++) {
                if ((path[i] === log.from && path[i+1] === log.to) ||
                    (path[i] === log.to && path[i+1] === log.from)) {
                    return true;
                }
            }
            return false;
        });

        if (isUsed) {
            sum += log.regularity;
            count++;
        }
    });

    return count > 0 ? Math.round(sum / count) : 100;
}

// ----------------------------------------------------
// 8. Timetable Spawning Engine
// ----------------------------------------------------

// Returns list of departure timestamps (in seconds relative to sim start 8:00 AM)
function getRouteDepartures(route, direction, offsetValue) {
    const departures = [];
    const simLimitSec = 6 * 3600; // 6 hours
    
    if (scheduleMode === 'theoretical') {
        const freqSec = route.frequency * 60;
        const offsetSec = offsetValue * 60;
        for (let t = offsetSec; t < simLimitSec; t += freqSec) {
            departures.push(t);
        }
    } else {
        // Actual Weekday Schedule Mode
        const baseList = direction === 'outbound' ? route.actualOutbound : route.actualInbound;
        const shiftSec = offsetValue * 60; // offsetValue represents shift in minutes (-7 to +7)
        
        baseList.forEach(tStr => {
            const tBase = parseTimeStr(tStr) - 8 * 3600; // parse relative to 8 AM simulation start
            const tAdjusted = tBase + shiftSec;
            if (tAdjusted >= 0 && tAdjusted < simLimitSec) {
                departures.push(tAdjusted);
            }
        });
    }
    return departures;
}

function processSpawns(oldTimeSec, newTimeSec) {
    // simulation times relative to simulation start (8:00:00 AM)
    const oldSimOffset = oldTimeSec - 8 * 3600;
    const newSimOffset = newTimeSec - 8 * 3600;

    ROUTES.forEach(route => {
        ['outbound', 'inbound'].forEach(direction => {
            const departures = getRouteDepartures(route, direction, route.offset);
            
            departures.forEach(depTime => {
                // Spawn if departure time falls within the simulation step interval
                if (depTime >= oldSimOffset && depTime < newSimOffset) {
                    spawnBus(route, direction, 8 * 3600 + depTime);
                }
            });
        });
    });
}

function spawnBus(route, direction, spawnTimeSec) {
    const bus = new Bus(nextBusId++, route, direction, spawnTimeSec);
    activeBuses.push(bus);
}

// ----------------------------------------------------
// 9. Multi-route Analytical Spacing Optimizer
// ----------------------------------------------------

function projectBusPath(route, direction, spawnTime, tempLogs, simLimitSec) {
    const path = direction === 'outbound' ? [...route.path] : [...route.path].reverse();
    let currentTime = spawnTime;

    for (let i = 0; i < path.length - 1; i++) {
        const fromNode = path[i];
        const toNode = path[i+1];
        const corridorKey = `${fromNode}_${toNode}`;

        // Advance by corridor travel time
        const linkTravelTime = getLinkTravelTimeSec(fromNode, toNode, route.speed);
        currentTime += linkTravelTime;

        // Log arrival at end of corridor traversal
        if (currentTime < simLimitSec) {
            if (tempLogs[corridorKey]) {
                tempLogs[corridorKey].push(currentTime);
            }
        }
    }
}

function evaluateOffsetsAnalytical(offsetsMap) {
    const simLimitSec = 6 * 3600; // evaluate 6 hours
    
    const tempLogs = {};
    PHYSICAL_LINKS.forEach(link => {
        tempLogs[`${link.from}_${link.to}`] = [];
        tempLogs[`${link.to}_${link.from}`] = [];
    });

    ROUTES.forEach(route => {
        const offsetVal = offsetsMap[route.id] !== undefined ? offsetsMap[route.id] : route.offset;
        
        ['outbound', 'inbound'].forEach(direction => {
            const departures = getRouteDepartures(route, direction, offsetVal);
            departures.forEach(spawnTime => {
                projectBusPath(route, direction, spawnTime, tempLogs, simLimitSec);
            });
        });
    });

    let sumRegularity = 0;
    let activeCorridorCount = 0;

    Object.keys(tempLogs).forEach(key => {
        const arrivals = tempLogs[key].sort((a, b) => a - b);
        if (arrivals.length < 2) return;

        const headways = [];
        for (let i = 1; i < arrivals.length; i++) {
            headways.push((arrivals[i] - arrivals[i-1]) / 60);
        }

        const mean = headways.reduce((a, b) => a + b, 0) / headways.length;
        let variance = 0;
        headways.forEach(h => {
            variance += (h - mean) ** 2;
        });
        const stdDev = Math.sqrt(variance / headways.length);

        let score = 1.0;
        if (mean > 0) {
            score = 1.0 - (stdDev / mean);
        }
        const regularity = Math.max(0, Math.min(100, Math.round(score * 100)));
        
        sumRegularity += regularity;
        activeCorridorCount++;
    });

    return activeCorridorCount > 0 ? (sumRegularity / activeCorridorCount) : 100;
}

function runOptimizer() {
    const currentOffsets = {};
    ROUTES.forEach(r => currentOffsets[r.id] = r.offset);

    const baselineScore = evaluateOffsetsAnalytical(currentOffsets);
    let bestOffsets = { ...currentOffsets };
    let bestScore = baselineScore;

    // 1. Optimization boundaries depend on the scheduling mode
    if (scheduleMode === 'theoretical') {
        // Coordinate descent local search on frequencies offsets
        let improved = true;
        let iteration = 0;
        const maxIterations = 5;

        while (improved && iteration < maxIterations) {
            improved = false;
            iteration++;

            for (let rIdx = 0; rIdx < ROUTES.length; rIdx++) {
                const route = ROUTES[rIdx];
                let bestOffsetForRoute = bestOffsets[route.id];

                for (let testOff = 0; testOff < route.frequency; testOff++) {
                    if (testOff === bestOffsets[route.id]) continue;

                    const candidate = { ...bestOffsets, [route.id]: testOff };
                    const candidateScore = evaluateOffsetsAnalytical(candidate);

                    if (candidateScore > bestScore + 0.05) {
                        bestScore = candidateScore;
                        bestOffsetForRoute = testOff;
                        improved = true;
                    }
                }
                bestOffsets[route.id] = bestOffsetForRoute;
            }
        }
    } else {
        // Actual Weekday Timetable Mode
        // Shifts are between -7 and +7 mins.
        // Runs a generic grid search for any number of routes
        const shiftRange = [-7, -6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7];
        
        // Generate combinations of shift choices for each route dynamically
        const routeArrays = ROUTES.map(() => shiftRange);
        const combinations = routeArrays.reduce((acc, curr) => {
            return acc.flatMap(d => curr.map(e => [...d, e]));
        }, [[]]);

        combinations.forEach(comb => {
            const candidate = {};
            ROUTES.forEach((route, idx) => {
                candidate[route.id] = comb[idx];
            });

            const score = evaluateOffsetsAnalytical(candidate);
            if (score > bestScore + 0.05) {
                bestScore = score;
                bestOffsets = candidate;
            }
        });
    }

    return {
        beforeScore: baselineScore,
        afterScore: bestScore,
        oldOffsets: currentOffsets,
        newOffsets: bestOffsets
    };
}

function applyOptimization(newOffsets) {
    ROUTES.forEach(route => {
        if (newOffsets[route.id] !== undefined) {
            route.offset = newOffsets[route.id];
            
            // Sync slider inputs
            const slider = document.getElementById(`slider-offset-${route.id}`);
            if (slider) {
                slider.value = route.offset;
                const sign = route.offset > 0 ? '+' : '';
                const unit = scheduleMode === 'theoretical' ? 'm' : 'm shift';
                document.getElementById(`val-offset-${route.id}`).textContent = sign + route.offset + unit;
            }
        }
    });

    resetSimulation();
}

// ----------------------------------------------------
// 10. Map Layout drawing & synchronization (Leaflet)
// ----------------------------------------------------

function initLeafletMap() {
    // Centered on Canberra Inner South/Civic
    map = L.map('map-canvas', {
        zoomControl: true,
        attributionControl: true
    }).setView([-35.302, 149.125], 12);

    // CartoDB Dark Matter tile layer for glowing visuals
    L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
        subdomains: 'abcd',
        maxZoom: 19
    }).addTo(map);

    // Draw Corridors (Roads)
    PHYSICAL_LINKS.forEach(link => {
        const poly = L.polyline(link.geometry || [], {
            color: '#475569',
            weight: 5,
            opacity: 0.8
        }).addTo(map);

        // Show streets used only in the return direction as a finer dashed line.
        const returnPoly = link.reverseGeometry
            ? L.polyline(link.reverseGeometry, {
                color: '#475569',
                weight: 4,
                opacity: 0.95,
                dashArray: '8, 5'
            }).addTo(map)
            : null;

        // Hover highlight styles
        poly.on('mouseover', () => {
            if (!selectedElement || selectedElement.id !== link.id) {
                setLinkStyle(link.id, { opacity: 1.0 });
                poly.setStyle({ weight: 8 });
            }
        });

        poly.on('mouseout', () => {
            if (!selectedElement || selectedElement.id !== link.id) {
                setLinkStyle(link.id, { opacity: 0.8 });
                poly.setStyle({ weight: 5 });
            }
        });

        poly.on('click', () => {
            selectElement('link', link.id);
        });

        if (returnPoly) {
            returnPoly.on('click', () => selectElement('link', link.id));
            returnPoly.bindTooltip('Return direction', { sticky: true });
        }

        mapLayers.polylines[link.id] = poly;
        mapLayers.returnPolylines[link.id] = returnPoly;
    });

    // Draw Stops (Stations)
    Object.values(NODES).forEach(node => {
        const marker = L.circleMarker([node.lat, node.lng], {
            radius: 7,
            fillColor: '#ffffff',
            fillOpacity: 1.0,
            color: '#3b82f6',
            weight: 2,
            opacity: 0.8
        }).addTo(map);

        marker.bindTooltip(node.name, {
            direction: 'top',
            offset: [0, -5]
        });

        marker.on('click', () => {
            selectElement('node', node.id);
        });

        mapLayers.stopMarkers[node.id] = marker;
    });
}

function selectElement(type, id) {
    // Reset previous selection styles
    if (selectedElement) {
        if (selectedElement.type === 'link') {
            const poly = mapLayers.polylines[selectedElement.id];
            if (poly) poly.setStyle({ weight: 5, dashArray: null });
            const returnPoly = mapLayers.returnPolylines[selectedElement.id];
            if (returnPoly) returnPoly.setStyle({ weight: 4, dashArray: '8, 5' });
        } else {
            const stop = mapLayers.stopMarkers[selectedElement.id];
            if (stop) stop.setStyle({ radius: 7, color: '#3b82f6' });
        }
    }

    selectedElement = { type, id };

    // Set new styles
    if (type === 'link') {
        const poly = mapLayers.polylines[id];
        if (poly) poly.setStyle({ weight: 8, dashArray: '8, 8' });
        const returnPoly = mapLayers.returnPolylines[id];
        if (returnPoly) returnPoly.setStyle({ weight: 6, dashArray: '3, 5' });
    } else {
        const stop = mapLayers.stopMarkers[id];
        if (stop) stop.setStyle({ radius: 10, color: '#ffffff' });
    }

    updateInspectorPanel();
}

function updateMapCorridorColors() {
    PHYSICAL_LINKS.forEach(link => {
        const poly = mapLayers.polylines[link.id];
        if (!poly) return;

        // Route Highlight Filter mode override
        if (routeFilter !== 'all') {
            const routeObj = ROUTES.find(r => r.id === routeFilter);
            let isOnPath = false;
            if (routeObj) {
                const p = routeObj.path;
                for (let i = 0; i < p.length - 1; i++) {
                    if ((p[i] === link.from && p[i+1] === link.to) || (p[i] === link.to && p[i+1] === link.from)) {
                        isOnPath = true;
                        break;
                    }
                }
            }
            if (isOnPath) {
                setLinkStyle(link.id, { color: routeObj.color, opacity: 1.0 });
                poly.setStyle({ weight: 6 });
            } else {
                setLinkStyle(link.id, { color: '#1e293b', opacity: 0.3 });
                poly.setStyle({ weight: 3 }); // faded out
            }
            return;
        }

        if (mapColorMode === 'regularity') {
            const dir1 = corridorLogs[`${link.from}_${link.to}`];
            const dir2 = corridorLogs[`${link.to}_${link.from}`];
            const avgRegularity = (dir1.regularity + dir2.regularity) / 2;

            let statusColor = '#ef4444'; // Bunched
            if (avgRegularity >= 80) {
                statusColor = '#10b981'; // Regular
            } else if (avgRegularity >= 50) {
                statusColor = '#f59e0b'; // Moderate
            }
            setLinkStyle(link.id, { color: statusColor, opacity: 0.8 });
            poly.setStyle({ weight: 5 });
        } else {
            // Routes Mode: Color-code dedicated corridors by route, and shared corridors in silver
            const sharing = ROUTES.filter(r => {
                const p = r.path;
                for (let i = 0; i < p.length - 1; i++) {
                    if ((p[i] === link.from && p[i+1] === link.to) || (p[i] === link.to && p[i+1] === link.from)) return true;
                }
                return false;
            });

            if (sharing.length === 0) {
                setLinkStyle(link.id, { color: '#475569', opacity: 0.8 });
                poly.setStyle({ weight: 5 }); // default gray
            } else if (sharing.length === 1) {
                setLinkStyle(link.id, { color: sharing[0].color, opacity: 0.8 });
                poly.setStyle({ weight: 5 }); // single route color
            } else {
                setLinkStyle(link.id, { color: '#cbd5e1', opacity: 0.8 });
                poly.setStyle({ weight: 5 }); // shared corridor (silver/light gray)
            }
        }
    });

    // Return paths are deliberately drawn above every solid corridor. Without
    // this, a later route (notably route 56 at Kingston) can hide R6's dashed
    // Eyre Street return alignment even though buses follow the right shape.
    const highlightedRoute = ROUTES.find(route => route.id === routeFilter);
    const isHighlightedLink = link => highlightedRoute && highlightedRoute.path.some((node, index, path) => {
        if (index === path.length - 1) return false;
        return (node === link.from && path[index + 1] === link.to) ||
               (node === link.to && path[index + 1] === link.from);
    });

    // Local routes first, rapid routes next, and the actively highlighted route
    // last. This keeps R6's Eyre Street track above route 56 where they overlap.
    [...PHYSICAL_LINKS]
        .sort((a, b) => {
            const highlightDifference = Number(isHighlightedLink(a)) - Number(isHighlightedLink(b));
            if (highlightDifference !== 0) return highlightDifference;
            return Number(String(a.sourceRoute).length === 1) - Number(String(b.sourceRoute).length === 1);
        })
        .forEach(link => {
            const polyline = mapLayers.returnPolylines[link.id];
            if (polyline) polyline.bringToFront();
        });

    if (highlightedRoute) {
        PHYSICAL_LINKS.filter(isHighlightedLink).forEach(link => {
            const polyline = mapLayers.returnPolylines[link.id];
            if (polyline) polyline.setStyle({ weight: 6, opacity: 1.0 });
        });
    }
}

// ----------------------------------------------------
// 11. UI Panel Synch & Updates
// ----------------------------------------------------

function updateInspectorPanel() {
    const placeholder = document.getElementById('inspector-placeholder');
    const content = document.getElementById('inspector-content');

    if (!selectedElement) {
        placeholder.classList.remove('hidden');
        content.classList.add('hidden');
        return;
    }

    placeholder.classList.add('hidden');
    content.classList.remove('hidden');

    const typeEl = document.getElementById('inspect-type');
    const titleEl = document.getElementById('inspect-title');
    const descEl = document.getElementById('inspect-description');
    
    const regEl = document.getElementById('inspect-regularity');
    const avgHwEl = document.getElementById('inspect-avg-headway');
    const freqEl = document.getElementById('inspect-frequency');
    const stdDevEl = document.getElementById('inspect-stddev');
    const sharedRoutesEl = document.getElementById('inspect-sharing-routes');
    const spacingTrackEl = document.getElementById('spacing-timeline-track');
    const arrivalListEl = document.getElementById('inspect-arrival-list');

    if (selectedElement.type === 'node') {
        const node = NODES[selectedElement.id];
        typeEl.textContent = 'INTERCHANGE STATION';
        titleEl.textContent = node.name;
        descEl.textContent = `Latitude: ${node.lat.toFixed(4)}, Longitude: ${node.lng.toFixed(4)}. Click adjoining roads to view travel regularities.`;

        regEl.parentNode.classList.add('hidden');
        stdDevEl.parentNode.classList.add('hidden');
        avgHwEl.parentNode.classList.remove('hidden');
        freqEl.parentNode.classList.remove('hidden');
        document.querySelector('.spacing-visualizer').parentNode.classList.add('hidden');

        // Show and populate node editor
        const nodeEditor = document.getElementById('inspector-node-editor');
        if (nodeEditor) {
            nodeEditor.classList.remove('hidden');
            document.getElementById('edit-node-name').value = node.name;
            document.getElementById('edit-node-lat').value = node.lat;
            document.getElementById('edit-node-lng').value = node.lng;
        }

        // Sharing routes
        const nodeRoutes = ROUTES.filter(r => r.path.includes(node.id));
        sharedRoutesEl.innerHTML = '';
        nodeRoutes.forEach(r => {
            sharedRoutesEl.innerHTML += `
                <div class="sharing-route-tag">
                    <span class="sharing-route-color" style="background-color: ${r.color}"></span>
                    <span>${r.num}</span>
                </div>`;
        });

        // Compute aggregate frequencies
        let busesPerHour = 0;
        nodeRoutes.forEach(r => {
            busesPerHour += (60 / r.frequency) * 2; // bidirectional
        });
        freqEl.textContent = busesPerHour.toFixed(1) + ' / hr';
        avgHwEl.textContent = (60 / busesPerHour).toFixed(1) + ' min';

        // Arrival listing
        arrivalListEl.innerHTML = '';
        const upcoming = [];
        activeBuses.forEach(bus => {
            const etaSec = getBusETA(bus, node.id);
            if (etaSec !== null) {
                upcoming.push({ bus, etaSec });
            }
        });

        upcoming.sort((a,b) => a.etaSec - b.etaSec);
        if (upcoming.length === 0) {
            arrivalListEl.innerHTML = `<tr><td colspan="3" class="text-muted text-center">No buses currently approaching</td></tr>`;
        } else {
            upcoming.slice(0, 10).forEach(item => {
                const etaMin = Math.round(item.etaSec / 60);
                const etaText = etaMin <= 0 ? 'Arriving' : `${etaMin} min`;
                const destNode = NODES[item.bus.nodesPath[item.bus.nodesPath.length - 1]].name;
                arrivalListEl.innerHTML += `
                    <tr>
                        <td><span class="route-num-badge" style="--route-color: ${item.bus.routeColor}">${item.bus.routeNum}</span></td>
                        <td>to ${destNode}</td>
                        <td class="font-mono text-green">${etaText}</td>
                    </tr>`;
            });
        }

    } else if (selectedElement.type === 'link') {
        const link = PHYSICAL_LINKS.find(l => l.id === selectedElement.id);
        typeEl.textContent = 'ROAD CORRIDOR';
        titleEl.textContent = `${NODES[link.from].name} ↔ ${NODES[link.to].name}`;
        descEl.textContent = `Distance: ${link.distance} km. Baked from official Transport Canberra route ${link.sourceRoute} geometry; dashed lines show return-only streets.`;

        regEl.parentNode.classList.remove('hidden');
        stdDevEl.parentNode.classList.remove('hidden');
        avgHwEl.parentNode.classList.remove('hidden');
        freqEl.parentNode.classList.remove('hidden');
        document.querySelector('.spacing-visualizer').parentNode.classList.remove('hidden');

        // Hide node editor
        const nodeEditor = document.getElementById('inspector-node-editor');
        if (nodeEditor) nodeEditor.classList.add('hidden');

        // Compile logs
        const logOut = corridorLogs[`${link.from}_${link.to}`];
        const logIn = corridorLogs[`${link.to}_${link.from}`];
        
        const combinedRegularity = Math.round((logOut.regularity + logIn.regularity) / 2);
        const avgStdDev = (logOut.stdDev + logIn.stdDev) / 2;

        const sharingRoutes = ROUTES.filter(r => {
            const p = r.path;
            for (let i = 0; i < p.length - 1; i++) {
                if ((p[i] === link.from && p[i+1] === link.to) || (p[i] === link.to && p[i+1] === link.from)) return true;
            }
            return false;
        });

        sharedRoutesEl.innerHTML = '';
        sharingRoutes.forEach(r => {
            sharedRoutesEl.innerHTML += `
                <div class="sharing-route-tag">
                    <span class="sharing-route-color" style="background-color: ${r.color}"></span>
                    <span>${r.num}</span>
                </div>`;
        });

        const totalBusesHr = sharingRoutes.map(r => 60 / r.frequency).reduce((a, b) => a + b, 0) * 2;
        
        regEl.textContent = combinedRegularity + '%';
        regEl.className = 'stat-val ' + (combinedRegularity >= 80 ? 'text-green' : combinedRegularity >= 50 ? 'text-orange' : 'text-red');
        
        avgHwEl.textContent = (logOut.meanHeadway > 0 ? ((logOut.meanHeadway + logIn.meanHeadway)/2).toFixed(1) : (30 / sharingRoutes.length).toFixed(1)) + ' min';
        freqEl.textContent = totalBusesHr.toFixed(1) + ' / hr';
        stdDevEl.textContent = avgStdDev > 0 ? avgStdDev.toFixed(1) + ' min' : '0.0 min';

        // Render spacing dots
        spacingTrackEl.innerHTML = '';
        const recentArrivals = [...logOut.arrivals, ...logIn.arrivals].sort((a,b) => b.time - a.time).slice(0, 10);
        
        if (recentArrivals.length > 1) {
            const newestTime = recentArrivals[0].time;
            const oldestTime = recentArrivals[recentArrivals.length - 1].time;
            const range = newestTime - oldestTime;

            recentArrivals.forEach(arr => {
                const route = ROUTES.find(r => r.id === arr.routeId);
                const pct = range > 0 ? ((arr.time - oldestTime) / range) * 100 : 50;
                
                const dot = document.createElement('div');
                dot.className = 'spacing-dot';
                dot.style.left = `${pct}%`;
                dot.style.setProperty('--route-color', route ? route.color : '#ffffff');
                dot.title = `Route ${route ? route.num : 'Bus'} at ${formatTime(arr.time)}`;
                spacingTrackEl.appendChild(dot);
            });
        } else {
            spacingTrackEl.innerHTML = `<span class="text-muted" style="position:absolute; left:50%; top:50%; transform:translate(-50%, -50%); font-size: 0.75rem;">Waiting for arrivals...</span>`;
        }

        // Upcoming arrivals
        arrivalListEl.innerHTML = '';
        const upcoming = [];
        activeBuses.forEach(bus => {
            const p = bus.nodesPath;
            let linkIdx = -1;
            for (let i = bus.currentPathIndex; i < p.length - 1; i++) {
                if ((p[i] === link.from && p[i+1] === link.to) || (p[i] === link.to && p[i+1] === link.from)) {
                    linkIdx = i;
                    break;
                }
            }

            if (linkIdx !== -1) {
                let etaSec = 0;
                etaSec += (1 - bus.progress) * bus.segmentDuration;
                for (let j = bus.currentPathIndex + 1; j < linkIdx; j++) {
                    etaSec += getLinkTravelTimeSec(p[j], p[j+1], bus.speed);
                }
                upcoming.push({ bus, etaSec, dir: `${p[linkIdx]} → ${p[linkIdx+1]}` });
            }
        });

        upcoming.sort((a,b) => a.etaSec - b.etaSec);
        if (upcoming.length === 0) {
            arrivalListEl.innerHTML = `<tr><td colspan="3" class="text-muted text-center">No buses currently approaching corridor</td></tr>`;
        } else {
            upcoming.slice(0, 10).forEach(item => {
                const etaMin = Math.round(item.etaSec / 60);
                const etaText = etaMin <= 0 ? 'On Corridor' : `${etaMin} min`;
                arrivalListEl.innerHTML += `
                    <tr>
                        <td><span class="route-num-badge" style="--route-color: ${item.bus.routeColor}">${item.bus.routeNum}</span></td>
                        <td>${item.dir}</td>
                        <td class="font-mono text-green">${etaText}</td>
                    </tr>`;
            });
        }
    }
}

// Calculate segment remaining ETAs
function getBusETA(bus, targetNodeId) {
    const path = bus.nodesPath;
    const currIdx = bus.currentPathIndex;

    let targetIdx = -1;
    for (let i = currIdx; i < path.length; i++) {
        if (path[i] === targetNodeId) {
            targetIdx = i;
            break;
        }
    }

    if (targetIdx === -1) return null;
    if (targetIdx === currIdx) return 0;

    let etaSec = 0;
    etaSec += (1 - bus.progress) * bus.segmentDuration;

    for (let i = currIdx + 1; i < targetIdx; i++) {
        etaSec += getLinkTravelTimeSec(path[i], path[i+1], bus.speed);
    }

    return etaSec;
}

function updateGlobalMetricsDisplay() {
    const globalScore = getNetworkRegularityIndex();
    const valEl = document.getElementById('global-regularity-value');
    const barEl = document.getElementById('global-regularity-bar');

    valEl.textContent = globalScore + '%';
    barEl.style.width = globalScore + '%';
    valEl.className = 'value ' + (globalScore >= 80 ? 'text-green' : globalScore >= 50 ? 'text-orange' : 'text-red');
}

// ----------------------------------------------------
// 12. Dynamic Route Card Generation & Sliders
// ----------------------------------------------------

function buildRouteCards() {
    const container = document.getElementById('routes-container');
    container.innerHTML = '';
    
    document.getElementById('route-count').textContent = `${ROUTES.length} Routes`;

    ROUTES.forEach(route => {
        const card = document.createElement('div');
        card.className = 'route-card';
        card.style.setProperty('--route-color', route.color);

        // Label changes depending on timetable mode
        const freqText = scheduleMode === 'theoretical' ? `${route.frequency}m Freq` : 'GTFS Timetable';
        const offsetLabel = scheduleMode === 'theoretical' ? 'Departure Offset' : 'Schedule Shift';
        const offsetValText = scheduleMode === 'theoretical' ? `${route.offset}m` : (route.offset > 0 ? '+' : '') + route.offset + 'm';
        const minOffset = scheduleMode === 'theoretical' ? 0 : -7;
        const maxOffset = scheduleMode === 'theoretical' ? route.frequency - 1 : 7;

        card.innerHTML = `
            <div class="route-card-header">
                <div class="route-card-title">
                    <span class="route-num-badge" style="background-color: ${route.color}">${route.num}</span>
                    <span class="route-name" title="${route.name}">${route.num} Route</span>
                </div>
                <div class="route-freq-container" style="text-align: right;">
                    <span class="route-freq-info" id="freq-info-${route.id}" style="display: block;">${freqText}</span>
                    <span class="route-active-count" id="active-count-${route.id}" style="font-size: 0.7rem; color: var(--text-secondary); font-weight: 500;">Active: 0</span>
                </div>
            </div>
            
            <div class="route-card-controls">
                <div class="slider-group" id="group-freq-${route.id}">
                    <div class="slider-header">
                        <span>Frequency (Spacing)</span>
                        <span class="slider-val" id="val-freq-${route.id}">${route.frequency}m</span>
                    </div>
                    <input type="range" class="custom-slider" id="slider-freq-${route.id}" 
                           min="5" max="30" step="1" value="${route.frequency}" 
                           ${scheduleMode === 'actual' ? 'disabled' : ''}>
                </div>
                <div class="slider-group">
                    <div class="slider-header">
                        <span id="label-offset-${route.id}">${offsetLabel}</span>
                        <span class="slider-val" id="val-offset-${route.id}">${offsetValText}</span>
                    </div>
                    <input type="range" class="custom-slider" id="slider-offset-${route.id}" 
                           min="${minOffset}" max="${maxOffset}" step="1" value="${route.offset}">
                </div>
            </div>
        `;
        
        container.appendChild(card);

        // Slider events
        const freqSlider = card.querySelector(`#slider-freq-${route.id}`);
        const offsetSlider = card.querySelector(`#slider-offset-${route.id}`);

        if (freqSlider) {
            freqSlider.addEventListener('input', (e) => {
                const val = parseInt(e.target.value);
                route.frequency = val;
                document.getElementById(`val-freq-${route.id}`).textContent = val + 'm';
                document.getElementById(`freq-info-${route.id}`).textContent = val + 'm Freq';
                
                // Keep offset slider within boundaries
                offsetSlider.max = val - 1;
                if (route.offset >= val) {
                    route.offset = val - 1;
                    offsetSlider.value = route.offset;
                    document.getElementById(`val-offset-${route.id}`).textContent = route.offset + 'm';
                }
                clearStatsAndBuses();
            });
        }

        offsetSlider.addEventListener('input', (e) => {
            const val = parseInt(e.target.value);
            route.offset = val;
            const sign = (scheduleMode === 'actual' && val > 0) ? '+' : '';
            const unit = scheduleMode === 'theoretical' ? 'm' : 'm shift';
            document.getElementById(`val-offset-${route.id}`).textContent = sign + val + unit;
            clearStatsAndBuses();
        });
    });
}

function clearStatsAndBuses() {
    activeBuses.forEach(b => b.destroy());
    activeBuses = [];
    nextBusId = 1;
    
    initCorridors();
    updateGlobalMetricsDisplay();
    updateMapCorridorColors();
    updateInspectorPanel();
}

function resetSimulation() {
    simTime = 8 * 3600; // Reset to 8 AM
    clearStatsAndBuses();
}

// ----------------------------------------------------
// 13. Clock Formatting & Mode toggling
// ----------------------------------------------------

function formatTime(totalSec) {
    const hrs = Math.floor(totalSec / 3600) % 24;
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = Math.floor(totalSec % 60);
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function setScheduleMode(mode) {
    if (scheduleMode === mode) return;
    scheduleMode = mode;
    
    // Reset all offsets back to default 0 upon transition
    ROUTES.forEach(r => r.offset = 0);
    
    buildRouteCards();
    resetSimulation();
}

function updateActiveBusCounts() {
    ROUTES.forEach(route => {
        const count = activeBuses.filter(bus => bus.routeId === route.id).length;
        const el = document.getElementById(`active-count-${route.id}`);
        if (el) {
            el.textContent = `Active: ${count}`;
        }
    });
}

// ----------------------------------------------------
// 14. Simulation Game Loop
// ----------------------------------------------------

let lastFrameTime = performance.now();

function simulationStep() {
    if (!isPlaying) {
        lastFrameTime = performance.now();
        requestAnimationFrame(simulationStep);
        return;
    }

    const now = performance.now();
    const dtRealSec = (now - lastFrameTime) / 1000;
    lastFrameTime = now;

    const dtSimSec = dtRealSec * simSpeed;
    const oldSimTime = simTime;
    simTime += dtSimSec;

    // Boundary check (loops after 12:00 PM)
    if (simTime >= 12 * 3600) {
        simTime = 8 * 3600;
        clearStatsAndBuses();
    }

    // 1. Spawner
    processSpawns(oldSimTime, simTime);

    // 2. Bus positions
    activeBuses = activeBuses.filter(bus => {
        const completed = bus.update(dtSimSec);
        return !completed;
    });

    // 3. UI Updates
    document.getElementById('sim-time').textContent = formatTime(simTime);
    updateActiveBusCounts();
    if (selectedElement) {
        updateInspectorPanel();
    }

    requestAnimationFrame(simulationStep);
}

// ----------------------------------------------------
// 15. Editor and Exporter Helper Functions
// ----------------------------------------------------

function updateNodeLocation(nodeId, newName, newLat, newLng) {
    if (!NODES[nodeId]) return;
    
    NODES[nodeId].name = newName;
    NODES[nodeId].lat = newLat;
    NODES[nodeId].lng = newLng;
    
    // Update map marker position & tooltip
    const marker = mapLayers.stopMarkers[nodeId];
    if (marker) {
        marker.setLatLng([newLat, newLng]);
        marker.closeTooltip();
        marker.unbindTooltip();
        marker.bindTooltip(newName, {
            direction: 'top',
            offset: [0, -5]
        });
    }
    
    // Recalculate straight-line paths and async OSRM snap for adjacent links
    PHYSICAL_LINKS.forEach(link => {
        if (link.from === nodeId || link.to === nodeId) {
            const p1 = NODES[link.from];
            const p2 = NODES[link.to];
            
            // Set straight-line default fallback geometry
            link.geometry = [[p1.lat, p1.lng], [p2.lat, p2.lng]];
            
            // Query OSRM in the browser for snapped geometry
            fetchOSRMRoute(p1, p2).then(result => {
                if (result) {
                    link.geometry = result.coords;
                    link.distance = parseFloat(result.distanceKm.toFixed(2));
                    
                    // Re-render Leaflet polyline
                    const poly = mapLayers.polylines[link.id];
                    if (poly) {
                        poly.setLatLngs(link.geometry);
                    }
                    console.log(`OSRM re-snapped link ${link.id}: ${link.distance} km`);
                    
                    // Refresh colors & display
                    updateMapCorridorColors();
                    updateGlobalMetricsDisplay();
                }
            });
        }
    });
}

let currentExportTab = 'nodes';

function getExportJsonString(tabName) {
    if (tabName === 'nodes') {
        return JSON.stringify(NODES, null, 2);
    } else if (tabName === 'links') {
        return JSON.stringify(PHYSICAL_LINKS, null, 2);
    } else if (tabName === 'routes') {
        return JSON.stringify(ROUTES, null, 2);
    } else if (tabName === 'timetables') {
        const timetables = {};
        ROUTES.forEach(r => {
            timetables[r.id] = {
                outbound: r.actualOutbound || [],
                inbound: r.actualInbound || []
            };
        });
        return JSON.stringify(timetables, null, 2);
    }
    return '';
}

function updateExportTextArea() {
    const text = getExportJsonString(currentExportTab);
    document.getElementById('export-textarea').value = text;
}

function initExportModal() {
    const modal = document.getElementById('export-modal');
    const openBtn = document.getElementById('btn-export-configs');
    const closeBtn = document.getElementById('btn-close-export');
    const tabBtns = document.querySelectorAll('#export-modal .tab-btn');
    const copyBtn = document.getElementById('btn-copy-config');
    const downloadBtn = document.getElementById('btn-download-config');

    if (!modal || !openBtn || !closeBtn) return;

    openBtn.addEventListener('click', () => {
        updateExportTextArea();
        modal.classList.remove('hidden');
    });

    closeBtn.addEventListener('click', () => {
        modal.classList.add('hidden');
    });

    tabBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            tabBtns.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            currentExportTab = btn.getAttribute('data-tab');
            updateExportTextArea();
        });
    });

    copyBtn.addEventListener('click', () => {
        const area = document.getElementById('export-textarea');
        area.select();
        navigator.clipboard.writeText(area.value).then(() => {
            const originalText = copyBtn.textContent;
            copyBtn.textContent = 'Copied!';
            copyBtn.style.background = '#10b981';
            setTimeout(() => {
                copyBtn.textContent = originalText;
                copyBtn.style.background = '';
            }, 2000);
        }).catch(err => {
            console.error('Failed to copy text: ', err);
        });
    });

    downloadBtn.addEventListener('click', () => {
        const text = document.getElementById('export-textarea').value;
        const filename = `${currentExportTab}.json`;
        const blob = new Blob([text], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    });
}

// ----------------------------------------------------
// 16. Initializations & Events
// ----------------------------------------------------

async function init() {
    // 0. Load Configuration files asynchronously
    try {
        await loadConfigData();
    } catch (e) {
        console.error("Failed to load network configuration JSON files", e);
        return;
    }

    // 1. Setup corridor logs databases
    initCorridors();

    // 2. Initialize Leaflet Map
    initLeafletMap();

    // 3. Asynchronously load OSRM geometries
    loadCorridorGeometries().then(() => {
        updateMapCorridorColors();
    });

    // 4. Build Route Slider cards
    buildRouteCards();
    updateGlobalMetricsDisplay();

    // Play/Pause Button bindings
    const playPauseBtn = document.getElementById('btn-play-pause');
    const iconPlay = document.getElementById('icon-play');
    const iconPause = document.getElementById('icon-pause');
    const txtPlayPause = document.getElementById('txt-play-pause');

    playPauseBtn.addEventListener('click', () => {
        isPlaying = !isPlaying;
        if (isPlaying) {
            playPauseBtn.classList.add('active');
            iconPlay.classList.add('hidden');
            iconPause.classList.remove('hidden');
            txtPlayPause.textContent = 'Pause';
        } else {
            playPauseBtn.classList.remove('active');
            iconPlay.classList.remove('hidden');
            iconPause.classList.add('hidden');
            txtPlayPause.textContent = 'Play';
        }
    });

    // Speed buttons
    const speedButtons = document.querySelectorAll('.speed-btn');
    speedButtons.forEach(btn => {
        btn.addEventListener('click', () => {
            speedButtons.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            simSpeed = parseInt(btn.dataset.speed);
        });
    });

    // Reset button
    document.getElementById('btn-reset').addEventListener('click', () => {
        resetSimulation();
    });

    // Timetable source toggles
    const modeTheoBtn = document.getElementById('btn-mode-theoretical');
    const modeActBtn = document.getElementById('btn-mode-actual');

    modeTheoBtn.addEventListener('click', () => {
        modeTheoBtn.classList.add('active');
        modeActBtn.classList.remove('active');
        setScheduleMode('theoretical');
    });

    modeActBtn.addEventListener('click', () => {
        modeActBtn.classList.add('active');
        modeTheoBtn.classList.remove('active');
        setScheduleMode('actual');
    });

    // Start time picker change event
    document.getElementById('start-time-picker').addEventListener('change', (e) => {
        const startStr = e.target.value;
        simTime = parseTimeStr(startStr);
        resetSimulation();
    });

    // Route highlight filter change event
    document.getElementById('route-highlight-select').addEventListener('change', (e) => {
        routeFilter = e.target.value;
        updateMapCorridorColors();
    });

    // Stop location editor save button click event
    document.getElementById('btn-save-node').addEventListener('click', () => {
        if (selectedElement && selectedElement.type === 'node') {
            const nodeId = selectedElement.id;
            const newName = document.getElementById('edit-node-name').value.trim();
            const newLat = parseFloat(document.getElementById('edit-node-lat').value);
            const newLng = parseFloat(document.getElementById('edit-node-lng').value);
            if (newName && !isNaN(newLat) && !isNaN(newLng)) {
                updateNodeLocation(nodeId, newName, newLat, newLng);
                updateInspectorPanel();
            }
        }
    });

    // Initialize configurations export modal
    initExportModal();



    // Optimize schedules modal
    const optBtn = document.getElementById('btn-optimize');
    const optModal = document.getElementById('opt-modal');
    const closeModalBtn = document.getElementById('btn-close-modal');
    const applyOptBtn = document.getElementById('btn-apply-opt');
    let latestOptResults = null;

    optBtn.addEventListener('click', () => {
        const results = runOptimizer();
        latestOptResults = results;

        // Pause active simulation during modal overlay
        isPlaying = false;
        playPauseBtn.classList.remove('active');
        iconPlay.classList.remove('hidden');
        iconPause.classList.add('hidden');
        txtPlayPause.textContent = 'Play';

        // Modal comparison metrics
        document.getElementById('opt-before-val').textContent = Math.round(results.beforeScore) + '%';
        document.getElementById('opt-after-val').textContent = Math.round(results.afterScore) + '%';

        document.getElementById('opt-before-val').className = 'compare-val ' + (results.beforeScore >= 80 ? 'text-green' : results.beforeScore >= 50 ? 'text-orange' : 'text-red');
        document.getElementById('opt-after-val').className = 'compare-val ' + (results.afterScore >= 80 ? 'text-green' : results.afterScore >= 50 ? 'text-orange' : 'text-red');

        const shiftsList = document.getElementById('opt-shifts-list');
        shiftsList.innerHTML = '';
        
        ROUTES.forEach(route => {
            const oldOff = results.oldOffsets[route.id];
            const newOff = results.newOffsets[route.id];
            const shift = newOff - oldOff;
            
            let shiftText = '';
            let shiftClass = 'text-shift-none';
            if (shift > 0) {
                shiftText = `+${shift} min`;
                shiftClass = 'text-shift-up';
            } else if (shift < 0) {
                shiftText = `${shift} min`;
                shiftClass = 'text-red';
            } else {
                shiftText = 'Unchanged';
            }

            const oldLabel = scheduleMode === 'theoretical' ? `${oldOff}m offset` : (oldOff > 0 ? '+' : '') + oldOff + 'm shift';
            const newLabel = scheduleMode === 'theoretical' ? `${newOff}m offset` : (newOff > 0 ? '+' : '') + newOff + 'm shift';

            shiftsList.innerHTML += `
                <tr>
                    <td><span class="route-num-badge" style="background-color: ${route.color}">${route.num}</span></td>
                    <td class="font-mono">${oldLabel}</td>
                    <td class="font-mono text-green">${newLabel}</td>
                    <td class="font-mono ${shiftClass}">${shiftText}</td>
                </tr>`;
        });

        optModal.classList.remove('hidden');
    });

    closeModalBtn.addEventListener('click', () => {
        optModal.classList.add('hidden');
        isPlaying = true;
        playPauseBtn.classList.add('active');
        iconPlay.classList.add('hidden');
        iconPause.classList.remove('hidden');
        txtPlayPause.textContent = 'Pause';
    });

    applyOptBtn.addEventListener('click', () => {
        if (latestOptResults) {
            applyOptimization(latestOptResults.newOffsets);
        }
        optModal.classList.add('hidden');
        isPlaying = true;
        playPauseBtn.classList.add('active');
        iconPlay.classList.add('hidden');
        iconPause.classList.remove('hidden');
        txtPlayPause.textContent = 'Pause';
    });

    // Start Simulation Loop
    lastFrameTime = performance.now();
    requestAnimationFrame(simulationStep);
}

document.addEventListener('DOMContentLoaded', init);
