"""Validate the kinematics solver against the scan, then sweep it through travel."""
import json
import os
import sys
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kinematics import from_hardpoints

np.set_printoptions(suppress=True, precision=2)
HERE = os.path.dirname(os.path.abspath(__file__))
hp = json.load(open(os.path.join(HERE, 'output', 'hardpoints.json'), encoding='utf-8'))
spin = np.array(next(r['axis'] for r in hp['points'] if r['id'] == 'wheel_centre'), float)

s = from_hardpoints(hp, spin_axis=spin)
print('kingpin length      %.2f mm' % s.k_len)
print('UCA ball circle     r=%.2f mm  centre=%s' % (s.r_u, np.round(s.c_u, 1)))
print('LCA ball circle     r=%.2f mm  centre=%s' % (s.r_l, np.round(s.c_l, 1)))
print('LCA shock circle    r=%.2f mm' % s.rs_l)
print('shock closed length %.2f mm' % s.shock0)

ref = s.solve(0.0)
print('\n=== reference pose reproduces the scan? ===')
for k, v in (('ball_lower', 'bj_lower'), ('ball_upper', 'bj_upper'),
             ('wheel_centre', 'wheel_centre'), ('shock_lower', 'shock_lower_lca')):
    p = {r['id']: np.array(r['xyz'], float) for r in hp['points']}[v]
    print('  %-13s vs %-18s delta = %5.2f mm' % (k, v, np.linalg.norm(ref[k] - p)))
print('  shock_length    %.2f mm (scan %.2f)' % (ref['shock_length'], s.shock0))
print('  SAI %.2f caster %.2f camber %.2f toe %.2f'
      % (ref['sai_deg'], ref['caster_deg'], ref['camber_deg'], ref['toe_deg']))

lo, hi = s.reachable()
print('\n=== travel window (lower arm angle, deg) ===')
print('  lower-arm window: %.2f deg (bump) .. %.2f deg (droop)' % (np.degrees(lo), np.degrees(hi)))
print('  wheel vs frame: %.1f mm of droop (wheel down) .. %.1f mm of bump (wheel up)'
      % (-s.solve(hi)['travel_mm'], s.solve(lo)['travel_mm']))

print('\n=== sweep ===')
print('  %7s %8s %8s %8s %8s %8s %8s %9s %9s'
      % ('th_l', 'travel', 'SAI', 'caster', 'camber', 'toe', 'shockL', 'dTrack', 'dCaster'))
for t in np.linspace(lo, hi, 13):
    r = s.solve(t)
    if r is None:
        continue
    print('  %7.2f %8.1f %8.2f %8.2f %8.2f %8.2f %8.1f %9.1f %9.2f'
          % (np.degrees(t), r['travel_mm'], r['sai_deg'], r['caster_deg'],
             r['camber_deg'], r['toe_deg'], r['shock_length'],
             r['track_mm'] - ref['track_mm'], r['caster_deg'] - ref['caster_deg']))

print('\n=== caster vs the 4.0 deg reference across the travel window ===')
cs = [s.solve(t)['caster_deg'] for t in np.linspace(lo, hi, 400) if s.solve(t)]
ts = [s.solve(t)['travel_mm'] for t in np.linspace(lo, hi, 400) if s.solve(t)]
cs, ts = np.array(cs), np.array(ts)
print('  caster range %.2f .. %.2f deg over %.0f mm of wheel travel' % (cs.min(), cs.max(), ts.max() - ts.min()))
g = np.polyfit(ts, cs, 1)
print('  caster gradient %.3f deg per 25 mm of wheel-to-frame height' % (g[0] * 25))

print('\n=== inverse solves ===')
for dz in (-80, -60, -40, -20, 0, 20, 40):
    r = s.solve_wheel_height(s.w0[2] + dz)
    print('  wheel Z %+5.1f mm -> th_l %+6.2f deg  SAI %.2f caster %.2f camber %+.2f shock %.1f'
          % (dz, r['theta_l_deg'], r['sai_deg'], r['caster_deg'], r['camber_deg'], r['shock_length'])
          if r else '  wheel Z %+5.1f mm -> unreachable' % dz)

# the frame is the fixed body here, so the wheel dropping N mm is the same as the body
# rising N mm over a wheel on the ground - which is what a longer shock does
print('\n=== shock length -> ride height (wheel down == body up) ===')
print('  %10s %8s %10s %8s %8s %8s %8s' % ('added_mm', 'inches', 'lift_mm', 'SAI', 'caster', 'camber', 'toe'))
for inc in (0.0, 0.5, 1.0, 1.5, 2.0, 3.0):
    r = s.solve_shock_length(s.shock0 + inc * 25.4)
    if r is None:
        print('  %10.1f -> no closed pose' % (inc * 25.4))
        continue
    print('  %10.1f %8.2f %10.1f %8.2f %8.2f %8.2f %8.2f'
          % (inc * 25.4, inc, -r['travel_mm'], r['sai_deg'], r['caster_deg'],
             r['camber_deg'], r['toe_deg']))

print('\n=== where does the geometry match the 12.3 / 4.0 spec? ===')
best, bz = None, None
for dz in np.arange(-140, 60, 0.5):
    r = s.solve_wheel_height(s.w0[2] + dz)
    if r is None:
        continue
    e = (r['sai_deg'] - 12.3) ** 2 + (r['caster_deg'] - 4.0) ** 2
    if best is None or e < best:
        best, bz = e, r
print('  best fit at wheel Z %+.1f mm (body %+.1f mm): SAI %.2f caster %.2f camber %+.2f toe %.2f  shock %.1f mm'
      % (bz['travel_mm'], -bz['travel_mm'], bz['sai_deg'], bz['caster_deg'],
         bz['camber_deg'], bz['toe_deg'], bz['shock_length']))
print('  -> the scan sits about %.0f mm below the ride height where the spec angles hold'
      % (-bz['travel_mm']))

out = dict(reference=ref, window_deg=[float(np.degrees(lo)), float(np.degrees(hi))],
           bump_mm=float(s.solve(lo)['travel_mm']), droop_mm=float(s.solve(hi)['travel_mm']),
           caster_gradient_deg_per_25mm=round(float(g[0] * 25), 3),
           spec_pose=bz, shock_closed_mm=round(s.shock0, 2))
with open(os.path.join(HERE, 'output', 'kinematics.json'), 'w', encoding='utf-8') as f:
    json.dump(out, f, ensure_ascii=False, indent=2, default=lambda a: np.asarray(a).tolist())
print('\nwrote', os.path.join(HERE, 'output', 'kinematics.json'))
