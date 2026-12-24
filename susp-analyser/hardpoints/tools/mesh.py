"""Shared loading helpers for the scan STLs.

Frame convention of the scan (units mm), established from the models themselves:
  X = longitudinal, +X rearward, X=0 at the front steering-axle centreline
  Y = lateral,      Y=0 vehicle centreline
  Z = vertical,     Z=0 at hub height, +Z up
"""
import os
import numpy as np
from stlutil import load_stl, weld
import workspace

PARTS_FRONT = {
    'chassis':  '悬架_底盘_安装基准.stl',
    'uca':      '悬架_上控制臂.stl',
    'lca':      '悬架_下控制臂.stl',
    'bumpstop': '悬架_下控制臂_限位块.stl',
    'shock':    '悬架_减振器.stl',
    'shockbrk': '悬架_减振器安装支座.stl',
    'strut':    '悬架_减振器总成.stl',
    'wheel':    '悬架_车轮.stl',
    'trod_end': '悬架_转向拉杆末端.stl',
    'gearbox':  '悬架_转向机.stl',
    'knuckle':  '悬架_转向节.stl',
    'flange':   '悬架_转向节法兰.stl',
    'arb':      '悬架_防倾杆.stl',
    'arbbrk':   '悬架_防倾杆安装座.stl',
    'arblink':  '悬架_防倾杆连杆.stl',
}

PARTS_REAR = {
    'chassis':  '悬架_底盘_安装基准.stl',
    'wheel':    '悬架_车轮.stl',
    'shock':    '悬架_减振器.stl',
    'link_ul':  '悬架_左侧上连杆.stl',
    'link_ll':  '悬架_左侧下连杆.stl',
    'link_ur':  '悬架_右侧上连杆.stl',
    'link_lr':  '悬架_右侧下连杆.stl',
    'axle':     '悬架_后桥桥壳.stl',
    'panhard':  '悬架_止推杆.stl',
    'halfshaft': '悬架_半轴法兰.stl',
    'spring':   '悬架_弹簧.stl',
    'bumpstop': '悬架_弹簧限位块.stl',
    'arb':      '悬架_防倾杆.stl',
    'arbbrk':   '悬架_防倾杆安装座.stl',
    'arblink':  '悬架_防倾杆连杆.stl',
}

PARTS_BY_AXLE = {'front-susp': PARTS_FRONT, 'rear-susp': PARTS_REAR}


class _PartsProxy(object):
    """PARTS[a] follows the active workspace: front and rear use different STL sets."""

    def _d(self):
        try:
            axle = workspace.active().axle
        except Exception:
            axle = 'front-susp'
        return PARTS_BY_AXLE.get(axle, PARTS_FRONT)

    def __getitem__(self, key):
        return self._d()[key]

    def __iter__(self):
        return iter(self._d())

    def __len__(self):
        return len(self._d())

    def __contains__(self, key):
        return key in self._d()

    def get(self, key, default=None):
        return self._d().get(key, default)

    def keys(self):
        return self._d().keys()

    def values(self):
        return self._d().values()

    def items(self):
        return self._d().items()


PARTS = _PartsProxy()

_CACHE = {}


def load(key, weld_tol=3):
    """(V, F) triangle soup welded at 10**-weld_tol mm."""
    ref = workspace.active().ref
    ck = (ref, key, weld_tol)
    if ck in _CACHE:
        return _CACHE[ck]
    V, F, _ = load_stl(os.path.join(ref, PARTS[key]))
    U, inv = weld(V, F, weld_tol)
    Fw = inv[F.reshape(-1)].reshape(-1, 3)
    t = U[Fw]
    ar = 0.5 * np.linalg.norm(np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]), axis=1)
    keep = ar > 1e-9
    used = np.zeros(len(U), bool)
    used[Fw[keep].reshape(-1)] = True
    remap = np.cumsum(used) - 1
    out = (U[used], remap[Fw[keep]])
    _CACHE[ck] = out
    return out


def geom(key):
    t = np.asarray(load(key)[0][load(key)[1]]).astype(np.float64)
    a, b, c = t[:, 0], t[:, 1], t[:, 2]
    ar = 0.5 * np.linalg.norm(np.cross(b - a, c - a), axis=1)
    return t, ar


def normals(key):
    V, F = load(key)
    t = V[F].astype(np.float64)
    n = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
    ln = np.linalg.norm(n, axis=1)
    good = ln > 1e-9
    n[good] /= ln[good][:, None]
    return n, ln, good


def sample(key, n=60000, seed=0):
    """Area-weighted points on the surface."""
    t, ar = geom(key)
    p = ar / ar.sum()
    rng = np.random.RandomState(seed)
    idx = rng.choice(len(t), size=n, p=p)
    r1 = rng.rand(n); r2 = rng.rand(n)
    k = (r1 + r2) < 1
    sel = idx[k]; q1 = r1[k][:, None]; q2 = r2[k][:, None]
    return ((1 - q1 - q2) * t[sel, 0] + q1 * t[sel, 1] + q2 * t[sel, 2])
