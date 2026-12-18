"""Wheel centre (hub axis) and the tie-rod inner/outer joints."""
import os
import sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'tools'))
import workspace  # noqa: E402
W = workspace.use(__file__)
from mesh import load
from bore import face_data, circle_fit_ls
from primitives import fit_cylinder, fit_sphere

np.set_printoptions(suppress=True)


def mirror(V):
    W = V.copy(); W[:, 1] *= -1
    return W


def wheel_axis():
    V, F = load('wheel')
    C = mirror(V)[F].astype(float).mean(1)          # mirrored to the LEFT (-Y)
    N = np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]])
    N = N / np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9)
    N = mirror(N) * -1                              # mirrored normals
    rho = np.hypot(C[:, 0] - 1.0, C[:, 2] - 28.75)
    print('wheel (mirrored) Y range %s' % np.round([C[:, 1].min(), C[:, 1].max()], 1))
    for r_hi in (30, 60, 90, 130):
        m = rho < r_hi
        if m.sum() < 50:
            continue
        print('  rho<%3d n=%6d  Y=[%7.1f %7.1f]' % (r_hi, m.sum(), C[m, 1].min(), C[m, 1].max()))
        # histogram of Y in that core
        ys = C[m, 1]
        h, ed = np.histogram(ys, bins=14)
        print('     Y hist', ' '.join('%d' % v for v in h), 'edges', np.round(ed[::2], 0))
    # the hub pilot bore: faces with rho<40 whose normal is ~perpendicular to Y
    e = np.array([0, 1, 0])
    m = (rho < 60) & (np.abs(N @ e) < 0.35)
    print('  pilot-wall faces: %d' % m.sum())
    if m.sum():
        ctr = np.array([1.0, np.median(C[m, 1]), 28.75])
        ft = fit_cylinder(C, N, ctr, e, 30, r_tol=2.0, n_dot_max=0.4,
                          box=ctr, box_pad=np.array([70, 60, 70]), along_max=90)
        if ft:
            print('  hub axis: c=%s d=%s r=%.2f n=%d rms=%.2f' % (
                np.round(ft['centre'], 1), np.round(ft['d'], 3), ft['r'], ft['n'], ft['rms']))
            return ft
    return None


def trod():
    C, N = face_data('trod_end')
    print('\n--- tie rod end')
    # outer ball: the housing sits outboard (Y ~ -760..-700), stud toward the knuckle
    for tag, ctr, half, r0 in (
            ('outer stud', (-146, -742, 62), (26, 26, 30), 9),
            ('outer body', (-146, -712, 52), (34, 30, 34), 26)):
        ft = fit_cylinder(C, N, np.asarray(ctr, float), (0, 1, 0), r0, r_tol=2.0,
                          n_dot_max=0.45, box=np.asarray(ctr, float),
                          box_pad=np.asarray(half, float), along_max=60)
        if ft:
            print('  %-11s c=%s d=%s r=%6.2f n=%5d rms=%.2f' % (
                tag, np.round(ft['centre'], 1), np.round(ft['d'], 3), ft['r'], ft['n'], ft['rms']))
    # barrel axis (already known) -> the inner joint lies on it
    ft = fit_cylinder(C, N, np.array([-143.0, -657.4, 41.6]), (0, 1, 0), 12.5, r_tol=2.0,
                      n_dot_max=0.45, box=np.array([-143.0, -650.0, 41.6]),
                      box_pad=np.array([30, 70, 30]), along_max=130)
    if ft:
        print('  %-11s c=%s d=%s r=%6.2f n=%5d rms=%.2f ext=%s' % (
            'barrel', np.round(ft['centre'], 1), np.round(ft['d'], 3), ft['r'], ft['n'],
            ft['rms'], np.round(ft['extent'], 1)))
    # sphere candidates along the barrel axis toward inboard
    for y0 in (-600, -610, -620, -632, -645, -660):
        s = fit_sphere(C, np.array([-143.0, y0, 43.0]), 20, tol=1.6,
                       box=np.array([-143.0, -625.0, 43.0]), box_pad=np.array([45, 60, 45]))
        if s and s['n'] > 200:
            print('  sphere seed Y=%5d -> c=%s r=%.2f n=%d rms=%.2f' % (
                y0, np.round(s['c'], 1), s['r'], s['n'], s['rms']))


if __name__ == '__main__':
    wheel_axis()
    trod()
