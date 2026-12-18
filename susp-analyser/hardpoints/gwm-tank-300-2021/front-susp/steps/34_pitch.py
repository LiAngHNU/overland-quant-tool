"""Is the scan frame pitched/rolled relative to the vehicle's own level planes?

Caster is measured against the vertical in the *scan* frame, so a platform pitch of
theta deg adds directly to the caster reading, and a roll adds to the SAI reading.
The chassis scan has long horizontal machined/form surfaces (frame rail flanges);
regressing their height against X and Y gives the pitch and roll of the scan frame.
"""
import os
import sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'tools'))
import workspace  # noqa: E402
W = workspace.use(__file__)
from bore import face_data

np.set_printoptions(suppress=True, precision=3)
C, N = face_data('chassis')
up = np.abs(N[:, 2]) > 0.995
print('up-facing faces: %d of %d' % (up.sum(), len(C)))
P = C[up]
# cluster candidate horizontal planes by height
z = np.sort(P[:, 2])
hist, edges = np.histogram(z, bins=120)
top = np.argsort(hist)[::-1][:12]
print('\nmost populated Z bands:')
for i in sorted(top):
    lo, hi = edges[i], edges[i + 1]
    print('  Z %7.1f..%7.1f  n=%6d' % (lo, hi, hist[i]))

print('\nper-band plane regression (Z = a*X + b*Y + c) over the whole band:')
for i in sorted(top, key=lambda k: -hist[k])[:8]:
    lo, hi = edges[i], edges[i + 1]
    m = (P[:, 2] >= lo) & (P[:, 2] < hi + (edges[1] - edges[0]))
    Q = P[m]
    if len(Q) < 500:
        continue
    # restrict to a compact region so that one flange, not the whole deck, is fitted
    for pad in (400.0, 150.0):
        cx = np.median(Q[:, 0]); cy = np.median(Q[:, 1])
        sel = (np.abs(Q[:, 0] - cx) < pad) & (np.abs(Q[:, 1] - cy) < 40.0)
        if sel.sum() < 300:
            continue
        S = Q[sel]
        A = np.stack([S[:, 0], S[:, 1], np.ones(len(S))], 1)
        coef, *_ = np.linalg.lstsq(A, S[:, 2], rcond=None)
        res = S[:, 2] - A @ coef
        print('  band Z=%7.1f..%7.1f n=%6d pad=%5.0f  pitch=%+.3f deg  roll=%+.3f deg  rms=%.3f  Xspan=%.0f'
              % (lo, hi, len(S), pad, np.degrees(coef[0]), np.degrees(-coef[1]),
                 float(res.std()), S[:, 0].ptp()))
