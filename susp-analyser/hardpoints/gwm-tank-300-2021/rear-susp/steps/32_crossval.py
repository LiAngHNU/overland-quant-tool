"""Cross-validate the rear-suspension hard points and write output/validation.json.

Checks:
  1. left vs mirrored-right asymmetry of the per-side mounts (links, damper),
  2. proximity / cylindrical wall of the owner and mating scan around each mount,
  3. consistency of the derived geometry (camber, toe, thrust, lengths, track).
"""
import json
import os
import sys
import numpy as np
from scipy.spatial import cKDTree
import importlib.util

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'tools'))
import workspace  # noqa: E402
W = workspace.use(__file__)
from bore import face_data  # noqa: E402
from primitives import _unit  # noqa: E402

np.set_printoptions(suppress=True, precision=2)
HP = json.load(open(os.path.join(W.out, 'hardpoints.json'), encoding='utf-8'))
RAW = json.load(open(os.path.join(W.out, 'raw_fits.json'), encoding='utf-8'))
P = {r['id']: np.array(r['xyz'], float) for r in HP['points']}
A = {r['id']: np.array(r['axis'], float) for r in HP['points']}

spec = importlib.util.spec_from_file_location('ch5', os.path.join(HERE, '05_chassis.py'))
ch5 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ch5)
Cc, Nc = ch5.chassis_crop()
Cc = Cc.astype(np.float64)
Nc = Nc.astype(np.float64)

_clouds = {'chassis': (Cc, Nc)}
# raw right-side parts sit at +Y; the hard points are mirrored to the left, so mirror these clouds
_MIRRORED = {'link_ur', 'link_lr', 'shock', 'spring'}


def cloud(key):
    if key not in _clouds:
        C, N = face_data(key)
        if key in _MIRRORED:
            C = C.copy(); C[:, 1] *= -1
            N = N.copy(); N[:, 1] *= -1
        _clouds[key] = (C, N)
    return _clouds[key]


_trees = {}


def wall(hid, key):
    """Nearest scan face to the mount: a bolt/pocket wall sits ~bore radius away and is
    perpendicular to the bore axis."""
    c, d = P[hid], _unit(A[hid])
    C, N = cloud(key)
    if key not in _trees:
        _trees[key] = cKDTree(C)
    q, i = _trees[key].query(c)
    idx = np.asarray(_trees[key].query_ball_point(c, 12.0), int)
    perp = np.abs(N[idx] @ d) if len(idx) else np.array([abs(float(N[i] @ d))])
    return dict(part=key, dist_min_mm=round(float(q), 2),
                nearest_normal=[round(float(v), 2) for v in N[i]],
                n_within_12mm=int(len(idx)),
                frac_perp_12mm=round(float((perp < 0.35).mean()), 2))


print('=== left vs mirrored-right asymmetry ===')
asym = {}
for base in ('ul', 'll'):
    for eye in ('front', 'rear'):
        l = np.array(RAW['links'][base][eye]['centre'], float)
        rfit = RAW['links'][{'ul': 'ur', 'll': 'lr'}[base]][eye]
        r = np.array(rfit['centre'], float) * np.array([1, -1, 1.0])
        dl = l - r
        asym['%s_%s' % (base, eye)] = dict(left=[round(float(v), 2) for v in l],
                                           right_mirrored=[round(float(v), 2) for v in r],
                                           delta=[round(float(v), 2) for v in dl],
                                           dist_mm=round(float(np.linalg.norm(dl)), 2))
        print('  %-9s left %s  right(mir) %s  |d| %.2f mm' % (
            '%s_%s' % (base, eye), np.round(l, 1), np.round(r, 1), np.linalg.norm(dl)))
for eye in ('upper', 'lower'):
    key = ('ul', 'ur') if eye == 'upper' else ('ll', 'lr')
    dl = RAW['links'][key[0]]['length_mm'] - RAW['links'][key[1]]['length_mm']
    asym['length_%s_delta_mm' % eye] = round(float(dl), 2)
    print('  %s link length L %.2f R %.2f  delta %+.2f mm'
          % (eye, RAW['links'][key[0]]['length_mm'], RAW['links'][key[1]]['length_mm'], dl))

