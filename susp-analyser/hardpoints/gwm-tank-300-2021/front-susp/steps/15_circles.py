"""Enumerate every circle visible down a candidate bore axis.

ring_bore only returns the dominant annulus; an eye shows several (outer boss,
bushing, through-bore), so peel circles off one at a time.
"""
import os
import sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'tools'))
import workspace  # noqa: E402
W = workspace.use(__file__)
from bore import face_data, circle_fit_ls  # noqa: E402


def circles(key, label, ctr, half, axis, r_lo=3, r_hi=60, n_dot_max=0.35,
            tol=1.2, iters=6, seed=0, min_n=120):
    C, N = face_data(key)
    e = np.zeros(3); e[axis] = 1.0
    ctr = np.asarray(ctr, float); half = np.asarray(half, float)
    inbox = np.all(np.abs(C - ctr) <= half, axis=1)
    wall = inbox & (np.abs(N @ e) < n_dot_max)
    perp = [i for i in range(3) if i != axis]
    Q = C[wall][:, perp]
    along_all = C[wall][:, axis]
    live = np.ones(len(Q), bool)
    rng = np.random.RandomState(seed)
    print('--- %s / %s  axis=%d  wall faces=%d' % (key, label, axis, len(Q)))
    found = []
    for k in range(iters):
        idx = np.where(live)[0]
        if len(idx) < min_n:
            break
        best = None
        for _ in range(300):
            tri = rng.choice(idx, 3, replace=False)
            cx, cy, r = circle_fit_ls(Q[tri])
            if not (r_lo < r < r_hi):
                continue
            d = np.abs(np.hypot(Q[idx, 0] - cx, Q[idx, 1] - cy) - r)
            cnt = int((d < tol).sum())
            if best is None or cnt > best[0]:
                best = (cnt, cx, cy, r)
        if best is None or best[0] < min_n:
            break
        cnt, cx, cy, r = best
        d = np.abs(np.hypot(Q[idx, 0] - cx, Q[idx, 1] - cy) - r)
        inl = d < tol
        sub = idx[inl]
        a = along_all[sub]
        # 3D refine of this circle's axis line
        c3 = ctr.copy(); c3[perp[0]] = cx; c3[perp[1]] = cy
        rms = float(np.sqrt(np.mean(d[inl] ** 2)))
        print('   #%d r=%6.2f  n=%5d (%4.1f%%)  centre(YZ-ish)=%s  along=[%7.1f %7.1f] w=%5.1f rms=%.2f'
              % (k + 1, r, len(sub), 100 * len(sub) / len(Q),
                 np.round([cx, cy], 1), a.min(), a.max(), a.max() - a.min(), rms))
        found.append(dict(r=r, n=len(sub), c=c3, t0=a.min(), t1=a.max(), rms=rms))
        live[sub] = False
    return found


if __name__ == '__main__':
    for ax in (0, 1, 2):
        circles('shock', 'bottom eyelet', (-45, -545, -25), (30, 40, 40), ax)
    print()
    for ax in (0, 1, 2):
        circles('shock', 'top eyelet', (-26, -490, 470), (25, 35, 35), ax)
