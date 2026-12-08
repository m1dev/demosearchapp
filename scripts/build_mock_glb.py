"""Build mock/fixtures/wall.glb: a simple 3D wall for the mock wall API.

Usage: python scripts/build_mock_glb.py

Reads mock/fixtures/wall.json (see build_mock_fixture.py) and writes a binary glTF in the same
coordinates as the 3D scene (metres, Y up): a wall surface fitted through the holds, and one
coloured box per hold. Only for the app's 3D viewer while the GPU API is unavailable.
"""
import json
import struct
from pathlib import Path

root = Path(__file__).resolve().parents[1] / "mock" / "fixtures"
scene = json.loads((root / "wall.json").read_text())["scene3d"]
holds = scene["holds"]

# Least-squares plane z = a x + b y + c through the hold centres.
n = len(holds)
sx = sum(h["position"][0] for h in holds); sy = sum(h["position"][1] for h in holds); sz = sum(h["position"][2] for h in holds)
sxx = sum(h["position"][0] ** 2 for h in holds); syy = sum(h["position"][1] ** 2 for h in holds)
sxy = sum(h["position"][0] * h["position"][1] for h in holds)
sxz = sum(h["position"][0] * h["position"][2] for h in holds); syz = sum(h["position"][1] * h["position"][2] for h in holds)


def solve3(m, v):
    def det(a):
        return (a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1]) - a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0])
                + a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0]))
    d = det(m)
    out = []
    for i in range(3):
        mi = [row[:] for row in m]
        for r in range(3):
            mi[r][i] = v[r]
        out.append(det(mi) / d)
    return out


a, b, c = solve3([[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, n]], [sxz, syz, sz])
plane_z = lambda x, y: a * x + b * y + c  # noqa: E731
xs = [h["position"][0] for h in holds]; ys = [h["position"][1] for h in holds]
x0, x1 = min(xs) - 0.4, max(xs) + 0.4
y0, y1 = max(0.0, min(ys) - 0.4), max(ys) + 0.4

meshes = []  # (positions, normals, indices, rgba)


def quad(corners, rgba):
    p0, p1, p2, p3 = corners
    u = [p1[i] - p0[i] for i in range(3)]; v = [p3[i] - p0[i] for i in range(3)]
    nrm = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
    ln = sum(x * x for x in nrm) ** 0.5 or 1
    nrm = [x / ln for x in nrm]
    return corners, [nrm] * 4, [0, 1, 2, 0, 2, 3, 0, 2, 1, 0, 3, 2], rgba


meshes.append(quad([(x0, y0, plane_z(x0, y0)), (x1, y0, plane_z(x1, y0)), (x1, y1, plane_z(x1, y1)), (x0, y1, plane_z(x0, y1))],
                   [0.82, 0.85, 0.89, 1]))

for h in holds:
    cx, cy, cz = h["position"]
    w, hh = h["footprint_m"]
    d = max(0.02, h.get("protrusion_m") or 0.03)
    # Box sitting on the wall, sticking out towards -z (the climber's side).
    xa, xb, ya, yb = cx - w / 2, cx + w / 2, cy - hh / 2, cy + hh / 2
    zb = plane_z(cx, cy); za = zb - d
    corners = [(x, y, z) for z in (za, zb) for y in (ya, yb) for x in (xa, xb)]
    faces = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 2, 6, 4), (1, 5, 7, 3), (0, 4, 5, 1), (2, 3, 7, 6)]
    rgba = [ch / 255 for ch in h["mean_color"]] + [1]
    pos, nor, idx = [], [], []
    for f in faces:
        q = quad([corners[i] for i in f], rgba)
        base = len(pos)
        pos += q[0]; nor += q[1]; idx += [base + i for i in q[2][:6]]
    meshes.append((pos, nor, idx, rgba))

bin_data = bytearray()
accessors, views, gl_meshes, materials, nodes = [], [], [], [], []


def add_view(data, target):
    while len(bin_data) % 4:
        bin_data.append(0)
    views.append({"buffer": 0, "byteOffset": len(bin_data), "byteLength": len(data), "target": target})
    bin_data.extend(data)
    return len(views) - 1


for i, (pos, nor, idx, rgba) in enumerate(meshes):
    pv = add_view(b"".join(struct.pack("<3f", *p) for p in pos), 34962)
    mins = [min(p[k] for p in pos) for k in range(3)]; maxs = [max(p[k] for p in pos) for k in range(3)]
    accessors.append({"bufferView": pv, "componentType": 5126, "count": len(pos), "type": "VEC3", "min": mins, "max": maxs})
    nv = add_view(b"".join(struct.pack("<3f", *p) for p in nor), 34962)
    accessors.append({"bufferView": nv, "componentType": 5126, "count": len(nor), "type": "VEC3"})
    iv = add_view(b"".join(struct.pack("<H", j) for j in idx), 34963)
    accessors.append({"bufferView": iv, "componentType": 5123, "count": len(idx), "type": "SCALAR"})
    materials.append({"pbrMetallicRoughness": {"baseColorFactor": rgba, "metallicFactor": 0, "roughnessFactor": 0.9},
                      "doubleSided": True})
    gl_meshes.append({"primitives": [{"attributes": {"POSITION": 3 * i, "NORMAL": 3 * i + 1}, "indices": 3 * i + 2,
                                      "material": i}]})
    nodes.append({"mesh": i, "name": "wall" if i == 0 else holds[i - 1]["id"]})

while len(bin_data) % 4:
    bin_data.append(0)
gltf = {"asset": {"version": "2.0", "generator": "demosearchapp mock"}, "scene": 0,
        "scenes": [{"nodes": list(range(len(nodes)))}], "nodes": nodes, "meshes": gl_meshes, "materials": materials,
        "accessors": accessors, "bufferViews": views, "buffers": [{"byteLength": len(bin_data)}]}
js = json.dumps(gltf, separators=(",", ":")).encode()
js += b" " * ((4 - len(js) % 4) % 4)
glb = struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(bin_data))
glb += struct.pack("<II", len(js), 0x4E4F534A) + js + struct.pack("<II", len(bin_data), 0x004E4942) + bytes(bin_data)
(root / "wall.glb").write_bytes(glb)
print(f"{root / 'wall.glb'}: {len(glb)} bytes, {len(nodes)} meshes")
