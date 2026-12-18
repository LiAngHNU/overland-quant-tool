import os, sys
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'tools'))
import workspace  # noqa: E402
W = workspace.use(__file__)
from mesh import load
from bore import face_data

np.set_printoptions(suppress=True)

# --- trod_end: what sits at the inboard end?
V, F = load('trod_end')
C = V[F].astype(float).mean(1)
print('trod_end Y-slice face counts / X-Z spread (barrel axis is along Y)')
for y0 in range(-765, -585, 15):
    m = (C[:, 1] > y0) & (C[:, 1] <= y0 + 15)
    if m.sum() < 20:
        continue
    P = C[m]
    print('  Y[%5d..%5d] n=%5d  X=[%6.1f %6.1f] Z=[%6.1f %6.1f]  r_from_axis(Y-line) med=%.1f' % (
        y0, y0 + 15, m.sum(), P[:, 0].min(), P[:, 0].max(), P[:, 2].min(), P[:, 2].max(),
        np.median(np.hypot(P[:, 0] + 143, P[:, 2] - 41.6))))

print()
print('gearbox: faces near the left inner tie rod (Y<-500, X<-80)')
V2, F2 = load('gearbox')
C2 = V2[F2].astype(float).mean(1)
m = (C2[:, 1] < -500) & (C2[:, 0] < -80)
print('  n=%d' % m.sum(), 'bbox', np.round(C2[m].min(0), 1), np.round(C2[m].max(0), 1))
for y0 in range(-640, -490, 20):
    mm = (C2[:, 1] > y0) & (C2[:, 1] <= y0 + 20) & (C2[:, 0] < -60)
    if mm.sum() < 20:
        continue
    P = C2[mm]
    print('  Y[%5d..%5d] n=%5d X=[%7.1f %7.1f] Z=[%7.1f %7.1f]' % (
        y0, y0 + 20, mm.sum(), P[:, 0].min(), P[:, 0].max(), P[:, 2].min(), P[:, 2].max()))

print()
print('wheel: radial profile about a Y axis through (X,Z)=(1,29)')
V3, F3 = load('wheel')
C3 = V3[F3].astype(float).mean(1)
rho = np.hypot(C3[:, 0] - 1.0, C3[:, 2] - 28.75)
for y0 in range(666, 944, 20):
    m = (C3[:, 1] >= y0) & (C3[:, 1] < y0 + 20)
    if m.sum() < 20:
        continue
    r = rho[m]
    print('  Y[%4d..%4d] n=%5d  rho: p5=%6.1f p25=%6.1f med=%6.1f p75=%6.1f p95=%6.1f max=%6.1f' % (
        y0, y0 + 20, m.sum(), *np.percentile(r, [5, 25, 50, 75, 95]), r.max()))
