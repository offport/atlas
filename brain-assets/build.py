"""Packs the BodyParts3D element files for the brain into brain.bin + brain.json.

Run next to isa_BP3D_4.0_obj_99.zip (saved as isa.zip) from
https://dbarchive.biosciencedbc.jp/en/bodyparts3d/download.html :  python build.py <output folder>
"""
import json, struct, sys, zipfile
from array import array
OUT = sys.argv[1]
Z = zipfile.ZipFile("isa.zip")
PARTS = {  # part id -> {side: [element files]}
 "prefrontal": {"L": [1744,1787,1833,1793], "R": [1745,1788,1834,1794]},   # superior, middle, inferior frontal and orbital gyri
 "motor": {"L": [1800], "R": [1801]},                                      # precentral gyrus
 "parietal": {"L": [1732,1797,1835,1841], "R": [1733,1798,1836,1842]},
 "temporal": {"L": [1746,1783,1785,1789,1837,1839], "R": [1747,1784,1786,1790,1838,1840]},
 "occipital": {"L": [1791], "R": [1792]},
 "other": {"L": [1739,1748], "R": [1740,1749]},          # cingulate gyrus and insula: shown, not one of the twelve
 "cerebellum": {"M": [1781,1830]},
 "brainstem": {"M": [1770,1817,1775,1822,1769,1831]},
 "thalamus": {"L": [1782], "R": [1827]},
 "hypothalamus": {"M": [1760,1808,1780,1828,1796]},
 "hippocampus": {"L": [1759], "R": [1807]},
 "amygdala": {"L": [1753], "R": [1829]},
 "basal": {"L": [1754,1776,1757], "R": [1802,1823,1805]},
 "callosum": {"M": [1742]},
}
def load(n):
    vs, fs = [], []
    try: txt = Z.read(f"isa_BP3D_4.0_obj_99/FJ{n}.obj").decode("ascii", "replace")
    except KeyError: print("missing", n); return vs, fs
    for line in txt.splitlines():
        if line.startswith("v "):
            a = line.split(); vs.append((float(a[1]), float(a[2]), float(a[3])))
        elif line.startswith("f "):
            idx = [int(t.split("/")[0]) - 1 for t in line.split()[1:]]
            for i in range(1, len(idx) - 1): fs.append((idx[0], idx[i], idx[i + 1]))
    return vs, fs
meshes = []
for pid, sides in PARTS.items():
    for side, files in sides.items():
        V, F = [], []
        for n in files:
            vs, fs = load(n); base = len(V)
            V += [(x, z, -y) for x, y, z in vs]            # BodyParts3D is z-up, front = -y; here y-up, front = +z
            F += [(a + base, b + base, c + base) for a, b, c in fs]
        meshes.append((pid, side, V, F)); print(pid, side, len(V), len(F))
allv = [v for m in meshes for v in m[2]]
lo = [min(v[i] for v in allv) for i in range(3)]; hi = [max(v[i] for v in allv) for i in range(3)]
size = max(hi[i] - lo[i] for i in range(3)); cen = [(hi[i] + lo[i]) / 2 for i in range(3)]
blob = bytearray(); index = []
for pid, side, V, F in meshes:
    q = array("H", (min(65535, max(0, round(((v[i] - cen[i]) / size + 0.5) * 65535))) for v in V for i in range(3)))
    big = len(V) > 65535
    ix = array("I" if big else "H", (i for f in F for i in f))
    while len(blob) % 4: blob.append(0)
    vo = len(blob); blob += q.tobytes()
    while len(blob) % 4: blob.append(0)
    io = len(blob); blob += ix.tobytes()
    index.append({"part": pid, "side": side, "v": [vo, len(V)], "i": [io, len(ix)], "u32": big})
open(OUT + "/brain.bin", "wb").write(blob)
json.dump({"size_mm": round(size, 2), "meshes": index}, open(OUT + "/brain.json", "w"), separators=(",", ":"))
print("bytes", len(blob), "size mm", size, "extent", [round(hi[i]-lo[i]) for i in range(3)])
