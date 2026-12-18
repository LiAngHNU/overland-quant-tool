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
from mesh import load, sample, PARTS  # noqa: E402

keys = sys.argv[1:] or list(PARTS)
for k in keys:
    V, F = load(k)
    P = sample(k, 80000)
    f = plt.figure(figsize=(18, 5))
    for j, (px, py, nm) in enumerate([(0, 1, 'X long / Y lat  (top view)'),
                                      (0, 2, 'X long / Z vert (side view)'),
                                      (1, 2, 'Y lat / Z vert  (front view)')]):
        a = f.add_subplot(1, 4, j + 1)
        a.scatter(P[:, px], P[:, py], s=0.7, c='k', rasterized=True)
        a.set_aspect('equal'); a.set_title(f'{k} {nm}'); a.grid(alpha=.4)
    a = f.add_subplot(1, 4, 4, projection='3d')
    a.scatter(P[:, 0], P[:, 1], P[:, 2], s=0.7, c='k', rasterized=True)
    a.set_title(f'{k} 3D  (X long, Y lat, Z vert)')
    f.tight_layout()
    f.savefig(W.png_file(f'p_{k}.png', 'views'), dpi=85)
    plt.close(f)
    print(k, 'V=%d F=%d' % (len(V), len(F)))
