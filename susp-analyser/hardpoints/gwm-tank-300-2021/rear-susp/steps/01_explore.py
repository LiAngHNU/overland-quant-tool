"""First look at the rear-susp scan: per-part bounds and face-density slices."""
import os, sys
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'tools'))
import workspace  # noqa: E402
W = workspace.use(__file__)
from bore import face_data  # noqa: E402

np.set_printoptions(suppress=True, precision=1)
AX = 'XYZ'

for key in ['link_ul', 'link_ll', 'link_ur', 'link_lr', 'panhard', 'shock']:
    C, N = face_data(key)
    print('=== %s  faces=%d' % (key, len(C)))
    for a in range(3):
        q = np.percentile(C[:, a], [1, 25, 50, 75, 99])
        print('   %s  p1=%8.1f p25=%8.1f med=%8.1f p75=%8.1f p99=%8.1f' % (AX[a], *q))
    lo, hi = C.min(0), C.max(0)
    # slices along the longest extent
    a = int(np.argmax(hi - lo))
    edges = np.linspace(lo[a], hi[a], 11)
    for i in range(10):
        m = (C[:, a] >= edges[i]) & (C[:, a] < edges[i + 1])
        if m.sum() < 20:
            continue
        P = C[m]
        oth = [k for k in range(3) if k != a]
        print('   %s[%7.1f..%7.1f] n=%5d  %s %7.1f..%7.1f  %s %7.1f..%7.1f  mean=%s' % (
            AX[a], edges[i], edges[i + 1], m.sum(), AX[oth[0]], P[:, oth[0]].min(), P[:, oth[0]].max(),
            AX[oth[1]], P[:, oth[1]].min(), P[:, oth[1]].max(), np.round(P.mean(0), 1)))
