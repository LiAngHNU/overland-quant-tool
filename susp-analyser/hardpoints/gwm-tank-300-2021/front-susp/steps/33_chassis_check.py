"""Chassis-side check of the four frame mounting points.

The arm bores were measured on the arms (rms < 0.6 mm). Here we look at what the
frame scan actually presents at the same location: distance to the nearest frame
surface, and any circle the frame shares with the arm bore.
"""
import json
import os
import sys
import numpy as np
from scipy.spatial import cKDTree

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'tools'))
import workspace  # noqa: E402
W = workspace.use(__file__)
from bore import face_data  # noqa: E402
from primitives import _unit  # noqa: E402
from importlib import import_module
circles = import_module('15_circles').circles

np.set_printoptions(suppress=True, precision=2)
HP = json.load(open(os.path.join(W.out, 'hardpoints.json'), encoding='utf-8'))
P = {r['id']: np.array(r['xyz'], float) for r in HP['points'] if r['xyz']}
A = {r['id']: np.array(r['axis'], float) for r in HP['points'] if r['axis']}

Cc, Nc = face_data('chassis')
tree = cKDTree(Cc)

IDS = ['uca_front_chassis', 'uca_rear_chassis', 'lca_front_chassis', 'lca_rear_chassis',
       'shock_upper_chassis']
print('=== frame surface at each mounting point ===')
for hid in IDS:
    c = P[hid]
    d, i = tree.query(c)
    n = Nc[i]
    ax = _unit(A[hid])
    print('%-20s centre=%s  nearest frame face %6.2f mm (normal %s, |n.bore_axis|=%.2f)'
          % (hid, np.round(c, 1), d, np.round(n, 2), abs(float(n @ ax))))
    near = d < 60
    sel = np.abs(Cc - c).max(1) < 60
    if sel.sum():
        off = (Cc[sel] - c)
        print('%23s frame faces within 60 mm box: %6d  spread %s'
              % ('', sel.sum(), np.round(np.abs(off).max(0), 1)))

print('\n=== concentric circles seen in the frame along each bore axis ===')
for hid in IDS[:4]:
    circles('chassis', hid, P[hid], np.array([45.0, 55.0, 55.0]), 0,
            r_lo=8, r_hi=70, n_dot_max=0.35, tol=1.4, iters=5, min_n=150)
    print()
