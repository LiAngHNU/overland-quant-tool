"""Validate the five-link live-axle solver against the scan, then sweep heave/roll."""
import json
import os
import sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'tools'))
import workspace  # noqa: E402
W = workspace.use(__file__)
from kinematics_rear import from_hardpoints  # noqa: E402

np.set_printoptions(suppress=True, precision=3)
hp = json.load(open(os.path.join(W.out, 'hardpoints.json'), encoding='utf-8'))
s = from_hardpoints(hp)
P = {r['id']: np.array(r['xyz'], float) for r in hp['points'] if r['xyz']}

print('link lengths   ul %.2f  ll %.2f  ur %.2f  lr %.2f  panhard %.2f'
      % tuple(s.L))
print('shock closed   L %.2f  R %.2f mm' % (s.shock0_L, s.shock0_R))

print('\n=== reference pose reproduces the scan? ===')
ref = s.solve(0.0, 0.0)
print('  max |link residual| %.2e mm   height error %.2e mm'
      % (ref['link_error_mm'], ref['height_error_mm']))
print('  wheel_L %s  wheel_R %s' % (np.round(ref['wheel_L'], 2), np.round(ref['wheel_R'], 2)))
print('  camber L %+.3f R %+.3f  toe L %+.3f R %+.3f  thrust %+.3f deg'
      % (ref['camber_L_deg'], ref['camber_R_deg'], ref['toe_L_deg'], ref['toe_R_deg'],
         ref['thrust_deg']))
print('  shock L %.2f R %.2f mm  track %.2f mm'
      % (ref['shock_L_mm'], ref['shock_R_mm'], ref['track_mm']))
d = hp['derived']
print('  vs hardpoints.json derived: camber_left %+.2f camber_right %+.2f toe_left %+.2f '
      'thrust %+.2f track %.1f'
      % (d['camber_left_deg'], d['camber_right_deg'], d['toe_left_deg'], d['thrust_deg'],
         d['track_mm']))
for k in ('ul', 'll', 'ur', 'lr'):
    pid = 'link_%s_rear_axle' % k
    p = P[pid] if k in ('ul', 'll') else P[pid] * np.array([1, -1, 1.0])
    print('  axle eye %s residual %.2e mm' % (pid, np.linalg.norm(ref['points'][k] - p)))

print('\n=== common travel (heave, both wheels) ===')
print('  %7s %8s %8s %8s %8s %8s %8s %8s %9s'
      % ('travel', 'camberL', 'camberR', 'toeL', 'toeR', 'thrust', 'shockL', 'roll', 'linkErr'))
for t in np.linspace(-200, 200, 9):
    r = s.solve_common(t)
    print('  %7.1f %8.3f %8.3f %8.3f %8.3f %8.3f %8.2f %8.3f %9.4f'
          % (t, r['camber_L_deg'], r['camber_R_deg'], r['toe_L_deg'], r['toe_R_deg'],
             r['thrust_deg'], r['shock_L_mm'], r['roll_deg'], r['link_error_mm']))

print('\n=== roll (left wheel up relative to right, mean travel 0) ===')
print('  %7s %8s %8s %8s %8s %8s %8s %8s %9s %9s'
      % ('diff', 'camberL', 'camberR', 'toeL', 'toeR', 'thrust', 'shockL', 'shockR', 'roll', 'linkErr'))
for df in np.linspace(-200, 200, 9):
    r = s.solve_roll(0.0, df)
    print('  %7.1f %8.3f %8.3f %8.3f %8.3f %8.3f %8.2f %8.2f %8.3f %9.4f'
          % (df, r['camber_L_deg'], r['camber_R_deg'], r['toe_L_deg'], r['toe_R_deg'],
             r['thrust_deg'], r['shock_L_mm'], r['shock_R_mm'], r['roll_deg'],
             r['link_error_mm']))

print('\n=== one-wheel bump (right wheel fixed at 0) ===')
print('  %7s %8s %8s %8s %8s %8s %8s %9s'
      % ('travelL', 'camberL', 'camberR', 'thrust', 'roll', 'dy', 'dx', 'linkErr'))
for t in np.linspace(-200, 200, 9):
    r = s.solve(t, 0.0)
    print('  %7.1f %8.3f %8.3f %8.3f %8.3f %8.3f %8.3f %9.4f'
          % (t, r['camber_L_deg'], r['camber_R_deg'], r['thrust_deg'], r['roll_deg'],
             r['d_mm'][1], r['d_mm'][0], r['link_error_mm']))

print('\n=== convergence over the full 41 x 41 travel grid, -200..200 mm ===')
ts = np.linspace(-200, 200, 41)
worst, worst_h, fails = 0.0, 0.0, 0
for tL in ts:
    for tR in ts:
        try:
            r = s.solve(tL, tR)
            e, h = r['link_error_mm'], r['height_error_mm']
            if not np.isfinite(e) or h > 1e-3:
                fails += 1
            worst, worst_h = max(worst, e), max(worst_h, h)
        except Exception:
            fails += 1
print('  max link residual %.3f mm (bushing strain), max height error %.2e mm, '
      'failed cells %d / %d' % (worst, worst_h, fails, len(ts) ** 2))

# rail travel range quoted to the UI: heave +-200 mm around the scan, shock check
print('\n=== shock length over the travel range ===')
sh = [(t, s.solve_common(t)['shock_L_mm']) for t in (-200, -100, 0, 100, 200)]
print('  common travel -> shock: ' + ', '.join('%+.0f:%.1f' % v for v in sh))
print('  shock range %.1f .. %.1f mm (scan closed %.1f)'
      % (min(v for _, v in sh), max(v for _, v in sh), s.shock0_L))

rng = [-200.0, 200.0]
samples = dict(
    heave=[s.solve_common(t)['link_error_mm'] for t in ts],
    roll=[s.solve_roll(0.0, d_)['link_error_mm'] for d_ in ts],
    corner=[s.solve(t, 0.0)['link_error_mm'] for t in ts])


def clean(v):
    if isinstance(v, dict):
        return {k: clean(x) for k, x in v.items()}
    if isinstance(v, (list, tuple, np.ndarray)):
        return [clean(x) for x in v]
    if isinstance(v, (float, np.floating)):
        return round(float(v), 4)
    return v


out = dict(
    reference={k: v for k, v in ref.items() if k not in ('travel_L_mm', 'travel_R_mm')},
    link_lengths_mm={n: round(float(L), 2) for n, L in zip(s.link_names, s.L)},
    shock_closed_mm=[round(s.shock0_L, 2), round(s.shock0_R, 2)],
    travel_range_mm=rng,
    grid_41x41_max_link_error_mm=round(float(worst), 4),
    grid_41x41_max_height_error_mm=round(float(worst_h), 8),
    grid_failures=int(fails),
    max_link_error_heave_mm=round(float(max(samples['heave'])), 4),
    max_link_error_roll_mm=round(float(max(samples['roll'])), 4),
    max_link_error_corner_mm=round(float(max(samples['corner'])), 4),
    travel_step=5.0,
)
with open(W.out_file('kinematics.json'), 'w', encoding='utf-8') as f:
    json.dump(clean(out), f, ensure_ascii=False, indent=2)
print('\nwrote', W.out_file('kinematics.json'))
