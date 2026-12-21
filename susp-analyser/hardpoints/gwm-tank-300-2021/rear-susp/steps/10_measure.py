"""Fit every rear five-link / panhard / damper mount centre and the wheel axis.

Owners (verified earlier by bracket proximity):
  link front eyes -> chassis brackets, link rear eyes -> axle brackets
  panhard left eye -> axle bracket, panhard right eye -> chassis bracket
  shock upper pin -> chassis bracket, shock lower eye -> axle bracket

The scan has the left links / wheel on -Y and the right links / damper / halfshaft
on +Y; this step fits each part where it sits (raw scan frame) and 30_export.py
mirrors the +Y parts about Y=0. Writes output/raw_fits.json.
"""
import json
import os
import sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'tools'))
import workspace  # noqa: E402
W = workspace.use(__file__)
from mesh import load  # noqa: E402
from bore import face_data  # noqa: E402
from primitives import fit_cylinder, _unit  # noqa: E402

np.set_printoptions(suppress=True, precision=3)


def fit(key, ctr, d0, r0, pad, r_tol=1.8, nd=0.42, along=None):
    C, N = face_data(key)
    c = np.asarray(ctr, float)
    pad = np.asarray(pad, float)
    return fit_cylinder(C, N, c, np.asarray(d0, float), r0, r_tol=r_tol, n_dot_max=nd,
                        box=c, box_pad=pad, along_max=along)


def pack(f, sign_y=None):
    """Compact JSON-friendly fit record; optionally re-orient the axis to +Y/+X."""
    d = np.asarray(f['d'], float)
    if sign_y == '+Y' and d[1] < 0:
        d = -d
    if sign_y == '+X' and d[0] < 0:
        d = -d
    c = np.asarray(f['centre'], float)
    return dict(centre=[round(float(v), 3) for v in c],
                axis=[round(float(v), 5) for v in d],
                r=round(float(f['r']), 3), rms=round(float(f['rms']), 3),
                n=int(f['n']), extent=[round(float(v), 2) for v in f['extent']],
                a=[round(float(v), 3) for v in f['a']])


def line_closest(a1, d1, a2, d2):
    """Closest points between two lines; returns (p1, p2, gap)."""
    d1, d2 = _unit(d1), _unit(d2)
    w0 = a1 - a2
    b, c1, c2 = np.dot(d1, d2), np.dot(d1, w0), np.dot(d2, w0)
    den = 1.0 - b * b
    t1 = (b * c2 - c1) / den
    t2 = (c2 - b * c1) / den
    return a1 + t1 * d1, a2 + t2 * d2, float(np.linalg.norm((a1 + t1 * d1) - (a2 + t2 * d2)))


def spin_axis():
    """Wheel spin axis from circle centres fitted independently in Y bands (left wheel)."""
    V, F = load('wheel')
    tri = np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]])
    ln = np.linalg.norm(tri, axis=1)
    ok = ln > 1e-9
    Nw = tri[ok] / ln[ok][:, None]
    Cw = V[F].astype(float).mean(1)[ok]
    e = np.array([0, 1, 0.0])
    x0, z0 = 2750.0, -7.0
    pts = []
    for y0 in range(-935, -680, 25):
        m = (Cw[:, 1] > y0) & (Cw[:, 1] <= y0 + 25) & (np.abs(Nw @ e) < 0.30)
        if m.sum() < 400:
            continue
        P = Cw[m]
        rho = np.hypot(P[:, 0] - x0, P[:, 2] - z0)
        band = rho > 330
        if band.sum() < 120:
            continue
        Q = P[band]
        A = np.stack([2 * Q[:, 0], 2 * (Q[:, 2] - z0), np.ones(len(Q))], 1)
        s, *_ = np.linalg.lstsq(A, Q[:, 0] ** 2 + (Q[:, 2] - z0) ** 2, rcond=None)
        r = np.sqrt(max(s[2] + s[0] ** 2 + s[1] ** 2, 0))
        pts.append([s[0], y0 + 12.5, s[1] + z0, r])
    pts = np.array(pts)
    Y = pts[:, 1]
    cx = np.polyfit(Y, pts[:, 0], 1)
    cz = np.polyfit(Y, pts[:, 2], 1)
    d = _unit(np.array([cx[0], 1.0, cz[0]]))
    y_ref = -805.0
    c = np.array([np.polyval(cx, y_ref), y_ref, np.polyval(cz, y_ref)])
    return c, d, pts


