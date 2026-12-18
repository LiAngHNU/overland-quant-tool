"""Probe a mounting eye: try candidate bore axes and report the best cylinder fit."""
import os, sys
import numpy as np
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from mpl_toolkits.mplot3d import Axes3D  # noqa
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'tools'))
import workspace  # noqa: E402
W = workspace.use(__file__)
from mesh import load, normals  # noqa: E402
from primitives import fit_cylinder, cyl_surface, _unit  # noqa: E402


def region(key, ctr, half):
    V, F = load(key)
    N, ln, ok = normals(key)
    C = V[F].astype(np.float64).mean(1)
    m = ok & np.all(np.abs(C - np.asarray(ctr)) < np.asarray(half), axis=1)
    return C[m], N[m]


def axis_candidates(C, N):
    cands = [np.array(v, float) for v in
             ([1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 0], [1, 0, 1], [0, 1, 1],
              [1, -1, 0], [1, 0, -1], [0, 1, -1])]
    Cn = np.cov(N.T)
    w, v = np.linalg.eigh(Cn)
    cands.append(v[:, np.argmin(w)])          # pole of the normal great circle
    cands.append(v[:, np.argmax(w)])
    return cands


def probe(key, name, ctr, half, radii=(8, 12, 16, 20, 25, 30), show_top=4, save=None):
    C, N = region(key, ctr, half)
    res = []
    for d0 in axis_candidates(C, N):
        for s in (1, -1):
            d = _unit(d0) * s
            for r0 in radii:
                ft = fit_cylinder(C, N, np.asarray(ctr, float), d, r0,
                                  along_max=max(2 * r0, 40) + 20)
                if ft is None:
                    continue
                # reject fits that just grabbed a flat face (huge radius, few faces)
                if ft['n'] < 60 or ft['r'] > 60 or ft['r'] < 3:
                    continue
                score = ft['n'] / (1.0 + 8.0 * ft['rms'])
                res.append((score, ft))
    res.sort(key=lambda x: -x[0])
    print(f'--- {key} / {name}  (region faces={len(C)}) ---')
    seen = []
    out = []
    for sc, ft in res:
        d = ft['d'] * (1 if ft['d'][np.argmax(np.abs(ft['d']))] > 0 else -1)
        if any(np.dot(d, s['d']) > 0.995 and abs(ft['r'] - s['r']) < 2 for s in out):
            continue
        out.append(ft)
        print('  n=%5d r=%6.2f rms=%6.3f centre=%s dir=%s ext=%s' % (
            ft['n'], ft['r'], ft['rms'], np.round(ft['centre'], 1), np.round(d, 3),
            np.round(ft['extent'], 1)))
        if len(out) >= show_top:
            break
    if save and out:
        f = plt.figure(figsize=(6, 6))
        a = f.add_subplot(111, projection='3d')
        a.scatter(C[:, 0], C[:, 1], C[:, 2], s=1, c='0.8')
        col = ['r', 'b', 'g', 'm']
        for i, ft in enumerate(out[:4]):
            S = cyl_surface(ft)
            a.scatter(S[:, 0], S[:, 1], S[:, 2], s=2, c=col[i], label='r=%.1f rms=%.2f' % (ft['r'], ft['rms']))
            a.plot([ft['a'][0] - 60 * ft['d'][0], ft['a'][0] + 60 * ft['d'][0]],
                   [ft['a'][1] - 60 * ft['d'][1], ft['a'][1] + 60 * ft['d'][1]],
                   [ft['a'][2] - 60 * ft['d'][2], ft['a'][2] + 60 * ft['d'][2]], col[i])
        a.legend(fontsize=7); a.set_title(f'{key} {name}')
        f.tight_layout(); f.savefig(W.png_file(save, 'study'), dpi=95); plt.close(f)
    return out


if __name__ == '__main__':
    probe('uca', 'front eye', (-155, -425, 448), (40, 40, 40), save='probe_uca_front.png')
    probe('uca', 'rear eye', (85, -421, 400), (40, 40, 40), save='probe_uca_rear.png')
