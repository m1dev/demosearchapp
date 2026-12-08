"""Build the mock wall fixture from the planner's wall C test routes.

Usage: python scripts/build_mock_fixture.py PLANNER_REPO_DIR

Writes mock/fixtures/wall.json: a 3D planner scene (schema 0.1, metres, Y up) that merges the
yellow and blue wall C routes, plus the frontal 2D layout the mock wall API serves.
"""
import hashlib
import json
import random
import sys
from pathlib import Path

planner = Path(sys.argv[1])
routes = [json.loads((planner / "input" / name).read_text())
          for name in ("wallC_yellow_holds.json", "wallC_blue_holds.json")]

holds = []
for route in routes:
    for hold in route["holds"]:
        holds.append({**hold, "is_start": False, "is_top": False})

base = routes[0]
scene3d = {
    "schema_version": "0.1",
    "units": "meters",
    "up_axis": "y",
    "source_file": "mock: wallC yellow_v3 + blue_v5 (DeMoSearch-planner input/)",
    "wall_object": base["wall_object"],
    "wall_bottom_height": base["wall_bottom_height"],
    "wall_bottom_raw_min": base["wall_bottom_raw_min"],
    "params": base["params"],
    "holds": holds,
    "start_hold_ids": [],
    "top_hold_id": None,
}

# Frontal photo: orthographic view of the wall from the climber's side (the wall faces -z,
# so image right is -x). 400 px per metre with a margin.
PX_PER_M = 300
MARGIN = 0.35
xs = [h["position"][0] for h in holds]
ys = [h["position"][1] for h in holds]
x_hi, x_lo = max(xs) + MARGIN, min(xs) - MARGIN
y_hi, y_lo = max(ys) + MARGIN, min(ys) - MARGIN
# Show a wider slice of the wall, as in the design, so the whole route fits above the sheet.
extra = max(0.0, 0.64 * (y_hi - y_lo) - (x_hi - x_lo)) / 2
x_hi, x_lo = x_hi + extra, x_lo - extra
width = round((x_hi - x_lo) * PX_PER_M)
height = round((y_hi - y_lo) * PX_PER_M)


def frontal_id(seed):
    return "hold_" + hashlib.sha1(seed.encode()).hexdigest()[:12]


def to_px(x, y):
    return (x_hi - x) * PX_PER_M, (y_hi - y) * PX_PER_M


frontal = []
for hold in holds:
    u, v = to_px(hold["position"][0], hold["position"][1])
    # Holds drawn at a typical hold size (30-66 px, as in the design), not the scan's footprint.
    w, h = (min(66, max(30, f * PX_PER_M * 0.75)) for f in hold["footprint_m"])
    if max(w, h) / min(w, h) > 1.6:
        w, h = (w, w / 1.6) if w > h else (h / 1.6, h)
    frontal.append({"id": frontal_id(hold["id"]), "hold_id": hold["id"], "cx": u, "cy": v, "w": w, "h": h,
                    "mean_color": hold["mean_color"], "object_kind": "hold"})

# Holds of other routes that only the 2D analysis sees: selectable, but not in the 3D scene
# (they show up as unmatched when picked). Same seed every time.
rng = random.Random(7)
palette = [[200, 60, 60], [60, 160, 80], [230, 230, 230], [40, 40, 40], [150, 80, 170], [240, 140, 40]]
for i in range(46):
    for _ in range(100):
        u, v = rng.uniform(40, width - 40), rng.uniform(40, height - 40)
        if all((u - f["cx"]) ** 2 + (v - f["cy"]) ** 2 > 78 ** 2 for f in frontal):
            break
    size = rng.uniform(28, 52)
    kind = "volume" if i % 15 == 0 else "hold"
    if kind == "volume":
        size *= 2.4
    frontal.append({"id": frontal_id(f"decoy{i}"), "hold_id": None, "cx": u, "cy": v, "w": size,
                    "h": size * rng.uniform(0.7, 1.1), "mean_color": rng.choice(palette), "object_kind": kind})

out = {"image": {"width": width, "height": height}, "frontal": frontal, "scene3d": scene3d,
       "bolt_spacing_px": 0.1524 * PX_PER_M}
target = Path(__file__).resolve().parents[1] / "mock" / "fixtures" / "wall.json"
target.write_text(json.dumps(out, indent=1))
print(f"{target}: {width}x{height}px, {len(frontal)} frontal holds, {len(holds)} 3D holds")
