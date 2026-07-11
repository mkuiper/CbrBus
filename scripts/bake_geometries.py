#!/usr/bin/env python3
"""Bake corridor geometry from Transport Canberra's published transit shapes."""

import argparse
import json
import math
import os
import re
import tempfile
import urllib.request
import xml.etree.ElementTree as ET
import zipfile

KML_URL = "https://www.transport.act.gov.au/__data/assets/file/0004/2255953/google_transit_kml.zip"
KML_NS = {"k": "http://earth.google.com/kml/2.1"}


def distance_metres(a, b):
    lat1, lon1 = map(math.radians, a)
    lat2, lon2 = map(math.radians, b)
    dlat, dlon = lat2 - lat1, lon2 - lon1
    value = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    return 6371000 * 2 * math.atan2(math.sqrt(value), math.sqrt(1 - value))


def nearest_index(points, target):
    return min(range(len(points)), key=lambda index: distance_metres(points[index], target))


def load_route_shapes(kml_path):
    root = ET.parse(kml_path).getroot()
    candidates = {}
    for folder in root.findall(".//k:Folder/k:Folder", KML_NS):
        name = folder.findtext("k:name", default="", namespaces=KML_NS)
        match = re.match(r"<b>([^<]+)</b>", name)
        if not match:
            continue
        route = match.group(1)
        for placemark in folder.findall(".//k:Placemark", KML_NS):
            shape_name = placemark.findtext("k:name", default="", namespaces=KML_NS)
            if shape_name.startswith("Pattern"):
                continue
            trip_match = re.search(r"trips: (\d+)", shape_name)
            raw = placemark.findtext(".//k:coordinates", default="", namespaces=KML_NS)
            points = [[float(part.split(",")[1]), float(part.split(",")[0])] for part in raw.split()]
            if points:
                candidates.setdefault(route, []).append((int(trip_match.group(1)) if trip_match else 0, points))
    return candidates


def clip_shape(shape, start, end, anchor_start=True, anchor_end=True):
    start_index = nearest_index(shape, start)
    end_index = nearest_index(shape, end)
    if start_index <= end_index:
        clipped = shape[start_index:end_index + 1]
    else:
        clipped = list(reversed(shape[end_index:start_index + 1]))
    # Most timing points are also exact visual boundaries. Direction-specific
    # stops can opt out so a shared logical node does not create a fake spur.
    return ([start] if anchor_start else []) + clipped + ([end] if anchor_end else [])


def best_directional_shape(candidates, start, end):
    """Select a published trip shape that actually travels start -> end."""
    choices = []
    for trip_count, shape in candidates:
        start_index = nearest_index(shape, start)
        end_index = nearest_index(shape, end)
        if start_index >= end_index:
            continue
        snap_error = distance_metres(shape[start_index], start) + distance_metres(shape[end_index], end)
        choices.append((snap_error, -trip_count, shape))
    if not choices:
        raise ValueError("No directional shape travels between the configured nodes")
    return min(choices, key=lambda choice: (choice[0], choice[1]))[2]


def bake_geometries(kml_path=None):
    project_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    with open(os.path.join(project_dir, "data/nodes.json"), encoding="utf-8") as file:
        nodes = json.load(file)
    links_path = os.path.join(project_dir, "data/links.json")
    with open(links_path, encoding="utf-8") as file:
        links = json.load(file)

    with tempfile.TemporaryDirectory() as temp_dir:
        if kml_path is None:
            archive_path = os.path.join(temp_dir, "transport-canberra-kml.zip")
            print("Downloading official Transport Canberra route shapes...")
            request = urllib.request.Request(KML_URL, headers={"User-Agent": "CbrBusSimulator/2.0"})
            with urllib.request.urlopen(request) as response, open(archive_path, "wb") as output:
                output.write(response.read())
            with zipfile.ZipFile(archive_path) as archive:
                archive.extract("google_transit.kml", temp_dir)
            kml_path = os.path.join(temp_dir, "google_transit.kml")

        shapes = load_route_shapes(kml_path)
        for link in links:
            route = link.get("sourceRoute")
            if route not in shapes:
                raise ValueError(f"No official shape found for route {route!r} ({link['id']})")
            start_node, end_node = nodes[link["from"]], nodes[link["to"]]
            start = [start_node["lat"], start_node["lng"]]
            end = [end_node["lat"], end_node["lng"]]
            geometry = clip_shape(
                best_directional_shape(shapes[route], start, end),
                start,
                end,
                link.get("anchorGeometryStart", True),
                link.get("anchorGeometryEnd", True),
            )
            reverse_geometry = clip_shape(
                best_directional_shape(shapes[route], end, start),
                end,
                start,
                link.get("anchorReverseStart", True),
                link.get("anchorReverseEnd", True),
            )
            link["geometry"] = geometry
            link["reverseGeometry"] = reverse_geometry
            link["distance"] = round(sum(distance_metres(a, b) for a, b in zip(geometry, geometry[1:])) / 1000, 2)
            print(
                f"{link['id']}: route {route}, {link['distance']} km, "
                f"{len(geometry)} outbound / {len(reverse_geometry)} inbound points"
            )

    with open(links_path, "w", encoding="utf-8") as file:
        json.dump(links, file, indent=2)
        file.write("\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--kml", help="Use an existing unzipped google_transit.kml file")
    args = parser.parse_args()
    bake_geometries(args.kml)
