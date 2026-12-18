"""Finish the last three hard points: rod-end ball, inner tie rod joint, wheel centre."""
import os
import sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'tools'))
import workspace  # noqa: E402
W = workspace.use(__file__)
from mesh import load
from bore import face_data
from primitives import fit_cylinder, fit_sphere, _unit

np.set_printoptions(suppress=True)


def show(tag, ft):
    if ft is None:
        print('  %-18s: fail' % tag); return
    print('  %-18s c=%s d=%s r=%6.2f n=%5d rms=%.2f ext=%s' % (
        tag, np.round(ft['centre'], 1), np.round(ft['d'], 3), ft['r'], ft['n'], ft['rms'],
        np.round(ft['extent'], 1)))


def cyl(C, N, ctr, half, d0, r0, along_max=None, r_tol=1.8, nd=0.42):
    return fit_cylinder(C, N, np.asarray(ctr, float), np.asarray(d0, float), r0,
                        r_tol=r_tol, n_dot_max=nd, box=np.asarray(ctr, float),
                        box_pad=np.asarray(half, float), along_max=along_max)


def intersect(f1, f2):
    p1, d1, p2, d2 = f1['a'], f1['d'], f2['a'], f2['d']
    w = p1 - p2
    b = float(np.dot(d1, d2))
    A = np.array([[1.0, -b], [b, -1.0]])
    if abs(np.linalg.det(A)) < 1e-4:
        return None, None
    t1, t2 = np.linalg.solve(A, -np.array([np.dot(d1, w), np.dot(d2, w)]))
    q1, q2 = p1 + t1 * d1, p2 + t2 * d2
    return 0.5 * (q1 + q2), float(np.linalg.norm(q1 - q2))


print('=== tie rod end (stud up, housing axis along the rod)')
C, N = face_data('trod_end')
stud = cyl(C, N, (-148, -742, 85), (24, 24, 32), (0, 0, 1), 10, along_max=60)
show('stud (Z-ish)', stud)
hous = cyl(C, N, (-146, -742, 45), (26, 30, 26), (0, 1, 0), 24, along_max=55)
show('housing (Y-ish)', hous)
p, gap = intersect(stud, hous) if (stud and hous) else (None, None)
print('  rod-end ball centre   %s  gap=%s' % (np.round(p, 1) if p is not None else None,
                                              None if gap is None else round(gap, 1)))

print('\n=== inner tie rod on the rack')
C2, N2 = face_data('gearbox')
for y0 in range(-560, -160, 40):
    m = (C2[:, 1] > y0) & (C2[:, 1] <= y0 + 40) & (C2[:, 0] < -60) & (C2[:, 2] > -20)
    if m.sum() < 40:
        continue
    P = C2[m]
    print('  Y[%5d..%5d] n=%5d X=[%7.1f %7.1f] Z=[%7.1f %7.1f]' % (
        y0, y0 + 40, m.sum(), P[:, 0].min(), P[:, 0].max(), P[:, 2].min(), P[:, 2].max()))

print('\n=== wheel hub axis (mirrored to -Y)')
V, F = load('wheel')
Vm = V.copy(); Vm[:, 1] *= -1
Cw = Vm[F].astype(float).mean(1)
tri = np.cross(Vm[F[:, 1]] - Vm[F[:, 0]], Vm[F[:, 2]] - Vm[F[:, 0]])
ln = np.linalg.norm(tri, axis=1)
ok = ln > 1e-9
Nw = tri[ok] / ln[ok][:, None]
Cw = Cw[ok]
rho = np.hypot(Cw[:, 0] - 1.0, Cw[:, 2] - 28.75)
for r_hi, yband in ((45, (-900, -835)), (75, (-915, -835))):
    m = (rho < r_hi) & (Cw[:, 1] > yband[0]) & (Cw[:, 1] < yband[1])
    if m.sum() < 40:
        continue
    ctr = np.array([1.0, np.median(Cw[m, 1]), 28.75])
    show('rho<%d Y%d..%d' % (r_hi, *yband), cyl(Cw, Nw, ctr, (60, 45, 60), (0, 1, 0), 25, along_max=90))
s = fit_sphere(Cw, np.array([1.0, -865.0, 28.75]), 60, tol=2.0,
               box=np.array([1.0, -870.0, 28.75]), box_pad=np.array([90, 60, 90]))
if s:
    print('  wheel dish sphere    c=%s r=%.1f n=%d rms=%.2f' % (np.round(s['c'], 1), s['r'], s['n'], s['rms']))
