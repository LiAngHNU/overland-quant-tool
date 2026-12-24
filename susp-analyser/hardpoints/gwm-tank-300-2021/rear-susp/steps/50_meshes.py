"""Turn the rear scan STLs into a phone-sized set of translucent grey shells.

The physical frame already has every part where it belongs (left links on -Y, right links
on +Y, axle and panhard spanning the car), so nothing is mirrored here - each part is
decimated straight from its source STL and quantised into viewer/meshes_rear.js. The wheel
contributes only its measured envelope, the same way the front axle does.

Run:  python 50_meshes.py [--grid]      # --grid prints a face-count/h sweep without exporting
"""
import base64
import json
import os
import sys
import time

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'tools'))
import workspace  # noqa: E402
W = workspace.use(__file__)
from mesh import load, PARTS                       # noqa: E402
from decimate import decimate, chamfer, stats      # noqa: E402

VIEW = W.viewer

# Grid sizes for the rear castings. The axle spans 1.6 m and dominates the triangle count,
# so it takes the coarsest grid; the links and the panhard rod are simpler shapes and keep
# their mounting eyes readable at a finer one.
PARTS_OUT = [
    # key,      grid mm, notes
    ('axle',     20.0, 'rear axle housing, spans both sides'),
    ('link_ul',  15.0, 'upper left link'),
    ('link_ll',  15.0, 'lower left link'),
    ('link_ur',  15.0, 'upper right link'),
    ('link_lr',  15.0, 'lower right link'),
    ('panhard',  15.0, 'panhard rod, cross-car'),
    ('bumpstop', 26.0, 'axle bump stop, frame-mounted'),
]
DEV_LIMIT_MM = 4.5

SWEEP = (('axle', (18, 22, 26, 30, 36)),
         ('link_ul', (12, 15, 18, 22)),
         ('panhard', (12, 15, 18, 22)))


def wheel_measures(V, centre, axis):
    """Tyre envelope read off the scan in (axial, radial) coordinates.

    Same measurement as the front axle: a wheel STL is a body of revolution whose meridian
    is two nested rings (tyre + rim), so what transfers to the viewer is the envelope -
    crown radius, bead-to-bead width, tread width and the rim flange radius.
    """
    c = np.asarray(centre, float)
    ax = np.asarray(axis, float)
    ax = ax / np.linalg.norm(ax)
    w = np.asarray(V, float) - c
    a = w.dot(ax)
    rho = np.linalg.norm(w - a[:, None] * ax, axis=1)
    r_crown = float(np.percentile(rho, 99.9))

    def span(thr):
        k = rho > thr
        return float(a[k].max() - a[k].min()) if k.any() else 0.0

    h, e = np.histogram(rho, bins=40, range=(0, r_crown + 20))
    band = [(float(e[i]), int(h[i])) for i in range(len(h))
            if 0.50 * r_crown <= e[i] <= 0.72 * r_crown]
    rim_r = max(band, key=lambda t: t[1])[0] if band else r_crown * 0.6   # the bead/flange peak
    return dict(tyre_radius_mm=round(r_crown, 1),
                section_width_mm=round(span(r_crown * 0.55), 1),
                tread_width_mm=round(span(r_crown * 0.95), 1),
                rim_radius_mm=round(float(rim_r), 1),
                hub_radius_mm=round(float(np.percentile(rho, 0.5)), 1),
                et_mm=0.0)


def quantise(V, F):
    """int16 per axis against the part bbox, uint16 indices -> one compact byte string."""
    lo, hi = V.min(0), V.max(0)
    scale = (hi - lo) / 32000.0
    scale[scale == 0] = 1e-3
    q = np.round((V - lo) / scale).astype(np.int16)
    assert q.min() >= -32768 and q.max() <= 32767
    body = np.ascontiguousarray(q).tobytes() + np.ascontiguousarray(F.astype(np.uint16)).tobytes()
    return body, dict(offset=[round(float(x), 3) for x in lo],
                      scale=[round(float(x), 6) for x in scale],
                      nverts=int(len(V)), ntri=int(len(F)))


