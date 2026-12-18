import os, sys
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'tools'))
import workspace  # noqa: E402
W = workspace.use(__file__)
from mesh import load
from bore import face_data, circle_fit_ls
from primitives import fit_sphere

np.set_printoptions(suppress=True)
C, N = face_data('knuckle')
m = C[:, 2] < -60
P = C[m]
print('knuckle below Z=-60: n=%d bbox %s .. %s' % (len(P), np.round(P.min(0), 1), np.round(P.max(0), 1)))
for z0 in np.arange(-150, -55, 10):
    s = (P[:, 2] >= z0) & (P[:, 2] < z0 + 10)
    if s.sum() < 30: continue
    Q = P[s]
    print('  Z[%6.1f] n=%5d X=[%7.1f %7.1f] Y=[%7.1f %7.1f]' % (z0, s.sum(), Q[:,0].min(), Q[:,0].max(), Q[:,1].min(), Q[:,1].max()))
print()
# normal histogram of the lower region -> bore direction
sel = C[:, 2] < -70
M = N[sel].copy()
i = np.argmax(np.abs(M), 1)
f = np.array([M[k, i[k]] < 0 for k in range(len(M))])
M[f] *= -1
for d, nm in [('X', np.array([1.,0,0])), ('Y', np.array([0,1.,0])), ('Z', np.array([0,0,1.]))]:
    print('  faces with |N.%s|>0.9: %d' % (d, int((np.abs(M @ nm) > 0.9).sum())))
print()
# sphere scan
S = C[np.random.RandomState(0).choice(len(C), 40000, replace=False)]
best = []
for cz in np.arange(-150, -80, 5):
    for cx in np.arange(-120, 20, 10):
        for cy in np.arange(-790, -680, 10):
            c = np.array([cx, cy, cz])
            if not np.all(np.abs(c - np.array([-60, -740, -115])) < np.array([90, 70, 60])):
                continue
            dd = np.linalg.norm(S - c, axis=1)
            for r in (18, 22, 26, 30, 34):
                inl = int((np.abs(dd - r) < 1.6).sum())
                best.append((inl, r, c.copy()))
best.sort(key=lambda t: -t[0])
seen = []
for inl, r, c in best:
    if any(np.linalg.norm(c - s) < 25 for s in seen): continue
    seen.append(c)
    s = fit_sphere(C, c, r, tol=1.8)
    if s and s['n'] > 300:
        print('  cand n0=%5d -> fit c=%s r=%.2f n=%d rms=%.2f' % (inl, np.round(s['c'],1), s['r'], s['n'], s['rms']))
    if len(seen) > 12: break
