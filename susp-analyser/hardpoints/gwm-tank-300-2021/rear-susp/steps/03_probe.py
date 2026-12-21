"""Fit mounting-eye cylinders on the rear-susp parts and measure the wheel hub."""
import os, sys
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'tools'))
import workspace  # noqa: E402
W = workspace.use(__file__)
from bore import face_data, ring_bore  # noqa: E402
from mesh import load  # noqa: E402
from primitives import fit_cylinder, _unit  # noqa: E402

np.set_printoptions(suppress=True, precision=2)


def rings(C, N, axis, ctr, half, r_lo=5, r_hi=40, nd=0.30):
    """All concentric circle radii found around one eye (sorted, with counts)."""
    r = ring_bore(C, N, axis, ctr, half, r_lo=r_lo, r_hi=r_hi, n_dot_max=nd,
                  ransac_iters=300, inlier_tol=1.2)
    if r is None:
        return None
    P = r['all_pts']
    perp = [i for i in range(3) if i != axis]
    d = np.hypot(P[:, perp[0]] - r['centre'][perp[0]], P[:, perp[1]] - r['centre'][perp[1]])
    hist, edges = np.histogram(d, bins=np.arange(r_lo, r_hi + 1, 1.0))
    peaks = [(0.5 * (edges[i] + edges[i + 1]), int(hist[i]))
             for i in range(len(hist)) if hist[i] > 12]
    return r, peaks


def probe(key, ctr, half, axes, title, r_lo=5, r_hi=40):
    C, N = face_data(key)
    print('\n==== %s  [%s]' % (title, key))
    for ax in axes:
        res = rings(C, N, ax, ctr, half, r_lo=r_lo, r_hi=r_hi)
        if res is None:
            print('  axis %s: no ring' % 'XYZ'[ax]); continue
        r, peaks = res
        e = np.zeros(3); e[ax] = 1
        ext = r['extent']
        c_mid = r['centre'].copy(); c_mid[ax] += 0.5 * (ext[0] + ext[1])
        print('  axis %s: ctr=%s  r=%.1f (n=%d)  ext=%s mid=%s' % (
            'XYZ'[ax], np.round(r['centre'], 2), r['r'], r['n'], np.round(ext, 1), np.round(c_mid, 2)))
        print('     dense radii: %s' % ', '.join('%.0f(%d)' % p for p in peaks if p[1] > 30))
        # 3D refine on the strongest ring
        rr = fit_cylinder(C, N, r['centre'], e, r['r'], r_tol=2.0, n_dot_max=0.35,
                          box=np.asarray(ctr, float), box_pad=np.asarray(half, float))
        if rr is not None:
            print('     fit3d: a=%s d=%s r=%.2f rms=%.2f n=%d ext=%s ctr=%s' % (
                np.round(rr['a'], 2), np.round(rr['d'], 4), rr['r'], rr['rms'], rr['n'],
                np.round(rr['extent'], 1), np.round(rr['centre'], 2)))


if __name__ == '__main__':
    # ---- part bounds / faces
    for key in ['wheel', 'axle', 'halfshaft', 'spring', 'bumpstop', 'arb', 'arbbrk', 'arblink']:
        C, N = face_data(key)
        print('%-10s faces=%7d  X %7.1f..%7.1f  Y %7.1f..%7.1f  Z %7.1f..%7.1f' % (
            key, len(C), C[:, 0].min(), C[:, 0].max(), C[:, 1].min(), C[:, 1].max(),
            C[:, 2].min(), C[:, 2].max()))

    # ---- mirror check: left vs right links
    for a, b in [('link_ul', 'link_ur'), ('link_ll', 'link_lr')]:
        Ca, _ = face_data(a); Cb, _ = face_data(b)
        ma = Ca.mean(0); mb = Cb.mean(0)
        print('\nmirror %s mean=%s  %s mean=%s  -> mirrored=%s  delta=%s' % (
            a, np.round(ma, 2), b, np.round(mb, 2),
            np.round([mb[0], -mb[1], mb[2]], 2), np.round(ma - [mb[0], -mb[1], mb[2]], 2)))
        print('   %s bounds %s / %s bounds %s' % (a, np.round([Ca.min(0), Ca.max(0)], 1).tolist(),
                                                   b, np.round([Cb.min(0), Cb.max(0)], 1).tolist()))

    # ---- link eyes
    probe('link_ul', (2505, -336, 139), (60, 65, 55), [1], 'link_ul front eye')
    probe('link_ul', (2802, -243, 156), (60, 65, 55), [1], 'link_ul rear eye')
    probe('link_ll', (2122, -561, -57), (60, 65, 55), [1], 'link_ll front eye')
    probe('link_ll', (2792, -561, -90), (60, 65, 55), [1], 'link_ll rear eye')
    probe('link_ur', (2505, 336, 139), (60, 65, 55), [1], 'link_ur front eye')
    probe('link_ur', (2802, 243, 156), (60, 65, 55), [1], 'link_ur rear eye')
    probe('link_lr', (2122, 561, -57), (60, 65, 55), [1], 'link_lr front eye')
    probe('link_lr', (2792, 561, -90), (60, 65, 55), [1], 'link_lr rear eye')

    # ---- panhard eyes
    probe('panhard', (2905, -487, 33), (45, 55, 45), [0, 1], 'panhard left eye')
    probe('panhard', (2909, 548, 40), (45, 55, 45), [0, 1], 'panhard right eye')

    # ---- shock eyes
    probe('shock', (2684, 645, -152), (60, 60, 60), [0, 1], 'shock lower eye', r_lo=5, r_hi=35)
    probe('shock', (2518, 566, 285), (70, 70, 55), [0, 1, 2], 'shock upper eye', r_lo=5, r_hi=35)

    # ---- halfshaft flange (axis Y)
    probe('halfshaft', (2750, 760, -10), (500, 240, 450), [1], 'halfshaft flange', r_lo=20, r_hi=150)
