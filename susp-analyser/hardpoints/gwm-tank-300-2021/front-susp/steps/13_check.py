"""Visual check: colour the ring-inlier faces of a candidate bore axis."""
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
from bore import face_data, ring_bore  # noqa: E402


def check(key, label, ctr, half, axes=(0, 1, 2), out=None):
    C, N = face_data(key)
    fig = plt.figure(figsize=(6 * len(axes), 6))
    for i, ax in enumerate(axes):
        rb = ring_bore(C, N, ax, ctr, half)
        axp = fig.add_subplot(1, len(axes), i + 1, projection='3d')
        if rb is None:
            axp.set_title(f'{label} axis{ax}: none'); continue
        sel = rb['pts']
        axp.scatter(C[:, 0], C[:, 1], C[:, 2], s=0.5, c='0.88')
        axp.scatter(sel[:, 0], sel[:, 1], sel[:, 2], s=1.5, c='r')
        a = rb['centre']
        e = np.zeros(3); e[ax] = 1
        t0, t1 = rb['extent']
        axp.plot([a[0] - 40 * e[0], a[0] + (t1 + 20) * e[0]],
                 [a[1] - 40 * e[1], a[1] + (t1 + 20) * e[1]],
                 [a[2] - 40 * e[2], a[2] + (t1 + 20) * e[2]], 'b-', lw=2)
        axp.set_title('%s axis%d r=%.1f n=%d' % (label, ax, rb['r'], rb['n']))
        print('%s axis%d: centre=%s r=%.2f n=%d ext=%s' % (label, ax, np.round(a, 1),
              rb['r'], rb['n'], np.round(rb['extent'], 1)))
    fig.tight_layout()
    out = out or f'chk_{key}_{label.replace(" ", "_")}.png'
    fig.savefig(W.png_file(out, 'study'), dpi=85)
    plt.close(fig)


if __name__ == '__main__':
    check('shock', 'bot', (-45, -540, -25), (55, 60, 55), out='chk_shock_bot.png')
    check('shock', 'top', (-36, -494, 470), (45, 55, 45), out='chk_shock_top.png')
