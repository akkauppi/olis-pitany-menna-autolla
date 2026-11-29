"""Render the comparison from the audit CSVs with Matplotlib."""
import csv
import json
from pathlib import Path

import matplotlib.pyplot as plt
from matplotlib import colormaps, colors
from matplotlib.cm import ScalarMappable
from matplotlib.patches import PathPatch
from matplotlib.path import Path as MapPath

root = Path(__file__).resolve().parents[1]
out = root / "docs/district-access"
with (out / "districts.csv").open() as file:
    rows = {r["district"]: r for r in csv.DictReader(file)}
with (out / "district-pairs.csv").open() as file:
    peers = sorted((r for r in csv.DictReader(file) if r["nearestPeer"] == "true"),
                   key=lambda r: float(r["absGap"]))
districts = json.loads((root / "public/atlas/districts.json").read_bytes())["districts"]
fig, (geo, ax) = plt.subplots(1, 2, figsize=(11, 8.5), gridspec_kw={"width_ratios": [1.15, 1]})
fig.subplots_adjust(left=.03, right=.975, top=.85, bottom=.13, wspace=.68)
fig.text(.035, .955, "Walking access across Espoo", size=21, weight="bold")
fig.text(.035, .918, "Everyday benchmark  ·  Apartment-weighted lower bounds from mapped routes  ·  November 2026", size=11)
cmap = colormaps["viridis"]
norm = colors.Normalize(10, 50)
for district in districts:
    row = rows[district["name"]]
    face = cmap(norm(float(row["lower"]))) if row["baseRank"] else "#e1e4e5"
    rings = [MapPath(ring, closed=True) for ring in district["landRings"] if len(ring) >= 4]
    if rings:
        geo.add_patch(PathPatch(MapPath.make_compound_path(*rings), facecolor=face,
                               edgecolor="white", linewidth=.45))
geo.autoscale_view()
geo.set_aspect("equal")
geo.axis("off")
geo.set_title("District mean", loc="left", weight="bold", fontsize=13)
cb = fig.colorbar(ScalarMappable(norm, cmap), ax=geo, orientation="horizontal",
                  fraction=.05, pad=.015, ticks=[10, 20, 30, 40, 50])
cb.set_label("Points on the 0–100 scale")
geo.text(0, -.16, "Grey areas have fewer than 500 apartments.", transform=geo.transAxes, fontsize=9)
gaps = [float(r["absGap"]) for r in peers]
ax.hlines(range(len(peers)), 0, gaps, color="#b8c9d2", linewidth=1.4)
ax.scatter(gaps, range(len(peers)), s=27, c="#265773", zorder=2)
ax.set_yticks(range(len(peers)), [r["a"]+" / "+r["b"] for r in peers], fontsize=8)
ax.tick_params(axis="y", length=0)
ax.set_xlim(0, 20)
ax.set_xticks([0, 5, 10, 15, 20])
ax.set_axisbelow(True)
ax.grid(axis="x", color="#e2e7eb")
ax.spines[["top", "right", "left"]].set_visible(False)
ax.set_title("Gaps between housing peers", fontsize=13, weight="bold", loc="left")
ax.set_xlabel("Absolute difference in mean lower bound (points)")
fig.text(.035, .048, "Each of 39 districts is matched to its closest peer using housing characteristics. Each pair appears once.", fontsize=10)
fig.text(.035, .024, "Every district’s upper bound is 100. The mapped differences alone cannot establish the ordering of actual access.", fontsize=10)
fig.savefig(out / "district-contrasts.png", dpi=170, facecolor="white", bbox_inches="tight")
