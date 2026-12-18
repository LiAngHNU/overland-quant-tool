"""Verify the mirrored left-side STL set: geometry, winding, and re-measure the wheel."""
import json
import os
import sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'tools'))
import workspace  # noqa: E402
W = workspace.use(__file__)
from stlutil import load_stl, weld  # noqa: E402
from mesh import PARTS  # noqa: E402
from primitives import fit_cylinder, _unit  # noqa: E402

MIR = os.path.join(W.out, 'stl_left')
np.set_printoptions(suppress=True, precision=1)


def signed_vol(V, F):
    t = V[F].astype(np.float64)
    return float(np.einsum('ij,ij->i', t[:, 0], np.cross(t[:, 1], t[:, 2])).sum() / 6.0)


for key, fname in PARTS.items():
    p = os.path.join(MIR, fname)
    V, F, _ = load_stl(p)
    print('%-9s n=%8d  X %7.1f..%7.1f  Y %7.1f..%7.1f  Z %7.1f..%7.1f  vol=%+.3e  file=%s'
          % (key, len(F), V[:, 0].min(), V[:, 0].max(), V[:, 1].min(), V[:, 1].max(),
             V[:, 2].min(), V[:, 2].max(), signed_vol(V, F) / 1e9, os.path.getsize(p)))

# re-measure the wheel from the mirrored file: hub bore + tyre radius
V, F, _ = load_stl(os.path.join(MIR, PARTS['wheel']))
V, F = weld(V, F, 3)
F = F.reshape(-1, 3)
tri = np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]])
ln = np.linalg.norm(tri, axis=1)
ok = ln > 1e-9
N = tri[ok] / ln[ok][:, None]
C = V[F].astype(float).mean(1)[ok]
print('\nmirrored wheel: %d faces, %d verts' % (ok.sum(), len(V)))

for ax, lbl in ((np.array([0, 1, 0.]), 'Y (spin)'), (np.array([1., 0, 0]), 'X')):
    s = fit_cylinder(C, N, np.array([0.0, -805.0, 28.7]), ax, 42.5,
                     r_tol=4.0, n_dot_max=0.35,
                     box=np.array([0.0, -805.0, 28.7]), box_pad=np.array([120, 60, 120]))
    if s:
        print('  bore %s: c=%s d=%s r=%.2f rms=%.2f n=%d'
              % (lbl, np.round(s['a'], 1), np.round(s['d'], 3), s['r'], s['rms'], s['n']))

# tyre outer band radius, mirrored
e = np.array([0, 1, 0.0])
rad = []
for y0 in range(-900, -690, 25):
    m = (C[:, 1] > y0) & (C[:, 1] <= y0 + 25) & (np.abs(N @ e) < 0.30)
    if m.sum() < 400:
        continue
    P = C[m]
    rho = np.hypot(P[:, 0], P[:, 2] - 28.7)
    if (rho > 330).sum() < 120:
        continue
    rad.append(np.median(rho[rho > 330]))
print('  tyre band radii:', np.round(rad, 1))

# hard-point table consistency: hub centre should lie on the spin axis
hp = json.load(open(os.path.join(W.out, 'hardpoints.json'), encoding='utf-8'))
print('\nhardpoints.json: %d points' % len(hp['points']))
for r in hp['points']:
    print('  %-20s %s' % (r['id'], r['xyz']))
