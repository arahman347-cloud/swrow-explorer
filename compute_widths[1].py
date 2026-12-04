"""Estimate sidewalk, roadbed and right-of-way widths for every Manhattan LION segment.

Method (same idea as the Upper West Side test area):
- Draw a transect (a line straight across the street) every 20 ft along each block.
- On each side, find the nearest sidewalk that runs roughly parallel to the street.
- Sidewalk data: sidewalk centerlines with widths (sidewalkwidths.nyc, built from
  NYC Planimetrics sidewalk polygons).
- roadbed = gap between the inner (curb) edges of the two sidewalks
- right-of-way = roadbed + both sidewalks
- The block's width = median of its transects.
"""
import sys, json
import numpy as np
import geopandas as gpd
import shapely
from shapely import STRtree

STREETS, SIDEWALKS, OUT = sys.argv[1], sys.argv[2], sys.argv[3]
SPACING = 20      # ft between transects
END_SKIP = 20     # ft skipped at each end (intersections)
HALF = 120        # ft each side of the centerline to search
MAX_ANGLE = 25    # degrees: sidewalk must be this close to parallel

streets = gpd.read_file(STREETS).to_crs(2263)
minx, miny, maxx, maxy = streets.total_bounds
sw = gpd.read_file(SIDEWALKS, bbox=tuple(gpd.GeoSeries(
    [shapely.box(minx - 500, miny - 500, maxx + 500, maxy + 500)], crs=2263).to_crs(4326).total_bounds))
sw = sw.to_crs(2263).explode(index_parts=False).reset_index(drop=True)
print("streets", len(streets), "sidewalk pieces", len(sw))

sw_geom = sw.geometry.values
sw_width = sw["width"].astype(float).values
# direction of each sidewalk piece (first -> last point)
c0 = shapely.get_point(sw_geom, 0); c1 = shapely.get_point(sw_geom, -1)
sw_dx = shapely.get_x(c1) - shapely.get_x(c0); sw_dy = shapely.get_y(c1) - shapely.get_y(c0)
sw_len = np.hypot(sw_dx, sw_dy); sw_len[sw_len == 0] = 1
sw_ux, sw_uy = sw_dx / sw_len, sw_dy / sw_len
tree = STRtree(sw_geom)

# ---- build transects ----
seg_idx, px, py, nx, ny, ux, uy = [], [], [], [], [], [], []
for i, geom in enumerate(streets.geometry.values):
    if geom is None or geom.is_empty:
        continue
    for line in getattr(geom, "geoms", [geom]):
        if line.is_empty or line.length == 0:
            continue
        L = line.length
        if L < 2 * END_SKIP + 1:
            dists = [L / 2]
        else:
            dists = np.arange(END_SKIP, L - END_SKIP + 0.01, SPACING)
        for d in dists:
            a = line.interpolate(max(d - 2, 0)); b = line.interpolate(min(d + 2, L))
            dx, dy = b.x - a.x, b.y - a.y; n = np.hypot(dx, dy)
            if n == 0:
                continue
            p = line.interpolate(d)
            seg_idx.append(i); px.append(p.x); py.append(p.y)
            ux.append(dx / n); uy.append(dy / n); nx.append(-dy / n); ny.append(dx / n)
seg_idx = np.array(seg_idx); px = np.array(px); py = np.array(py)
nx = np.array(nx); ny = np.array(ny); ux = np.array(ux); uy = np.array(uy)
transects = shapely.linestrings(np.stack([
    np.stack([px - nx * HALF, py - ny * HALF], 1),
    np.stack([px + nx * HALF, py + ny * HALF], 1)], 1))
print("transects", len(transects))

# ---- intersect with sidewalks ----
t_i, s_i = tree.query(transects, predicate="intersects")
cos = np.abs(ux[t_i] * sw_ux[s_i] + uy[t_i] * sw_uy[s_i])
keep = cos >= np.cos(np.radians(MAX_ANGLE))
t_i, s_i = t_i[keep], s_i[keep]
pts = shapely.intersection(transects[t_i], sw_geom[s_i])
pts = shapely.centroid(pts)
off = (shapely.get_x(pts) - px[t_i]) * nx[t_i] + (shapely.get_y(pts) - py[t_i]) * ny[t_i]
w = sw_width[s_i]
ok = ~np.isnan(off) & (w > 0) & (w < 60)
t_i, off, w = t_i[ok], off[ok], w[ok]

# nearest sidewalk on each side (smallest |offset|)
import pandas as pd
df = pd.DataFrame({"t": t_i, "off": off, "w": w})
df["side"] = np.where(df.off > 0, "R", "L")
df["dist"] = df.off.abs()
near = df.sort_values("dist").groupby(["t", "side"]).first().unstack("side")
near = near.dropna()
dL, dR = near[("dist", "L")], near[("dist", "R")]
wL, wR = near[("w", "L")], near[("w", "R")]
road = (dL - wL / 2) + (dR - wR / 2)
res = pd.DataFrame({"t": near.index, "road": road.values,
                    "side": ((wL + wR) / 2).values, "row": (road + wL + wR).values})
res = res[(res.road >= 10) & (res.road <= 180) & (dL - wL / 2 > 0).values & (dR - wR / 2 > 0).values]
res["seg"] = seg_idx[res.t.values]

g = res.groupby("seg")
out = pd.DataFrame({
    "roadbed_ft": g.road.median().round(1),
    "sidewalk_ft": g.side.median().round(1),
    "row_ft": g.row.median().round(1),
    "transects": g.size(),
})
out["SegmentID"] = streets.SegmentID.values[out.index]
out["street"] = streets.street.values[out.index]
out = out[["SegmentID", "street", "roadbed_ft", "row_ft", "sidewalk_ft", "transects"]]
out.to_csv(OUT, index=False)
print("segments with widths:", len(out), "of", len(streets))
