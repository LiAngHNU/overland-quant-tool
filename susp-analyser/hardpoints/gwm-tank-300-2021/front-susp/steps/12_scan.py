import os, sys
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'tools'))
import workspace  # noqa: E402
W = workspace.use(__file__)
from bore import face_data, ring_bore
from primitives import fit_cylinder

TARGETS = [
    # key, label, approx centre, half box, candidate axes
    ('lca', 'LCA front', (-235, -340, -55), (60, 60, 60), (0, 1, 2)),
    ('lca', 'LCA rear', (210, -355, -55), (60, 60, 60), (0, 1, 2)),
    ('shock', 'Shock top', (-38, -495, 478), (45, 45, 45), (0, 1, 2)),
    ('shock', 'Shock bot', (-48, -530, -28), (45, 45, 45), (0, 1, 2)),
    ('shockbrk', 'ShockBrk', (-36, -494, 474), (40, 40, 40), (0, 1, 2)),
    ('trod_end', 'TR outer', (-140, -740, 40), (55, 55, 55), (0, 1, 2)),
    ('trod_end', 'TR inner', (-140, -610, 45), (55, 55, 55), (0, 1, 2)),
    ('gearbox', 'Rack inner-L', (-150, -600, 30), (60, 60, 60), (0, 1, 2)),
    ('knuckle', 'Knu upper BJ', (35, -625, 380), (55, 55, 55), (0, 1, 2)),
    ('knuckle', 'Knu lower BJ', (-140, -730, -120), (55, 55, 55), (0, 1, 2)),
]

_cache = {}
for key, label, ctr, half, axes in TARGETS:
    if key not in _cache:
        _cache[key] = face_data(key)
    C, N = _cache[key]
    print('=== %s / %s  (faces in part %d)' % (key, label, len(C)))
    for ax in axes:
        rb = ring_bore(C, N, ax, ctr, half)
        if rb is None:
            print('   axis %d: no ring' % ax); continue
        e = np.zeros(3); e[ax] = 1.0
        ft = fit_cylinder(C, N, rb['centre'], e, rb['r'], r_tol=3.0,
                          n_dot_max=0.35, along_max=max(30, 1.2 * (rb['extent'][1] - rb['extent'][0])))
        if ft is None:
            print('   axis %d: ring r=%.1f n=%d, 3D failed' % (ax, rb['r'], rb['n'])); continue
        dev = np.degrees(np.arccos(np.clip(abs(np.dot(ft['d'], e)), 0, 1)))
        print('   axis %d: ring r=%5.2f n=%5d | 3D centre=%s dir=%s r=%5.2f rms=%5.3f n=%5d ext=%s dev=%.1fdeg' % (
            ax, rb['r'], rb['n'], np.round(ft['centre'], 1), np.round(ft['d'], 3),
            ft['r'], ft['rms'], ft['n'], np.round(ft['extent'], 1), dev))
