"""Colour-coded close-ups (normal axis) of the rear-susp mounting eyes."""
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
from bore import face_data  # noqa: E402

COL = np.array([[0.85, 0.15, 0.15], [0.10, 0.65, 0.20], [0.15, 0.30, 0.90]])
_cache = {}


def fd(k):
    if k not in _cache:
        _cache[k] = face_data(k)
    return _cache[k]


def detail(key, ctr, half, title, out, s=2.0):
    C, N = fd(key)
    ctr = np.asarray(ctr, float); half = np.asarray(half, float)
    m = np.all(np.abs(C - ctr) <= half, axis=1)
    P, M = C[m], N[m]
    dom = np.argmax(np.abs(M), axis=1)
    col = COL[dom]
    f = plt.figure(figsize=(12, 11))
    for j, (px, py, nm) in enumerate([(0, 1, 'X-Y top (X right, Y up)'), (0, 2, 'X-Z side'),
                                      (1, 2, 'Y-Z rear')]):
        a = f.add_subplot(2, 2, j + 1)
        a.scatter(P[:, px], P[:, py], s=s, c=col)
        a.set_aspect('equal'); a.set_title(f'{title}\n{nm}'); a.grid(alpha=.3)
        a.set_xlabel('XYZ'[px]); a.set_ylabel('XYZ'[py])
    a = f.add_subplot(2, 2, 4, projection='3d')
    a.scatter(P[:, 0], P[:, 1], P[:, 2], s=s, c=col)
    a.set_title('3D  (red=|N.x| big, green=|N.y|, blue=|N.z|)')
    a.set_xlabel('X'); a.set_ylabel('Y'); a.set_zlabel('Z')
    f.tight_layout()
    f.savefig(W.png_file(out, 'study'), dpi=90)
    plt.close(f)
    print('%-24s n=%6d bounds %s .. %s' % (title, len(P), np.round(P.min(0), 1), np.round(P.max(0), 1)))


if __name__ == '__main__':
    detail('shock', (2513, 566, 283), (65, 62, 55), 'shock upper eye', 'd_shock_top.png')
    detail('shock', (2680, 644, -155), (45, 42, 45), 'shock lower eye', 'd_shock_bot.png')
    detail('panhard', (2909, 554, 40), (32, 34, 30), 'panhard right eye', 'd_panhard_r.png')
    detail('panhard', (2905, -485, 34), (32, 34, 30), 'panhard left eye', 'd_panhard_l.png')