def main():
    os.makedirs(W.out, exist_ok=True)
    out = {}

    # ---- eight link eyes: [lateral-axle bushing axis ~Y, r, box pad]
    EYES = {
        'ul': ('link_ul', (2507.5, -338.0, 138.0), 30.8, (2798.2, -240.0, 156.6), 30.6,
               (45, 60, 45)),
        'll': ('link_ll', (2124.9, -560.4, -56.8), 28.6, (2794.4, -560.5, -91.4), 28.6,
               (45, 60, 45)),
        'ur': ('link_ur', (2508.2, 332.1, 138.0), 30.8, (2798.9, 234.4, 154.6), 30.6,
               (45, 60, 45)),
        'lr': ('link_lr', (2126.1, 557.3, -57.4), 28.6, (2795.0, 555.9, -89.3), 28.6,
               (45, 60, 45)),
    }
    print('=== link eyes (bushing bores, axis along the mounting bolt) ===')
    out['links'] = {}
    for side, (key, cf, rf, cr, rr, pad) in EYES.items():
        ff = fit(key, cf, (0, 1, 0), rf, pad)
        fr = fit(key, cr, (0, 1, 0), rr, pad)
        if ff is None or fr is None:
            raise RuntimeError('link eye fit failed for %s' % side)
        pf, pr = pack(ff, '+Y'), pack(fr, '+Y')
        L = np.linalg.norm(np.array(pr['centre']) - np.array(pf['centre']))
        out['links'][side] = dict(part=key, front=pf, rear=pr, length_mm=round(float(L), 2))
        print('  %s %-8s front %-28s r=%5.2f rms %.2f n=%5d' % (side, key, pf['centre'], ff['r'], ff['rms'], ff['n']))
        print('  %s %-8s rear  %-28s r=%5.2f rms %.2f n=%5d   length %.2f mm'
              % (side, key, pr['centre'], fr['r'], fr['rms'], fr['n'], L))

    # ---- panhard eyes (bushing axis ~X, cross-car rod kept in the raw frame)
    print('\n=== panhard eyes ===')
    pl = fit('panhard', (2905.1, -485.3, 33.8), (1, 0, 0), 23.0, (60, 45, 45))
    pr = fit('panhard', (2909.3, 554.1, 40.4), (1, 0, 0), 23.0, (60, 45, 45))
    plt, prt = pack(pl, '+X'), pack(pr, '+X')
    Lp = np.linalg.norm(np.array(prt['centre']) - np.array(plt['centre']))
    out['panhard'] = dict(left=plt, right=prt, length_mm=round(float(Lp), 2))
    print('  left  (axle)   %-28s r=%5.2f rms %.2f n=%5d' % (plt['centre'], pl['r'], pl['rms'], pl['n']))
    print('  right (chassis)%-28s r=%5.2f rms %.2f n=%5d   rod length %.2f mm'
          % (prt['centre'], pr['r'], pr['rms'], pr['n'], Lp))

    # ---- damper: body axis, upper pin axis, lower eye bore -> mount centres by intersection
    print('\n=== damper (raw +Y side) ===')
    body = fit('shock', (2627.9, 617.8, -10.4), (-0.363, -0.165, 0.917), 27.12, (55, 55, 150))
    pin = fit('shock', (2508.6, 563.9, 290.9), (0.942, -0.02, 0.334), 6.0, (75, 32, 32),
              r_tol=1.5, nd=0.35)
    eye = fit('shock', (2688.2, 643.9, -162.3), (1, 0, 0), 13.4, (40, 32, 32), along=45.0)
    for nm, f in (('body', body), ('upper pin', pin), ('lower eye', eye)):
        if f is None:
            raise RuntimeError('damper fit failed: %s' % nm)
        print('  %-10s ctr=%-28s d=%-26s r=%5.2f rms %.3f n=%5d'
              % (nm, np.round(f['centre'], 2), np.round(f['d'], 4), f['r'], f['rms'], f['n']))
    p_body, p_pin, g_up = line_closest(body['a'], body['d'], pin['a'], pin['d'])
    up_c = 0.5 * (p_body + p_pin)
    p_body2, p_eye, g_lo = line_closest(body['a'], body['d'], eye['a'], eye['d'])
    lo_c = 0.5 * (p_body2 + p_eye)
    Ls = float(np.linalg.norm(up_c - lo_c))
    print('  upper mount = body axis x pin axis    %s  gap %.2f mm' % (np.round(up_c, 2), g_up))
    print('  lower mount = body axis x eye bore    %s  gap %.2f mm' % (np.round(lo_c, 2), g_lo))
    print('  centre-to-centre length %.2f mm' % Ls)
    out['shock'] = dict(body=pack(body), pin=pack(pin), eye=pack(eye),
                        upper_centre=[round(float(v), 3) for v in up_c], upper_gap_mm=round(g_up, 3),
                        lower_centre=[round(float(v), 3) for v in lo_c], lower_gap_mm=round(g_lo, 3),
                        length_mm=round(Ls, 2))

    # ---- wheel (raw left side, -Y) and axle cross-checks
    print('\n=== wheel spin axis (left wheel STL) ===')
    wc, wd, bands = spin_axis()
    print('  centre %s  axis %s' % (np.round(wc, 2), np.round(wd, 5)))
    for cx_, y_, cz_, r_ in bands:
        print('    Y=%7.1f  X=%7.2f  Z=%7.2f  R=%6.1f' % (y_, cx_, cz_, r_))
    R_tyre = float(np.median(bands[:, 3]))
    print('  tyre radius (median band) %.1f mm' % R_tyre)
    out['wheel'] = dict(centre=[round(float(v), 3) for v in wc],
                        axis=[round(float(v), 5) for v in wd],
                        tyre_radius_mm=round(R_tyre, 2),
                        bands=[[round(float(v), 2) for v in row] for row in bands])

    print('\n=== axle housing axis + halfshaft flange ===')
    tl = fit('axle', (2751.6, -545.0, -7.0), (0, 1, 0), 42.3, (90, 110, 90),
             r_tol=3.0, nd=0.35, along=100.0)
    tr = fit('axle', (2752.5, 548.0, -6.0), (0, 1, 0), 42.6, (90, 110, 90),
             r_tol=3.0, nd=0.35, along=100.0)
    fl = fit('halfshaft', (2750.7, 840.0, -10.0), (0, 1, 0), 71.4, (90, 60, 90),
             r_tol=3.0, nd=0.40)
    for nm, f in (('tube L', tl), ('tube R', tr), ('hub R', fl)):
        if f is None:
            raise RuntimeError('axle fit failed: %s' % nm)
        d = f['d'] if f['d'][1] > 0 else -f['d']
        print('  %-7s ctr=%-28s d=%-26s r=%5.2f rms %.3f n=%5d'
              % (nm, np.round(f['centre'], 2), np.round(d, 4), f['r'], f['rms'], f['n']))
    dl = -tl['d'] if tl['d'][1] < 0 else tl['d']
    dr = -tr['d'] if tr['d'][1] < 0 else tr['d']
    ax_dir = _unit(dl + dr)
    print('  housing lateral axis %s  (roll %.2f deg, yaw %.2f deg)'
          % (np.round(ax_dir, 5), np.degrees(np.arctan2(ax_dir[2], ax_dir[1])),
             np.degrees(np.arctan2(ax_dir[0], ax_dir[1]))))
    out['axle'] = dict(tube_left=pack(tl, '+Y'), tube_right=pack(tr, '+Y'),
                       axis=[round(float(v), 5) for v in ax_dir],
                       hub_right=pack(fl, '+Y'))

    with open(W.out_file('raw_fits.json'), 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False, indent=2)
    print('\nwrote', W.out_file('raw_fits.json'))


if __name__ == '__main__':
    main()
