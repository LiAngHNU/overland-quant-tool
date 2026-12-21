"""Zoomed face-cloud views of a part region in the rear-susp workspace."""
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


def zoom(key, ctr, half, title, out):
    C, N = face_data(key)
    ctr = np.asarray(ctr, float); half = np.asarray(half, float)
    m = np.all(np.abs(C - ctr) <= half, axis=1)
    P = C[m]; M = N[m]
    f = plt.figure(figsize=(11, 10))
    for j, (px, py, nm) in enumerate([(0, 1, 'X-Y top'), (0, 2, 'X-Z side'), (1, 2, 'Y-Z rear')]):
        a = f.add_subplot(2, 2, j + 1)
        a.scatter(P[:, px], P[:, py], s=4, c=np.abs(M[:, 2]))
        a.set_aspect('equal'); a.set_title(f'{title}\n{nm}'); a.grid(alpha=.3)
    a = f.add_subplot(2, 2, 4, projection='3d')
    a.scatter(P[:, 0], P[:, 1], P[:, 2], s=4, c=np.abs(M[:, 2]))
    a.set_title(f'{title} 3D')
    f.tight_layout()
    f.savefig(W.png_file(out, 'study'), dpi=90)
    plt.close(f)
    print('%-28s faces=%6d  mean=%s' % (title, m.sum(), np.round(P.mean(0), 1) if len(P) else None))


if __name__ == '__main__':
    zoom('link_ll', (2130, -562, -57), (55, 55, 55), 'link_ll front eye', 'z_link_ll_f.png')
    zoom('link_ll', (2790, -560, -92), (55, 55, 55), 'link_ll rear eye', 'z_link_ll_r.png')
    zoom('link_ul', (2505, -336, 139), (55, 60, 55), 'link_ul front eye', 'z_link_ul_f.png')
    zoom('link_ul', (2805, -243, 156), (55, 60, 55), 'link_ul rear eye', 'z_link_ul_r.png')
    zoom('panhard', (2904, -480, 34), (45, 60, 45), 'panhard left eye', 'z_panhard_l.png')
    zoom('panhard', (2909, 548, 40), (45, 60, 45), 'panhard right eye', 'z_panhard_r.png')
    zoom('shock', (2684, 645, -155), (55, 55, 55), 'shock lower eye', 'z_shock_bot.png')
    zoom('shock', (2518, 566, 285), (65, 65, 55), 'shock upper eye', 'z_shock_top.png')
