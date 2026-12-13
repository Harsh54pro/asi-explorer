"""Build docs/data/india_states.json, the state map used by the web explorer.

Source: DataMeet India state boundaries, States/Admin2.shp (https://github.com/datameet/maps),
CC BY 4.0. Boundaries are as of 2020 (Ladakh a separate UT; Dadra & Nagar Haveli and Daman &
Diu merged); J&K and Ladakh follow the Survey of India map (DataMeet update, 2021).

The script needs only the Python standard library:
  1. read the polygon shapefile (.shp + .dbf),
  2. project lon/lat with a Lambert conformal conic (standard parallels 12.47 N and 35.17 N,
     the usual projection for maps of India),
  3. simplify each ring (Douglas-Peucker) and drop specks, keeping every state's largest ring,
  4. write SVG path strings in a 1000-unit-wide box.

Usage:  python make_india_map.py <folder with Admin2.shp and Admin2.dbf>
"""
import json
import math
import struct
import sys
from pathlib import Path

SRC = Path(sys.argv[1])
OUT = Path(__file__).parent / 'docs' / 'data' / 'india_states.json'
WIDTH = 1000
TOL = 0.9          # simplification tolerance, in output units (1000 = map width)
MIN_AREA = 2.0     # drop rings smaller than this (square output units), except each state's largest

# DataMeet name -> ASI state codes (several codes when ASI splits what the map draws as one)
ASI = {
    'Jammu & Kashmir': [1], 'Himachal Pradesh': [2], 'Punjab': [3], 'Chandigarh': [4], 'Uttarakhand': [5],
    'Haryana': [6], 'Delhi': [7], 'Rajasthan': [8], 'Uttar Pradesh': [9], 'Bihar': [10], 'Sikkim': [11],
    'Arunachal Pradesh': [12], 'Nagaland': [13], 'Manipur': [14], 'Mizoram': [15], 'Tripura': [16],
    'Meghalaya': [17], 'Assam': [18], 'West Bengal': [19], 'Jharkhand': [20], 'Odisha': [21],
    'Chhattisgarh': [22], 'Madhya Pradesh': [23], 'Gujarat': [24],
    'Dadra and Nagar Haveli and Daman and Diu': [25, 26], 'Maharashtra': [27], 'Andhra Pradesh': [28],
    'Karnataka': [29], 'Goa': [30], 'Lakshadweep': [31], 'Kerala': [32], 'Tamil Nadu': [33],
    'Puducherry': [34], 'Andaman & Nicobar': [35], 'Telangana': [36], 'Ladakh': [37],
}


def read_dbf(path):
    b = path.read_bytes()
    n, hl, rl = struct.unpack('<IHH', b[4:12])
    return [b[hl + r * rl + 1: hl + (r + 1) * rl].decode('latin1').strip() for r in range(n)]


def read_shp(path):
    b = path.read_bytes()
    assert struct.unpack('>i', b[:4])[0] == 9994 and struct.unpack('<i', b[32:36])[0] == 5, 'need a polygon shapefile'
    i, shapes = 100, []
    while i < len(b):
        clen = struct.unpack('>i', b[i + 4:i + 8])[0] * 2
        rec = b[i + 8:i + 8 + clen]
        i += 8 + clen
        if struct.unpack('<i', rec[:4])[0] == 0:
            shapes.append([]); continue
        nparts, npts = struct.unpack('<ii', rec[36:44])
        parts = list(struct.unpack(f'<{nparts}i', rec[44:44 + 4 * nparts])) + [npts]
        pts = struct.unpack(f'<{2 * npts}d', rec[44 + 4 * nparts:44 + 4 * nparts + 16 * npts])
        shapes.append([[(pts[2 * k], pts[2 * k + 1]) for k in range(parts[p], parts[p + 1])] for p in range(nparts)])
    return shapes


# Lambert conformal conic on a sphere
P1, P2, LON0, LAT0 = map(math.radians, (12.472944, 35.172806, 80.0, 24.0))
N = math.log(math.cos(P1) / math.cos(P2)) / math.log(math.tan(math.pi / 4 + P2 / 2) / math.tan(math.pi / 4 + P1 / 2))
F = math.cos(P1) * math.tan(math.pi / 4 + P1 / 2) ** N / N
RHO0 = F / math.tan(math.pi / 4 + LAT0 / 2) ** N


def project(lon, lat):
    rho = F / math.tan(math.pi / 4 + math.radians(lat) / 2) ** N
    t = N * (math.radians(lon) - LON0)
    return rho * math.sin(t), -(RHO0 - rho * math.cos(t))   # y grows downward, as in SVG


def dp(pts, tol):
    """Douglas-Peucker, iterative."""
    if len(pts) < 4:
        return pts
    keep = [False] * len(pts); keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, z = stack.pop()
        (ax, ay), (zx, zy) = pts[a], pts[z]
        dx, dy = zx - ax, zy - ay
        L = math.hypot(dx, dy) or 1e-12
        best, bi = -1, -1
        for k in range(a + 1, z):
            px, py = pts[k]
            d = abs(dy * px - dx * py + zx * ay - zy * ax) / L if (dx or dy) else math.hypot(px - ax, py - ay)
            if d > best:
                best, bi = d, k
        if best > tol:
            keep[bi] = True
            stack += [(a, bi), (bi, z)]
    return [p for p, k in zip(pts, keep) if k]


def area(r):
    return abs(sum(x0 * y1 - x1 * y0 for (x0, y0), (x1, y1) in zip(r, r[1:] + r[:1]))) / 2


names, shapes = read_dbf(SRC / 'Admin2.dbf'), read_shp(SRC / 'Admin2.shp')
assert len(names) == len(shapes) and set(names) == set(ASI), set(names) ^ set(ASI)
proj = [[[project(*p) for p in ring] for ring in s] for s in shapes]
xs = [x for s in proj for r in s for x, _ in r]; ys = [y for s in proj for r in s for _, y in r]
x0, y0, k = min(xs), min(ys), WIDTH / (max(xs) - min(xs))
height = math.ceil((max(ys) - y0) * k)

states = []
for name, s in zip(names, proj):
    rings = [[((x - x0) * k, (y - y0) * k) for x, y in r] for r in s]
    largest = max(range(len(rings)), key=lambda i: area(rings[i]))
    d = []
    for i, r in enumerate(rings):
        if i != largest and area(r) < MIN_AREA:
            continue
        r = dp(r, TOL)
        if len(r) < 3:
            r = rings[i][:: max(1, len(rings[i]) // 4)][:4]
        pts = [(round(x, 1), round(y, 1)) for x, y in r]
        seg = [f'M{pts[0][0]:g},{pts[0][1]:g}']
        for (ax, ay), (bx, by) in zip(pts, pts[1:]):
            seg.append(f'l{round(bx - ax, 1):g},{round(by - ay, 1):g}')
        d.append(''.join(seg) + 'z')
    bx = [x for r in rings for x, _ in r]; by = [y for r in rings for _, y in r]
    states.append({'name': name, 'codes': ASI[name], 'd': ''.join(d),
                   'c': [round((min(bx) + max(bx)) / 2, 1), round((min(by) + max(by)) / 2, 1)]})

OUT.write_text(json.dumps({
    'source': 'DataMeet India state boundaries (github.com/datameet/maps, States/Admin2), CC BY 4.0; simplified',
    'width': WIDTH, 'height': height, 'states': sorted(states, key=lambda s: s['codes'][0]),
}, separators=(',', ':')), encoding='utf-8')
print(f'{OUT} {OUT.stat().st_size / 1024:.0f} KB, {len(states)} states, {WIDTH}x{height}')
