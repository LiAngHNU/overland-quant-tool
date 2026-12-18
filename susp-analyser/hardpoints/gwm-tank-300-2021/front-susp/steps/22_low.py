"""Pin down the lower kingpin eye: scan candidate bore axes around the eye."""
import os
import sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'tools'))
import workspace  # noqa: E402
W = workspace.use(__file__)
from bore import face_data, ring_bore
from primitives import fit_cylinder, _unit

np.set_printoptions(suppress=True)
C, N = face_data('knuckle')

ctr = np.array([-5.0, -727.0, -120.0])
half = np.array([55.0, 55.0, 45.0])
m = np.all(np.abs(C - ctr) <= half, axis=1)
print('faces in box: %d' % m.sum())
P = C[m]
print('bbox', np.round(P.min(0), 1), np.round(P.max(0), 1))

for ax in (2, 1, 0):
    rb = ring_bore(C, N, ax, ctr, half, r_lo=8, r_hi=55, n_dot_max=0.5, inlier_tol=1.4)
    if rb is None:
        print(' axis %d: none' % ax); continue
    print(' axis %d ring: c=%s r=%.2f n=%d ext=%s' % (
        ax, np.round(rb['centre'], 1), rb['r'], rb['n'], np.round(rb['extent'], 1)))
    ft = fit_cylinder(C, N, rb['centre'], rb['axis'], rb['r'], r_tol=3.5,
                      n_dot_max=0.5, along_max=50)
    if ft:
        d = ft['d']
        print('   3D: c=%s d=%s r=%.2f n=%d rms=%.3f ext=%s  SAI=%.2f caster=%.2f' % (
            np.round(ft['centre'], 1), np.round(d, 3), ft['r'], ft['n'], ft['rms'],
            np.round(ft['extent'], 1),
            np.degrees(np.arctan2(abs(d[1]), abs(d[2]))),
            np.degrees(np.arctan2(d[0], abs(d[2])))))

print()
print('--- concentric circles down Z through the lower eye')
from bore import circle_fit_ls
e = np.array([0, 0, 1.0])
wall = m & (np.abs(N @ e) < 0.5)
perp = [0, 1]
Q = C[wall][:, perp]
A = C[wall][:, 2]
live = np.ones(len(Q), bool)
rng = np.random.RandomState(3)
for k in range(8):
    idx = np.where(live)[0]
    if len(idx) < 100:
        break
    best = None
    for _ in range(600):
        tri = rng.choice(idx, 3, replace=False)
        cx, cy, r = circle_fit_ls(Q[tri])
        if not (8 < r < 55):
            continue
        d = np.abs(np.hypot(Q[idx, 0] - cx, Q[idx, 1] - cy) - r)
        cnt = int((d < 1.3).sum())
        if best is None or cnt > best[0]:
            best = (cnt, cx, cy, r)
    cnt, cx, cy, r = best
    d = np.abs(np.hypot(Q[idx, 0] - cx, Q[idx, 1] - cy) - r)
    sub = idx[d < 1.3]
    print('  r=%6.2f n=%5d  centre=(%7.1f,%7.1f)  Z=[%7.1f %7.1f]' % (
        r, len(sub), cx, cy, A[sub].min(), A[sub].max()))
    live[sub] = False
