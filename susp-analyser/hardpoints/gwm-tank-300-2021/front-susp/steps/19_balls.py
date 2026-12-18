"""Ball-joint centres straight off the control-arm studs.

The stud ball is a clean sphere on the arm casting, which the knuckle's exterior
does not offer, so Hough-search the outboard end of each arm for it and take the
kingpin axis as the line between the two centres.
"""
import os
import sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'tools'))
import workspace  # noqa: E402
W = workspace.use(__file__)
from bore import face_data
from primitives import fit_sphere, _unit

np.set_printoptions(suppress=True)


def hough_sphere(P, box, r_lo=12, r_hi=34, r_step=1.0, cell=6.0, tol=1.6, top=6, k=90):
    """Grid search for sphere centres; a true centre has k neighbours on one shell."""
    from scipy.spatial import cKDTree
    lo, hi = np.asarray(box[0], float), np.asarray(box[1], float)
    m = np.all((P >= lo) & (P <= hi), axis=1)
    Q = P[m]
    if len(Q) < 200:
        return []
    rng = np.random.RandomState(0)
    S = Q[rng.choice(len(Q), min(len(Q), 20000), replace=False)]
    tree = cKDTree(S)
    gx = np.arange(lo[0], hi[0] + cell, cell)
    gy = np.arange(lo[1], hi[1] + cell, cell)
    gz = np.arange(lo[2], hi[2] + cell, cell)
    G = np.stack(np.meshgrid(gx, gy, gz, indexing='ij'), -1).reshape(-1, 3)
    D, _ = tree.query(G, k=min(k, len(S)))
    radii = np.arange(r_lo, r_hi + 1e-9, r_step)
    scores = np.stack([np.abs(D - r).min(1) < tol for r in radii]).sum(0).T  # |G| x |R|
    flat = scores.ravel()
    order = np.argsort(-flat)
    out, taken = [], []
    for o in order[:6000]:
        gi, ri = divmod(int(o), len(radii))
        c, r = G[gi], radii[ri]
        if any(np.linalg.norm(c - t) < 3 * r for t in taken):
            continue
        s = fit_sphere(Q, c, r, tol=1.4)
        if s is None or s['n'] < 200:
            continue
        s['seed_n'] = int(flat[o])
        out.append(s)
        taken.append(c)
        if len(out) >= top:
            break
    return out


def study(key, label, box, full_box=None):
    C, N = face_data(key)
    hits = hough_sphere(C, box)
    print('=== %s / %s  (search box %s .. %s)' % (key, label, np.round(box[0], 0), np.round(box[1], 0)))
    res = []
    for s in sorted(hits, key=lambda s: -s['n'])[:4]:
        refit = fit_sphere(C, s['c'], s['r'], tol=1.4,
                           box=(np.asarray(full_box[0]) + np.asarray(full_box[1])) / 2,
                           box_pad=(np.asarray(full_box[1]) - np.asarray(full_box[0])) / 2) if full_box else None
        use = refit if refit and refit['n'] > s['n'] else s
        print('    c=%s r=%6.2f n=%5d rms=%.2f' % (np.round(use['c'], 1), use['r'], use['n'], use['rms']))
        res.append(use)
    return res


if __name__ == '__main__':
    U = study('uca', 'outer end', ((-120, -700, 320), (60, -560, 470)),
              ((-120, -700, 320), (60, -560, 470)))
    L = study('lca', 'outer end', ((-290, -790, -170), (-140, -660, -20)),
              ((-290, -790, -170), (-140, -660, -20)))
    if U and L:
        u, l = U[0], L[0]
        d = _unit(u['c'] - l['c'])
        print('\nkingpin dir (lower->upper) %s  length=%.1f mm' % (np.round(d, 4), np.linalg.norm(u['c'] - l['c'])))
        print('SAI    = %.2f deg  (target 12.3)' % np.degrees(np.arctan2(abs(d[1]), abs(d[2]))))
        print('caster = %.2f deg  (target 4.0)' % np.degrees(np.arctan2(d[0], abs(d[2]))))
