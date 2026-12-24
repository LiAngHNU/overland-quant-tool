"""Turn the scan STLs into a phone-sized set of translucent grey shells.

Each arm and the knuckle are mirrored onto the left side, decimated with
decimate.bilateral_grid, checked with a two-way surface distance, then quantised into a
base64 blob in viewer/meshes.js. The wheel contributes only its measured envelope.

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

# left-side animated shells, in the frame the hard points live in. The damper, the tie rod
# and the wheel are drawn procedurally, so they need no mesh here.
#
# The grids trade the two things that matter on a phone: the number of painter's-algorithm
# fills, and whether a cell is small enough that the mounting bores stay open. The arm
# bushing eyes measure r28-30 mm, so anything past ~15 mm closes them into a blob.
PARTS_OUT = [
    # key,      grid mm, notes
    ('knuckle',  11.0, 'carries both ball-joint sockets, i.e. the kingpin'),
    ('lca',      13.0, 'lower arm, both bushing eyes stay open'),
    ('uca',      11.0, 'upper arm'),
    ('bumpstop', 16.0, 'lower-arm bump stop, frame-mounted'),
]
DEV_LIMIT_MM = 3.4

# Grid sizes to price out with --grid. Painter's sort fills are the frame-rate limiter, so
# the aim is a few thousand triangles per shell; the sweep shows how far the bores survive.
SWEEP = (('uca', (10, 12, 14, 16, 20)),
         ('lca', (10, 12, 14, 16, 20)),
         ('knuckle', (8, 10, 12, 14, 17)))


def wheel_measures(V, centre, axis):
    """Tyre envelope read off the scan in (axial, radial) coordinates.

    A wheel STL is 730k triangles for a body of revolution whose meridian is two nested
    rings (tyre + rim), so a single closed section cannot describe it. What transfers to
    the viewer is the envelope: crown radius, bead-to-bead width, tread width and the rim
    flange radius, taken from the axial span and the radial histogram. The renderer lathes
    those, which keeps the wheel round under spin and leaves the hub visible through it.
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
                hub_radius_mm=round(float(np.percentile(rho, 0.5)), 1))






def to_left(V, F):
    """Most scan parts were cut from the left side already; only the wheel and the strut
    assembly come in on +Y, so mirror by measured sign rather than unconditionally."""
    V = np.asarray(V, float).copy()
    if V[:, 1].mean() > 0:
        V[:, 1] *= -1
        return V, np.asarray(F)[:, [0, 2, 1]], True
    return V, np.asarray(F), False



def quantise(V, F):
    """int16 per axis against the part bbox, uint16 indices -> one compact byte string."""
    lo, hi = V.min(0), V.max(0)
    scale = (hi - lo) / 32000.0
    q = np.round((V - lo) / scale).astype(np.int16)
    assert q.min() >= -32768 and q.max() <= 32767
    body = np.ascontiguousarray(q).tobytes() + np.ascontiguousarray(F.astype(np.uint16)).tobytes()
    return body, dict(offset=[round(float(x), 3) for x in lo],
                      scale=[round(float(x), 6) for x in scale],
                      nverts=int(len(V)), ntri=int(len(F)))


def build(key, h, verbose=True):
    V, F = load(key)
    V, F = to_left(V, F)[:2]
    n0 = len(F)
    t = time.time()
    V2, F2 = decimate(V, F, h)
    dt = time.time() - t
    st, q = stats(V2, F2), None
    ch = chamfer(V, F, V2, F2)
    if verbose:
        print('  %-8s h=%4.1f mm  %7d -> %5d tri (%4.1f%%)  %6.1fs' % (key, h, n0, st['faces'],
                                                                       100.0 * st['faces'] / n0, dt))
        print('           verts=%5d  area=%.0f cm2  bbox=%s' % (st['verts'], st['area_mm2'] / 100, st['bbox']))
        print('           open edges=%d  non-manifold=%d  pieces=%d' % (st['edge_bnd'], st['edge_bad'], st['comps']))
        print('           dev orig->new  mean %.2f  p95 %.2f  max %.2f mm' % (ch['a2b_mean'], ch['a2b_p95'], ch['a2b_max']))
        print('           dev new->orig  mean %.2f  p95 %.2f  max %.2f mm' % (ch['b2a_mean'], ch['b2a_p95'], ch['b2a_max']))
    return V2, F2, st, ch


def sweep(key, hs):
    V, F = to_left(*load(key))[:2]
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
    V, F, mirrored = to_left(*load('wheel'))
    ax = np.asarray(row['axis'], float) * (-1 if mirrored else 1)
    m = wheel_measures(V, row['xyz'], ax)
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
        body, meta = quantise(V2, F2)
        out[key] = dict(meta, blob=base64.b64encode(body).decode('ascii'), grid_mm=h, note=note)
        report.append((key, st['faces'], round(ch['a2b_mean'], 2), round(ch['b2a_p95'], 2)))
        assert ch['b2a_mean'] < DEV_LIMIT_MM, '%s drifted %.1f mm off the original' % (key, ch['b2a_mean'])

    print('=== %s' % PARTS['wheel'])
    wheel = wheel_measures_from_scan()

    os.makedirs(VIEW, exist_ok=True)
    path = os.path.join(VIEW, 'meshes.js')
    with open(path, 'w', encoding='utf-8') as f:
        f.write('/* Generated by %s - do not edit by hand.\n'
                % os.path.relpath(os.path.abspath(__file__), W.susp).replace('\\', '/'))
        f.write('   Left-side shells, mm, frame as in geometry.js. int16 verts then uint16 indices.\n')
        f.write('   Decode: pos = offset + scale * int16, tri = uint16 triplets. */\n')
        f.write('window.MESH = ')
        json.dump(dict(units='mm', side='left', parts=out, wheel=wheel), f, ensure_ascii=False, indent=1)
        f.write(';\n')
    kb = os.path.getsize(path) / 1024.0
    print('\nwrote %s  (%.1f KB)' % (path, kb))
    print('  %10s %8s %10s %10s' % ('part', 'tri', 'mean dev', 'p95 dev'))
    for r in report:
        print('  %10s %8d %8.2f mm %8.2f mm' % r)
    print('  %10d triangles in total' % sum(r[1] for r in report))


