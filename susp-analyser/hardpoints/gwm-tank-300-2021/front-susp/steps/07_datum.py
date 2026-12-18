"""Fit the chassis datum: mirror-symmetry plane + longitudinal axis."""
import os, sys
import numpy as np
from scipy.spatial import cKDTree
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'tools'))
import workspace  # noqa: E402
W = workspace.use(__file__)
from mesh import sample, load

rng = np.random.RandomState(0)

P = sample('chassis', 400000).astype(np.float64)
print('chassis samples', P.shape)
mu = P.mean(0)
C = np.cov((P - mu).T)
w, v = np.linalg.eigh(C)
o = np.argsort(w)[::-1]
w, v = w[o], v[:, o]
print('PCA variances', np.round(w, 1))
print('PCA axes (cols):\n', np.round(v, 5))

# The frame rails dominate: longest variance = X (longitudinal).
# Build a local frame from PCA then refine mirror symmetry.
ex, ey, ez = v[:, 0], v[:, 1], v[:, 2]
def sign(a, ref): return a * np.sign(np.dot(a, ref))
ex = sign(ex, [1, 0, 0]); ey = sign(ey, [0, 1, 0]); ez = sign(ez, [0, 0, 1])
R = np.stack([ex, ey, ez])          # rows = new basis expressed in scan coords
print('\nscan->datum rotation (deg):\n', np.round(np.degrees(np.arccos(np.clip(R, -1, 1))), 3))

Q = (P - mu) @ R.T
tree = cKDTree(Q)


def sym_cost(c, ang_xz=0.0, ang_yz=0.0):
    """Mean NN distance between the cloud and its mirror image about Y=c."""
    a, b = np.radians(ang_xz), np.radians(ang_yz)
    Rx = np.array([[1, 0, 0], [0, np.cos(a), -np.sin(a)], [0, np.sin(a), np.cos(a)]])
    Rz = np.array([[np.cos(b), -np.sin(b), 0], [np.sin(b), np.cos(b), 0], [0, 0, 1]])
    M = Q @ Rx.T @ Rz.T
    M = M.copy()
    M[:, 1] = 2 * c - M[:, 1]
    d, _ = tree.query(M, k=1, distance_upper_bound=25.0)
    return np.nanmean(np.where(np.isinf(d), 25.0, d))


sub = Q[rng.choice(len(Q), 60000, replace=False)]
tree = cKDTree(sub)
Qs = Q[rng.choice(len(Q), 60000, replace=False)] if False else sub

best = None
for c in np.arange(-6, 6.01, 1.0):
    cost = sym_cost(c)
    print('  c=%+5.1f  cost=%.3f' % (c, cost))
    if best is None or cost < best[1]:
        best = (c, cost)
print('\nbest lateral offset', best)
