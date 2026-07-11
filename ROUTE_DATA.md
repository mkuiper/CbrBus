# Route data and map maintenance

The simulator separates its transit network into three files:

- `data/nodes.json` contains the named timing points used by the simulation.
- `data/routes.json` lists each route's ordered timing points and operating settings.
- `data/links.json` contains the street-level geometry between timing points.

## Authoritative sources

Route descriptions should be checked against the [Transport Canberra route listings](https://www.transport.act.gov.au/getting-around/timetables/routes-by-number). Street geometry is baked from the [Transport Canberra KML feed](https://www.transport.act.gov.au/contact-us/information-for-developers), which is published under Creative Commons Attribution 4.0.

Do not use a generic driving router as the source of truth. A shortest car route can differ from a scheduled bus route because of bus stations, service roads, direction-dependent turns and dedicated transit infrastructure.

## Direction-dependent streets

Each physical link can contain both:

- `geometry`: coordinates travelling from the link's `from` node to its `to` node.
- `reverseGeometry`: coordinates travelling from `to` back to `from`.

Links can set `anchorGeometryStart`, `anchorGeometryEnd`, `anchorReverseStart`, or `anchorReverseEnd` to `false` when a logical timing point uses different physical stops by direction. R6 at Kingston Shops uses this to keep outbound buses on Giles Street while return buses use Eyre Street.

The two arrays are deliberately not assumed to be reversals. For example, R6 uses slightly different streets and turns around Kingston on its return journey toward the CBD. Bus animation selects the matching directional geometry automatically.

The map draws `geometry` as the main corridor and overlays `reverseGeometry` with a finer dashed line. Moving buses use the matching directional shape.

## Refreshing geometry

From the project root, run:

```bash
python3 scripts/bake_geometries.py
```

The script downloads Transport Canberra's published KML, selects a commonly used shape for each link's `sourceRoute`, clips both travel directions at the configured timing points, recalculates distance, and updates `data/links.json`.

For repeatable development against an already downloaded feed:

```bash
python3 scripts/bake_geometries.py --kml /path/to/google_transit.kml
```

After a refresh, inspect route changes visually and run the validation checks in the README. A feed update can contain diversions or temporary stop arrangements that should not automatically become the long-term model.

## Adding or changing a route

1. Add any new timing points to `data/nodes.json` using official stop coordinates.
2. Add the ordered path to `data/routes.json`.
3. Add each missing adjacent link to `data/links.json`, including the official route number in `sourceRoute`.
4. Run the geometry baker.
5. Confirm every adjacent pair in the route has a physical link and inspect both directions on the map.

The model uses timing points rather than every individual stop. This keeps the headway simulation manageable while the baked coordinate arrays retain street-level visual accuracy.
