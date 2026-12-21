"""Verify the unified left-side STL set: winding/volume, exact mirroring, and re-measure
the mirrored wheel axis, right-link eyes and damper mounts straight from stl_left."""
import json
import os
import sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'tools'))
import workspace  # noqa: E402
W = workspace.use(__file__)
from stlutil import load_stl, weld  # noqa: E402
from mesh import PARTS, geom  # noqa: E402
from primitives import fit_cylinder, _unit  # noqa: E402

OUT = W.out
MIR = os.path.join(OUT, 'stl_left')
REAR_PARTS = ['chassis', 'axle', 'link_ul', 'link_ll', 'link_ur', 'link_lr',
              'panhard', 'shock', 'spring', 'halfshaft', 'wheel', 'bumpstop']
MIRRORED = {'link_ur', 'link_lr', 'shock', 'spring', 'halfshaft'}
np.set_printoptions(suppress=True, precision=2)


def signed_vol(V, F):
    t = V[F].astype(np.float64)
    return float(np.einsum('ij,ij->i', t[:, 0], np.cross(t[:, 1], t[:, 2])).sum() / 6.0)


def mesh_faces(V, F):
    t = V[F].astype(np.float64)
    n = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
    ln = np.linalg.norm(n, axis=1)
    ok = ln > 1e-9
    return t[ok].mean(1), n[ok] / ln[ok][:, None]


print('=== unified STL set (%s) ===' % MIR)
for key in REAR_PARTS:
    fname = PARTS[key]
    p = os.path.join(MIR, fname)
    V, F, _ = load_stl(p)
    F = F.reshape(-1, 3)
    vs = signed_vol(V, F) / 1e9
    t_src, ar_src = geom(key)
    Vw, Fw = weld(V, F, 3)
    t_mir = Vw[Fw.reshape(-1, 3)]
    ar_mir = 0.5 * np.linalg.norm(np.cross(t_mir[:, 1] - t_mir[:, 0], t_mir[:, 2] - t_mir[:, 0]), axis=1).sum()
    print('%-9s n=%7d  X %7.1f..%7.1f  Y %7.1f..%7.1f  Z %7.1f..%7.1f  vol=%+6.2f L  area %.0f (src %.0f)'
          % (key, len(F), V[:, 0].min(), V[:, 0].max(), V[:, 1].min(), V[:, 1].max(),
             V[:, 2].min(), V[:, 2].max(), vs, ar_mir, ar_src.sum()))
    if key in MIRRORED:
        # mirrored: Y bounds swap sign, X/Z untouched, area preserved
        V0 = V.copy()
        C, N = mesh_faces(V0, F)
        print('            mirrored part: Y range %+.1f..%+.1f  area delta %+.2f%%'
              % (V[:, 1].min(), V[:, 1].max(), 100.0 * (ar_mir - ar_src.sum()) / ar_src.sum()))

hp = json.load(open(os.path.join(OUT, 'hardpoints.json'), encoding='utf-8'))
P = {r['id']: np.array(r['xyz'], float) for r in hp['points']}
A = {r['id']: np.array(r['axis'], float) for r in hp['points']}
R = hp['derived']['tyre_radius_mm']

print('\n=== re-measure from stl_left ===')
# wheel: tyre-band circle fit on the unified wheel file
V, F, _ = load_stl(os.path.join(MIR, PARTS['wheel']))
F = F.reshape(-1, 3)
C, N = mesh_faces(V, F)
e = np.array([0, 1, 0.0])
w0 = P['wheel_centre']
bands = []
for y0 in range(-935, -680, 25):
    m = (C[:, 1] > y0) & (C[:, 1] <= y0 + 25) & (np.abs(N @ e) < 0.30)
    if m.sum() < 400:
        continue
    Q = C[m]
    rho = np.hypot(Q[:, 0] - w0[0], Q[:, 2] - w0[2])
    if (rho > 330).sum() < 120:
        continue
    Q = Q[rho > 330]
    M = np.stack([2 * (Q[:, 0] - w0[0]), 2 * (Q[:, 2] - w0[2]), np.ones(len(Q))], 1)
    s, *_ = np.linalg.lstsq(M, (Q[:, 0] - w0[0]) ** 2 + (Q[:, 2] - w0[2]) ** 2, rcond=None)
    bands.append([s[0] + w0[0], y0 + 12.5, s[1] + w0[2], np.sqrt(s[2] + s[0] ** 2 + s[1] ** 2)])
bands = np.array(bands)
print('  wheel  hardpoint centre %s  tyre R %.1f (median band %.1f)' % (w0, R, np.median(bands[:, 3])))

# mirrored part mounts: fit the same bores again on the unified files
FITS = [
    ('link_ur', 'link_ur_front_chassis', (0, 1, 0), 30.7, (45, 60, 45), None),
    ('link_ur', 'link_ur_rear_axle', (0, 1, 0), 30.6, (45, 60, 45), None),
    ('link_lr', 'link_lr_front_chassis', (0, 1, 0), 28.6, (45, 60, 45), None),
    ('link_lr', 'link_lr_rear_axle', (0, 1, 0), 28.6, (45, 60, 45), None),
    ('shock', 'shock_upper_chassis', (0.94, 0.02, 0.34), 5.6, (75, 32, 32), None),
    ('shock', 'shock_lower_axle', (1, 0, 0), 13.4, (40, 32, 32), 45.0),
]
files = {}
for key in sorted({f[0] for f in FITS}):
    V, F, _ = load_stl(os.path.join(MIR, PARTS[key]))
    files[key] = mesh_faces(V, F.reshape(-1, 3))
for key, hid, d0, r0, pad, along in FITS:
    C, N = files[key]
    c = P[hid]
    f = fit_cylinder(C, N, c, np.asarray(d0, float), r0, r_tol=1.8, n_dot_max=0.42,
                     box=c, box_pad=np.asarray(pad, float), along_max=along)
    if f is None:
        print('  %-22s refit FAILED' % hid)
        continue
    dv = f['centre'] - c
    print('  %-22s refit %s  delta %s  |d|=%.2f mm  r=%.1f rms=%.2f n=%d'
          % (hid, np.round(f['centre'], 1), np.round(dv, 2), np.linalg.norm(dv),
             f['r'], f['rms'], f['n']))
print('\nchecked', os.path.join(OUT, 'hardpoints.json'))