print('\n=== mount surface checks (owner / mating) ===')
MOUNTS = [('link_ul_front_chassis', ['link_ul', 'chassis']),
          ('link_ul_rear_axle', ['link_ul', 'axle']),
          ('link_ll_front_chassis', ['link_ll', 'chassis']),
          ('link_ll_rear_axle', ['link_ll', 'axle']),
          ('link_ur_front_chassis', ['link_ur', 'chassis']),
          ('link_ur_rear_axle', ['link_ur', 'axle']),
          ('link_lr_front_chassis', ['link_lr', 'chassis']),
          ('link_lr_rear_axle', ['link_lr', 'axle']),
          ('panhard_left_axle', ['panhard', 'axle']),
          ('panhard_right_chassis', ['panhard', 'chassis']),
          ('shock_upper_chassis', ['shock', 'chassis']),
          ('shock_lower_axle', ['shock', 'axle'])]
checks = {}
for hid, parts in MOUNTS:
    ent = dict(xyz=[round(float(v), 1) for v in P[hid]],
               axis=[round(float(v), 4) for v in _unit(A[hid])], surfaces=[])
    for key in parts:
        w = wall(hid, key)
        if w:
            ent['surfaces'].append(w)
            print('  %-22s %-8s dist_min=%6.2f  n@12mm=%5d frac_perp=%.2f  n=%s'
                  % (hid, key, w['dist_min_mm'], w['n_within_12mm'], w['frac_perp_12mm'],
                     w['nearest_normal']))
    checks[hid] = ent

print('\n=== derived geometry sanity ===')
d = HP['derived']
sp = _unit(np.array(d['wheel_spin_axis'], float))
cam = float(np.degrees(np.arcsin(sp[2])))
toe = float(np.degrees(np.arcsin(sp[0])))
thr = float(np.degrees(np.arctan2(sp[0], sp[1])))
print('  spin axis %s -> camber_L %+.2f  toe_L %+.2f  thrust %+.2f'
      % (np.round(sp, 4), cam, toe, thr))
ax = _unit(np.array(d['axle_housing_axis'], float))
ang = float(np.degrees(np.arccos(np.clip(abs(np.dot(ax, sp)), 0, 1))))
print('  axle housing vs wheel spin axis angle %.2f deg (housing roll %.2f yaw %.2f)'
      % (ang, d['axle_housing_roll_deg'], d['axle_housing_yaw_deg']))
chk = dict(camber_left_recalc=round(cam, 2), toe_left_recalc=round(toe, 2),
           thrust_recalc=round(thr, 2),
           camber_left_ok=abs(cam - d['camber_left_deg']) < 0.02,
           toe_left_ok=abs(toe - d['toe_left_deg']) < 0.02,
           thrust_ok=abs(thr - d['thrust_deg']) < 0.02,
           axle_vs_wheel_deg=round(ang, 2))
tr = float(P['wheel_centre'][1] * 2)
print('  track from wheel centre %.1f mm (file %.1f)' % (tr, d['track_mm']))
print('  shock length %.2f mm (file %.1f), panhard %.2f (file %.1f)'
      % (np.linalg.norm(P['shock_upper_chassis'] - P['shock_lower_axle']), d['shock_length_mm'],
         np.linalg.norm(P['panhard_right_chassis'] - P['panhard_left_axle']), d['panhard_length_mm']))
print('  link lengths from hard points: ul %.2f ur %.2f ll %.2f lr %.2f'
      % tuple(np.linalg.norm(P['link_%s_rear_axle' % k] - P['link_%s_front_chassis' % k])
              for k in ('ul', 'ur', 'll', 'lr')))
chk['track_from_point_mm'] = round(tr, 1)
chk['shock_len_mm'] = round(float(np.linalg.norm(P['shock_upper_chassis'] - P['shock_lower_axle'])), 2)
chk['panhard_len_mm'] = round(float(np.linalg.norm(P['panhard_right_chassis'] - P['panhard_left_axle'])), 2)

out = dict(asymmetry=asym, mounts=checks, derived=chk,
           fit_quality={k: dict(rms=v['rms'], n=v['n'], r=v['r'])
                        for k, v in [('link_ul_front', RAW['links']['ul']['front']),
                                     ('link_ul_rear', RAW['links']['ul']['rear']),
                                     ('link_ur_front', RAW['links']['ur']['front']),
                                     ('link_ur_rear', RAW['links']['ur']['rear']),
                                     ('link_ll_front', RAW['links']['ll']['front']),
                                     ('link_ll_rear', RAW['links']['ll']['rear']),
                                     ('link_lr_front', RAW['links']['lr']['front']),
                                     ('link_lr_rear', RAW['links']['lr']['rear']),
                                     ('panhard_left', RAW['panhard']['left']),
                                     ('panhard_right', RAW['panhard']['right'])]})
with open(W.out_file('validation.json'), 'w', encoding='utf-8') as f:
    json.dump(out, f, ensure_ascii=False, indent=2)
print('\nwrote', W.out_file('validation.json'))