def build(key, h, verbose=True):
    V, F = load(key)
    n0 = len(F)
    t = time.time()
    V2, F2 = decimate(V, F, h)
    dt = time.time() - t
    st, ch = stats(V2, F2), chamfer(V, F, V2, F2)
    if verbose:
        print('  %-8s h=%4.1f mm  %7d -> %5d tri (%4.1f%%)  %6.1fs' % (key, h, n0, st['faces'],
                                                                       100.0 * st['faces'] / n0, dt))
        print('           verts=%5d  area=%.0f cm2  bbox=%s' % (st['verts'], st['area_mm2'] / 100, st['bbox']))
        print('           open edges=%d  non-manifold=%d  pieces=%d' % (st['edge_bnd'], st['edge_bad'], st['comps']))
        print('           dev orig->new  mean %.2f  p95 %.2f  max %.2f mm' % (ch['a2b_mean'], ch['a2b_p95'], ch['a2b_max']))
        print('           dev new->orig  mean %.2f  p95 %.2f  max %.2f mm' % (ch['b2a_mean'], ch['b2a_p95'], ch['b2a_max']))
    return V2, F2, st, ch


def sweep(key, hs):
    V, F = load(key)
    print('%s (%d tri)' % (key, len(F)), flush=True)
    for h in hs:
        V2, F2 = decimate(V, F, h)
        ch = chamfer(V, F, V2, F2)
        st = stats(V2, F2)
        print('   h=%5.1f -> %6d tri  o>n mean %.2f p95 %.2f  n>o mean %.2f p95 %.2f  '
              'pieces=%d open=%d'
              % (h, st['faces'], ch['a2b_mean'], ch['a2b_p95'], ch['b2a_mean'], ch['b2a_p95'],
                 st['comps'], st['edge_bnd']), flush=True)


def wheel_measures_from_scan():
    hp = json.load(open(os.path.join(W.out, 'hardpoints.json'), encoding='utf-8'))
    row = next(r for r in hp['points'] if r['id'] == 'wheel_centre')
    V, F = load('wheel')                      # the rear wheel STL already sits on the left (-Y)
    m = wheel_measures(V, row['xyz'], row['axis'])
    print('  %-8s envelope  R%.1f  section %.1f mm wide  tread %.1f  rim r%.1f  hub r%.1f'
          % ('wheel', m['tyre_radius_mm'], m['section_width_mm'], m['tread_width_mm'],
             m['rim_radius_mm'], m['hub_radius_mm']))
    return m


if __name__ == '__main__':
    if '--grid' in sys.argv:
        for key, hs in SWEEP:
            sweep(key, hs)
        sys.exit()

    out, report = {}, []
    for key, h, note in PARTS_OUT:
        print('=== %s' % PARTS[key])
        V2, F2, st, ch = build(key, h)
        assert len(V2) < 65536, '%s decimated to %d verts, too many for uint16' % (key, len(V2))
        body, meta = quantise(V2, F2)
        out[key] = dict(meta, blob=base64.b64encode(body).decode('ascii'), grid_mm=h, note=note)
        report.append((key, st['faces'], round(ch['a2b_mean'], 2), round(ch['b2a_p95'], 2)))
        assert ch['b2a_mean'] < DEV_LIMIT_MM, '%s drifted %.1f mm off the original' % (key, ch['b2a_mean'])

    print('=== %s' % PARTS['wheel'])
    wheel = wheel_measures_from_scan()

    os.makedirs(VIEW, exist_ok=True)
    path = os.path.join(VIEW, 'meshes_rear.js')
    with open(path, 'w', encoding='utf-8') as f:
        f.write('/* Generated by %s - do not edit by hand.\n'
                % os.path.relpath(os.path.abspath(__file__), W.susp).replace('\\', '/'))
        f.write('   Physical rear shells, mm, frame as in geometry_rear.js. int16 verts then uint16 indices.\n')
        f.write('   Decode: pos = offset + scale * int16, tri = uint16 triplets. */\n')
        f.write('window.MESH_REAR = ')
        json.dump(dict(units='mm', side='both', parts=out, wheel=wheel), f, ensure_ascii=False, indent=1)
        f.write(';\n')
    kb = os.path.getsize(path) / 1024.0
    print('\nwrote %s  (%.1f KB)' % (path, kb))
    print('  %10s %8s %10s %10s' % ('part', 'tri', 'mean dev', 'p95 dev'))
    for r in report:
        print('  %10s %8d %8.2f mm %8.2f mm' % r)
    print('  %10d triangles in total' % sum(r[1] for r in report))
