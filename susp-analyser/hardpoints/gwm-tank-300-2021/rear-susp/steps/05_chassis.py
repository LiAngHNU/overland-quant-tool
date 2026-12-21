"""Crop the chassis scan to the rear-susp region (cached in %TEMP%) and inspect brackets."""
import os, sys, tempfile, time
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'tools'))
import workspace  # noqa: E402
W = workspace.use(__file__)
from stlutil import load_stl  # noqa: E402
from primitives import fit_cylinder  # noqa: E402

np.set_printoptions(suppress=True, precision=2)
CACHE = os.path.join(tempfile.gettempdir(), 'tank300_rear_chassis.npz')
BOX = ((2000.0, -960.0, -300.0), (3020.0, 960.0, 460.0))


def chassis_crop():
    if os.path.exists(CACHE):
        d = np.load(CACHE)
        return d['C'], d['N']
    t0 = time.time()
    V, F, _ = load_stl(os.path.join(W.ref, '悬架_底盘_安装基准.stl'))
    t = V[F].reshape(-1, 3, 3)
    del V, F
    c = t.mean(1)
    lo, hi = np.asarray(BOX[0]), np.asarray(BOX[1])
    m = np.all((c >= lo) & (c <= hi), axis=1)
    t = t[m]; c = c[m]
    n = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
    ln = np.linalg.norm(n, axis=1)
    ok = ln > 1e-9
    n = n[ok] / ln[ok][:, None]
    c = c[ok]
    print('chassis crop: %d faces in %.1fs' % (len(c), time.time() - t0))
    np.savez(CACHE, C=c.astype(np.float32), N=n.astype(np.float32))
    return c, n


if __name__ == '__main__':
    C, N = chassis_crop()
    print('bounds', np.round(C.min(0), 1), np.round(C.max(0), 1))
    # bracket regions: count faces around each chassis-side mount
    for name, c in [('shock_top', (2520, 566, 285)), ('panhard_r', (2909, 554, 40)),
                    ('ul_front_L', (2507, -338, 138)), ('ul_front_R', (2508, 332, 138)),
                    ('ll_front_L', (2125, -560, -57)), ('ll_front_R', (2126, 557, -57))]:
        c = np.asarray(c, float)
        m = np.all(np.abs(C - c) < 55, axis=1)
        P = C[m]
        if not len(P):
            print('%-12s no chassis faces within 55mm' % name); continue
        d = np.linalg.norm(P - c, axis=1)
        print('%-12s n=%5d  dist min %.1f  p10 %.1f  bounds %s .. %s' % (
            name, m.sum(), d.min(), np.percentile(d, 10), np.round(P.min(0), 1), np.round(P.max(0), 1)))
