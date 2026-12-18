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


def zoom(key, ctr, half, title, out, n=6):
    V, F = load(key)
    nrm, ln, ok = normals(key)
    cen = V[F].mean(1)
    box = np.all(np.abs(cen - np.asarray(ctr)) < np.asarray(half), axis=1)
    m = box & ok
    P = cen[m]
    N = nrm[m]
    rad = np.linalg.norm(P - np.asarray(ctr), axis=1)
    f = plt.figure(figsize=(5 * n / 3 * 2, 5 * n / 3))
    for j, (px, py, nm) in enumerate([(0, 1, 'X-Y top'), (0, 2, 'X-Z side'), (1, 2, 'Y-Z front')]):
        a = f.add_subplot(1, n, j + 1)
        a.scatter(P[:, px], P[:, py], s=2, c=np.abs(N[:, 2]))
        a.set_aspect('equal'); a.set_title(f'{title}\n{nm} (colour=|Nz|)'); a.grid(alpha=.3)
    a = f.add_subplot(1, n, 4, projection='3d')
    a.scatter(P[:, 0], P[:, 1], P[:, 2], s=2, c=np.abs(N[:, 2]))
    a.set_title(f'{title} 3D')
    f.tight_layout()
    f.savefig(W.png_file(out, 'study'), dpi=95)
    plt.close(f)
    print(f'{title}: faces={m.sum()} centroid={np.round(P.mean(0),1)} '
          f'|N| axis means X=%.2f Y=%.2f Z=%.2f' % tuple(N.mean(0)))


if __name__ == '__main__':
    zoom('uca', (-140, -425, 450), (70, 70, 70), 'UCA front eye', 'z_uca_front.png')
    zoom('uca', (80, -425, 405), (70, 70, 70), 'UCA rear eye', 'z_uca_rear.png')
    zoom('lca', (-230, -330, -80), (70, 70, 70), 'LCA front eye', 'z_lca_front.png')
    zoom('lca', (230, -330, -80), (70, 70, 70), 'LCA rear eye', 'z_lca_rear.png')
    zoom('shock', (-40, -495, 480), (60, 60, 60), 'Shock top eye', 'z_shock_top.png')
    zoom('shock', (-50, -525, -25), (60, 60, 60), 'Shock bottom eye', 'z_shock_bot.png')
