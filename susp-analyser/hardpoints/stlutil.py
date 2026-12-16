"""Minimal binary/ASCII STL reader built on numpy (no third-party deps)."""
import numpy as np
import struct


def _is_binary(path):
    with open(path, 'rb') as f:
        head = f.read(256)
    if head.startswith(b'solid'):
        # ASCII files normally have 'facet' early; a binary file may also start
        # with 'solid' in the header text, so fall through to the size check.
        with open(path, 'rb') as f:
            f.seek(0, 2)
            size = f.tell()
        n = struct.unpack('<I', head[80:84])[0] if len(head) >= 84 else 0
        expected = 84 + n * 50
        if size == expected:
            return True
        return False
    return True


def load_stl(path):
    """Return (V, F): V (n_tri*3, 3) float64 vertex cloud, F (n_tri, 3) int32."""
    if not _is_binary(path):
        return _load_ascii(path)
    with open(path, 'rb') as f:
        f.seek(80)
        n = struct.unpack('<I', f.read(4))[0]
        raw = np.fromfile(f, dtype=np.uint8, count=n * 50).reshape(n, 50)
    # facet record = 12B normal | 3x12B vertex | 2B attribute count
    tri = raw[:, 12:12 + 36].copy().view('<f4').reshape(n, 3, 3).astype(np.float64)
    attrs = raw[:, 48:50].copy().view('<u2').reshape(n)
    V = tri.reshape(n * 3, 3)
    F = np.arange(n * 3, dtype=np.int32).reshape(n, 3)
    return V, F, attrs


def _load_ascii(path):
    verts = []
    with open(path, 'r', errors='ignore') as f:
        for line in f:
            t = line.split()
            if t and t[0] == 'vertex':
                verts.append([float(x) for x in t[1:4]])
    V = np.asarray(verts, dtype=np.float64)
    n = len(V) // 3
    return V, np.arange(n * 3, dtype=np.int32).reshape(n, 3), np.zeros(n, dtype=np.uint16)


def weld(V, F, decimals=3):
    """Merge duplicated vertices coming from the STL triangle soup.

    `decimals` is the number of decimal places (in mm) treated as identical, so
    coordinates are scaled before truncation instead of being collapsed to whole mm.
    """
    scale = 10.0 ** decimals
    key = np.rint(V * scale).astype(np.int64)
    uniq, inv = np.unique(key, axis=0, return_inverse=True)
    return uniq / scale, inv.reshape(-1).astype(np.int32)


def info(path):
    V, F, _ = load_stl(path)
    Vf = F.reshape(-1)
    P = V[Vf]
    a, b, c = P[0::3], P[1::3], P[2::3]
    area = 0.5 * np.linalg.norm(np.cross(b - a, c - a), axis=1)
    return {
        'n_tri': len(F),
        'n_vert': len(V),
        'area_mm2': float(area.sum()),
        'bbox_min': V.min(0),
        'bbox_max': V.max(0),
        'centroid': V.mean(0),
    }
