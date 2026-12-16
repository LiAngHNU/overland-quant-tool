"""Bilateral-grid decimation for the scan meshes, with a surface-deviation check.

No trimesh / open3d / Blender in this environment, so the whole pipeline is numpy.

The scan meshes are 200k-730k triangles each. A phone has to redraw them every frame
under a translucent painter's sort, so the budget is a few thousand triangles per part.
Plain vertex clustering would eat the thin castings and the mounting bores, so instead
each grid cell is replaced by its own best-fit plane and the vertices are pushed out to
+-half the cell's thickness along that plane's normal. Thin walls keep their thickness
and their outline; only the in-plane resolution drops.

The deviation is measured both ways (original -> simplified and simplified -> original)
so a decimation cannot hide a missing chunk or invent a flap.
"""
import numpy as np
from scipy.spatial import cKDTree


def cluster_ids(V, h, origin=None):
    """Integer grid cell id per vertex for a grid of edge length h."""
    if origin is None:
        origin = V.min(0)
    g = np.floor((V - origin) / h).astype(np.int64)
    g -= g.min(0)
    dims = g.max(0) + 1
    lin = (g[:, 0] * dims[1] + g[:, 1]) * dims[2] + g[:, 2]
    _, inv = np.unique(lin, return_inverse=True)
    return inv.astype(np.int64), int(inv.max() + 1)


def cluster_frames(V, inv, k):
    """Per-cluster mean, unit covariance eigenvectors and thickness along the flat axis."""
    cnt = np.bincount(inv, minlength=k).astype(float)
    safe = np.maximum(cnt, 1.0)
    mu = np.stack([np.bincount(inv, weights=V[:, i], minlength=k) / safe for i in range(3)], 1)
    M = np.empty((k, 3, 3))
    for i in range(3):
        for j in range(i, 3):
            M[:, i, j] = M[:, j, i] = np.bincount(inv, weights=V[:, i] * V[:, j], minlength=k) / safe
    cov = M - np.einsum('ki,kj->kij', mu, mu)
    val, vec = np.linalg.eigh(cov)                    # ascending
    return mu, vec, val, cnt                          # vec[..., 0] is the flat-axis normal


def bilateral_grid(V, F, h, origin=None, min_faces=1):
    """Snap every vertex onto its cluster plane, pushed out to the cluster's half-thickness."""
    V = np.asarray(V, float)
    inv, k = cluster_ids(V, h, origin)
    mu, vec, val, cnt = cluster_frames(V, inv, k)
    n = vec[:, :, 0]                                   # eigenvector of the smallest variance
    d = np.einsum('ij,ij->i', V - mu[inv], n[inv])
    side = np.where(d >= 0, 1, -1)
    key = inv * 2 + (side > 0)
    half = np.zeros(k * 2)
    order = np.argsort(key, kind='stable')
    ks = key[order]
    starts = np.flatnonzero(np.concatenate([[True], ks[1:] != ks[:-1]]))
    half[ks[starts]] = np.maximum.reduceat(np.abs(d)[order], starts)
    V2 = mu[inv] + n[inv] * (side * half[key])[:, None] * 0.999
    return V2, inv, mu, n, cnt, k


def rebuild(V2, F, inv, area_min=0.05):
    """Re-key the snapped vertices, then drop collapsed and duplicate faces."""
    flat = np.ascontiguousarray(np.round(V2, 3)).view(
        np.dtype((np.void, V2.dtype.itemsize * V2.shape[1]))).ravel()
    _, first, vid = np.unique(flat, return_index=True, return_inverse=True)
    U = V2[first]                                       # one row per unique vertex, vid-aligned
    F = np.asarray(vid)[np.asarray(F)]
    keep = (F[:, 0] != F[:, 1]) & (F[:, 1] != F[:, 2]) & (F[:, 0] != F[:, 2])
    F = F[keep]
    tri = U[F]
    cr = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
    F = F[np.linalg.norm(cr, axis=1) > area_min * 2]
    sig = np.sort(F, 1)
    lin = (sig[:, 0] * 1000003 + sig[:, 1]) * 1000003 + sig[:, 2]
    _, first2 = np.unique(lin, return_index=True)
    F = F[np.sort(first2)]
    used = np.zeros(len(U), bool)
    used[F.reshape(-1)] = True
    remap = np.cumsum(used) - 1
    return U[used], remap[F]


def decimate(V, F, h, **kw):
    V2, inv, mu, n, cnt, k = bilateral_grid(V, F, h, **kw)
    return rebuild(V2, F, inv)


# ------------------------------------------------------------------ quality

def sample_surface(V, F, n_pts, seed=0):
    """Area-weighted barycentric samples over the triangle soup."""
    tri = np.asarray(V, float)[np.asarray(F)]
    cr = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
    a = np.linalg.norm(cr, axis=1) * 0.5
    rng = np.random.RandomState(seed)
    pick = rng.choice(len(F), size=min(n_pts, len(F)), p=a / a.sum())
    u, v = rng.rand(len(pick)), rng.rand(len(pick))
    flip = u + v > 1
    u[flip], v[flip] = 1 - u[flip], 1 - v[flip]
    T = tri[pick]
    return (T[:, 0] + u[:, None] * (T[:, 1] - T[:, 0]) + v[:, None] * (T[:, 2] - T[:, 0]), a.sum())


def chamfer(Va, Fa, Vb, Fb, n_pts=60000, seed=0):
    """Bidirectional mean / 95th / max surface distance in mm."""
    Pa, area = sample_surface(Va, Fa, n_pts, seed)
    Pb, _ = sample_surface(Vb, Fb, n_pts, seed + 1)
    da = cKDTree(Pb).query(Pa)[0]
    db = cKDTree(Pa).query(Pb)[0]
    return dict(a2b_mean=float(da.mean()), a2b_p95=float(np.percentile(da, 95)),
                a2b_max=float(da.max()), b2a_mean=float(db.mean()),
                b2a_p95=float(np.percentile(db, 95)), b2a_max=float(db.max()),
                area_mm2=float(area))


def stats(V, F):
    tri = V[F]
    n = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
    a = np.linalg.norm(n, axis=1) * 0.5
    e = np.sort(np.concatenate([F[:, [0, 1]], F[:, [1, 2]], F[:, [2, 0]]], 0), 1)
    _, cnt = np.unique(np.ascontiguousarray(e).view(
        np.dtype((np.void, e.dtype.itemsize * 2))).ravel(), return_counts=True)
    return dict(verts=int(len(V)), faces=int(len(F)), area_mm2=float(a.sum()),
                bbox=[round(float(x), 1) for x in np.concatenate([V.min(0), V.max(0)])],
                edge_bnd=int((cnt == 1).sum()), edge_bad=int((cnt > 2).sum()),
                comps=int(_components(V, F)))


def _components(V, F):
    """Weak count of connected pieces, just to see if the decimation shattered the part."""
    par = np.arange(len(V))

    def find(x):
        while par[x] != x:
            par[x] = par[par[x]]
            x = par[x]
        return x

    for f in F:
        a, b, c = find(f[0]), find(f[1]), find(f[2])
        if a != b:
            par[max(a, b)] = min(a, b)
        if a != c:
            par[max(find(f[0]), c)] = min(find(f[0]), c)
    return len({find(i) for i in range(len(V)) if np.any(F == i)})
