import os, sys
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'tools'))
import workspace  # noqa: E402
W = workspace.use(__file__)
from bore import face_data, ring_bore
from primitives import fit_cylinder

C, N = face_data('uca')
print('uca faces', len(C))
for nm, ctr, half in [('front eye', (-155, -425, 447), (60, 60, 60)),
                      ('rear  eye', (88, -415, 392), (60, 60, 60))]:
    rb = ring_bore(C, N, 0, ctr, half)
    if rb is None:
        print(nm, 'NO FIT'); continue
    print('%s  ring centre=%s r=%.2f n=%d ext=%s' % (
        nm, np.round(rb['centre'], 1), rb['r'], rb['n'], np.round(rb['extent'], 1)))
    ft = fit_cylinder(C, N, rb['centre'], np.array([1., 0, 0]), rb['r'],
                      r_tol=3.0, n_dot_max=0.35, along_max=45)
    if ft:
        print('   3D refine centre=%s dir=%s r=%.2f rms=%.3f n=%d ext=%s' % (
            np.round(ft['centre'], 1), np.round(ft['d'], 3), ft['r'], ft['rms'],
            ft['n'], np.round(ft['extent'], 1)))
