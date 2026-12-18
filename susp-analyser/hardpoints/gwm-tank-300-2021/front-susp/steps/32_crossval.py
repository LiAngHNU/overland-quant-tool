"""Cross-validate the exported hard points and write output/validation.json.

Three independent checks per mounting point:
  1. the fitting residual on the part that owns the bore (rms, face count),
  2. a coaxial re-fit of the *mating* part's surface at the same location,
  3. distance + normal alignment of the nearest mating face (a real bolt/pocket
     gives a cylindrical wall whose normal is perpendicular to the bore axis).
Then the derived angles are compared with the reference spec (SAI 12.3, caster 4.0).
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
from primitives import fit_cylinder, _unit  # noqa: E402

np.set_printoptions(suppress=True, precision=2)
HP = json.load(open(os.path.join(W.out, 'hardpoints.json'), encoding='utf-8'))
P = {r['id']: np.array(r['xyz'], float) for r in HP['points'] if r['xyz']}
A = {r['id']: np.array(r['axis'], float) for r in HP['points'] if r['axis']}
SPEC = dict(sai_deg=12.3, caster_deg=4.0)

MATES = [('uca_front_chassis', 'chassis', 28.0),
         ('uca_rear_chassis', 'chassis', 28.0),
         ('lca_front_chassis', 'chassis', 29.0),
         ('lca_rear_chassis', 'chassis', 29.0),
         ('shock_upper_chassis', 'chassis', 22.0),
         ('shock_upper_chassis', 'strut', 22.0),
         ('shock_lower_lca', 'lca', 26.0),
         ('shock_lower_lca', 'strut', 26.0)]

_clouds = {}
# face_data reads the raw scan, where the strut and wheel are on the right side
_MIRRORED = {'strut', 'wheel'}


def cloud(key):
    if key not in _clouds:
        C, N = face_data(key)
        if key in _MIRRORED:
            C = C.copy(); C[:, 1] *= -1
            N = N.copy(); N[:, 1] *= -1
        _clouds[key] = (C, N)
    return _clouds[key]


def coaxial_fit(hid, key, r0):
    c, d = P[hid], _unit(A[hid])
    C, N = cloud(key)
    s = fit_cylinder(C, N, c, d, r0, r_tol=2.5, n_dot_max=0.42,
                     box=c, box_pad=np.full(3, 70.0), along_max=45.0)
    if not s or s['n'] < 300:
        return None
    q = s['a'] + s['d'] * float(np.dot(c - s['a'], s['d']))
    return dict(part=key, centre=[round(float(v), 1) for v in q], r=round(float(s['r']), 2),
                rms=round(float(s['rms']), 2), n=int(s['n']),
                d_centre_mm=round(float(np.linalg.norm(q - c)), 2),
                d_axis_deg=round(float(np.degrees(np.arccos(
                    np.clip(abs(float(np.dot(s['d'], d))), 0, 1)))), 2))


def nearest_wall(hid, key):
    """A coaxial bore shows up as a face whose normal is perpendicular to the axis."""
    c, d = P[hid], _unit(A[hid])
    C, N = cloud(key)
    q, i = cKDTree(C).query(c)
    n = N[i]
    return dict(part=key, dist_mm=round(float(q), 2),
                normal=[round(float(v), 2) for v in n],
                n_perp_to_axis=round(float(abs(np.dot(n, d))), 2))


print('=== mating-part checks ===')
checks = {}
for hid in sorted({m[0] for m in MATES}):
    ent = dict(centre=[round(float(v), 1) for v in P[hid]],
               axis=[round(float(v), 4) for v in _unit(A[hid])],
               owner_note=next(r['note'] for r in HP['points'] if r['id'] == hid),
               mates=[])
    for h2, key, r0 in MATES:
        if h2 == hid:
            f = coaxial_fit(hid, key, r0)
            if f:
                ent['mates'].append(f)
                print('  %-20s vs %-8s fit  dc=%5.2f mm da=%4.2f deg r=%.2f rms=%.2f n=%d'
                      % (hid, key, f['d_centre_mm'], f['d_axis_deg'], f['r'], f['rms'], f['n']))
            w = nearest_wall(hid, key)
            ent['mates'].append(dict(wall=w))
            print('  %-20s vs %-8s wall dist=%6.2f mm |n.axis|=%.2f (0 = coaxial cylinder)'
                  % (hid, key, w['dist_mm'], w['n_perp_to_axis']))
    checks[hid] = ent

print('\n=== derived geometry vs reference ===')
u = _unit(P['bj_upper'] - P['bj_lower'])
sai = float(np.degrees(np.arctan2(u[1], u[2])))
cas = float(np.degrees(np.arctan2(u[0], u[2])))
R = float(HP['derived']['tyre_radius_mm'])
z_ground = P['wheel_centre'][2] - R
t = (z_ground - P['bj_lower'][2]) / u[2]
g = P['bj_lower'] + t * u
print('  SAI    %.2f deg  (spec %.1f, delta %+.2f)' % (sai, SPEC['sai_deg'], sai - SPEC['sai_deg']))
print('  caster %.2f deg  (spec %.1f, delta %+.2f)' % (cas, SPEC['caster_deg'], cas - SPEC['caster_deg']))
print('  camber %.2f deg  toe %.2f deg  track %.0f mm  tyre R %.0f mm'
      % (HP['derived']['camber_deg'], HP['derived']['toe_deg'], HP['derived']['track_mm'], R))
print('  kingpin length %.1f mm, meets ground at X=%.1f Y=%.1f -> scrub radius %.1f mm'
      % (np.linalg.norm(P['bj_upper'] - P['bj_lower']), g[0], g[1], g[1] - P['wheel_centre'][1]))
print('  shock centre-to-centre %.1f mm  tie rod %.1f mm'
      % (HP['derived']['shock_length_mm'], HP['derived']['tie_rod_length_mm']))

# caster is measured against the scan frame's vertical, so a platform pitch adds to it
# directly; the frame's own horizontal flanges say how much pitch the scan carries.
Cc, Nc = cloud('chassis')
up = np.abs(Nc[:, 2]) > 0.995
Q = Cc[up]
pitch = []
for lo, hi in ((-19.7, -9.7), (15.2, 20.2), (-24.7, -19.7)):
    m = (Q[:, 2] >= lo) & (Q[:, 2] < hi)
    S = Q[m]
    if len(S) < 500:
        continue
    cx = np.median(S[:, 0])
    S = S[np.abs(S[:, 0] - cx) < 400]
    Aq = np.stack([S[:, 0], S[:, 1], np.ones(len(S))], 1)
    coef, *_ = np.linalg.lstsq(Aq, S[:, 2], rcond=None)
    pitch.append(float(np.degrees(coef[0])))
print('  frame horizontal flanges read pitch %s deg (scan platform tilt, biases caster)'
      % np.round(pitch, 2))

out = dict(spec=SPEC,
           sai_deg=round(sai, 2), caster_deg=round(cas, 2),
           sai_delta=round(sai - SPEC['sai_deg'], 2),
           caster_delta=round(cas - SPEC['caster_deg'], 2),
           camber_deg=HP['derived']['camber_deg'], toe_deg=HP['derived']['toe_deg'],
           track_mm=HP['derived']['track_mm'], tyre_radius_mm=R,
           kingpin_length_mm=round(float(np.linalg.norm(P['bj_upper'] - P['bj_lower'])), 1),
           kingpin_dir=[round(float(v), 4) for v in u],
           kingpin_ground=[round(float(g[0]), 1), round(float(g[1]), 1), round(z_ground, 1)],
           scrub_radius_mm=round(float(g[1] - P['wheel_centre'][1]), 1),
           shock_length_mm=HP['derived']['shock_length_mm'],
           tie_rod_length_mm=HP['derived']['tie_rod_length_mm'],
           scan_platform_pitch_deg=[round(p, 2) for p in pitch],
           points=checks)
with open(W.out_file('validation.json'), 'w', encoding='utf-8') as f:
    json.dump(out, f, ensure_ascii=False, indent=2)
print('\nwrote', W.out_file('validation.json'))
