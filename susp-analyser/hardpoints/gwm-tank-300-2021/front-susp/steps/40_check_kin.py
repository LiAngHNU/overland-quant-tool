"""Validate the kinematics solver against the scan, then sweep it through travel."""
import json
import os
import sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'tools'))
import workspace  # noqa: E402
W = workspace.use(__file__)
from kinematics import from_hardpoints  # noqa: E402

np.set_printoptions(suppress=True, precision=2)
hp = json.load(open(os.path.join(W.out, 'hardpoints.json'), encoding='utf-8'))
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

# Diagnostic only: a lift kit is quoted as ride height gained over the wheel, not as
# extra shock length, so this inverse is not what the presets use - see the block below.
print('\n=== [diagnostic] shock length -> ride height (not used for presets) ===')
print('  %10s %8s %10s %8s %8s %8s %8s' % ('added_mm', 'inches', 'lift_mm', 'SAI', 'caster', 'camber', 'toe'))
for inc in (0.0, 0.5, 1.0, 1.5, 2.0, 3.0):
    r = s.solve_shock_length(s.shock0 + inc * 25.4)
    if r is None:
        print('  %10.1f -> no closed pose' % (inc * 25.4))
        continue
    print('  %10.1f %8.2f %10.1f %8.2f %8.2f %8.2f %8.2f'
          % (inc * 25.4, inc, -r['travel_mm'], r['sai_deg'], r['caster_deg'],
             r['camber_deg'], r['toe_deg']))

# Factory ride height = the wheel-to-frame height where the four alignment angles best
# match the service spec. Equal weight on each, all in degrees.
# Caster/SAI are quoted in degrees, camber/toe in minutes of arc.
ALIGN = dict(sai_deg=(12.3, 30 / 60), caster_deg=(4.0, 30 / 60),
             camber_deg=(11 / 60, 30 / 60), toe_deg=(5 / 60, 5 / 60))
MINUTES = dict(sai_deg=False, caster_deg=False, camber_deg=True, toe_deg=True)
TARGET = {k: v[0] for k, v in ALIGN.items()}
BAND = {k: v[1] for k, v in ALIGN.items()}

def _spec_txt(k):
    return ('%.2f' % TARGET[k]) if not MINUTES[k] else ('%d\'' % round(TARGET[k] * 60))

print('\n=== factory ride height: equal-weight fit on all four alignment angles ===')
best, bz, scan_err = None, None, None
for dz in np.arange(-160, 60, 0.25):
    r = s.solve_wheel_height(s.w0[2] + dz)
    if r is None:
        continue
    e = sum((r[k] - TARGET[k]) ** 2 for k in TARGET)
    if best is None or e < best:
        best, bz = e, r
scan_err = sum((ref[k] - TARGET[k]) ** 2 for k in TARGET)
print('  %12s %10s %10s %11s %10s' % ('', 'target', 'band+-', 'scan pose', 'fit pose'))
for k, lab in (('sai_deg', 'SAI'), ('caster_deg', 'caster'), ('camber_deg', 'camber'), ('toe_deg', 'toe')):
    band = '%d\'' % round(BAND[k] * 60) if MINUTES[k] else '%.1f' % BAND[k]
    print('  %12s %10s %10s %11.2f %10.2f   %s'
          % (lab, _spec_txt(k), band, ref[k], bz[k],
             'in' if abs(bz[k] - TARGET[k]) <= BAND[k] else 'OUT'))
print('  sum of squared error: scan %.4f -> fit %.4f (all four in band: %s)'
      % (scan_err, best, all(abs(bz[k] - TARGET[k]) <= BAND[k] for k in TARGET)))
lift0 = -bz['travel_mm']
print('  -> factory pose: wheel %.1f mm below frame reference (body %+.1f mm vs the scan)'
      % (bz['travel_mm'], lift0))
print('  -> shock centre-to-centre there is %.1f mm (%+.1f mm vs the scanned %.1f mm)'
      % (bz['shock_length'], bz['shock_length'] - ref['shock_length'], ref['shock_length']))

# A lift kit is quoted as ride height gained over the *factory* kerb height, and the
# frame is the fixed body here, so N mm of lift is simply N mm of wheel-down travel
# measured from the fitted factory pose - the shock length that follows is an output.
lift_of = lambda tr: bz['travel_mm'] - tr          # travel is wheel-up, lift is wheel-down
lift_lo, lift_hi = lift_of(s.solve(lo)['travel_mm']), lift_of(s.solve(hi)['travel_mm'])
print('\n=== lift presets as wheel-end ride height over factory ===')
print('  reachable lift: %+.1f mm (compressed) .. %+.1f mm (rebounded)'
      % (min(lift_lo, lift_hi), max(lift_lo, lift_hi)))
print('  %7s %8s %8s %8s %8s %8s %8s %9s' % ('inches', 'lift_mm', 'travel', 'SAI', 'caster', 'camber', 'toe', 'shockL'))
lifts = {}
for inc in (0.0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0):
    lm = inc * 25.4
    r = s.solve_wheel_height(s.w0[2] + bz['travel_mm'] - lm)
    if r is None:
        print('  %7.1f -> unreachable' % inc)
        continue
    lifts['%.1f' % inc] = dict(inch=inc, lift_mm=round(lm, 1),
                               **{k: round(float(r[k]), 4) for k in TARGET},
                               shock_length=round(float(r['shock_length']), 2),
                               track_mm=round(float(r['track_mm']), 2))
    print('  %7.1f %8.1f %8.1f %8.2f %8.2f %8.2f %8.2f %9.1f'
          % (inc, lm, r['travel_mm'], r['sai_deg'], r['caster_deg'],
             r['camber_deg'], r['toe_deg'], r['shock_length']))

# Eccentric-bolt slots, measured in 37_mount_slots.py, define the horizontal adjustment range
# of the two lower-arm pivots.  A zero offset from the measured position must reproduce the
# fixed-pivot solver exactly, otherwise the adjustment maths is wrong.
slot_path = os.path.join(W.out, 'mount_slots.json')
lca_adjust = None
if os.path.isfile(slot_path):
    slots = json.load(open(slot_path, encoding='utf-8'))
    keys = ('slot_centre_yz', 'slot_axis_yz', 'half_travel_mm', 'current_mm',
            'slot_length_mm', 'slot_width_mm', 'sleeve_radius_mm',
            'room_inboard_mm', 'room_outboard_mm')
    lca_adjust = {k: {kk: slots[k][kk] for kk in keys} for k in ('front', 'rear')}
    s_zero = from_hardpoints(hp, spin_axis=spin, adjust=slots,
                             shift={k: slots[k]['current_mm'] for k in ('front', 'rear')})
    r_zero = s_zero.solve(0.0)
    print('\n=== eccentric-bolt shift reproduces the fixed-pivot solve at zero offset ===')
    for k in ('ball_lower', 'ball_upper', 'wheel_centre', 'shock_lower', 'kingpin'):
        print('  %-13s delta = %.2e mm' % (k, np.linalg.norm(r_zero[k] - ref[k])))
    print('  SAI %.2f caster %.2f camber %.2f toe %.2f' %
          (r_zero['sai_deg'], r_zero['caster_deg'], r_zero['camber_deg'], r_zero['toe_deg']))

out = dict(reference=ref, window_deg=[float(np.degrees(lo)), float(np.degrees(hi))],
           bump_mm=float(s.solve(lo)['travel_mm']), droop_mm=float(s.solve(hi)['travel_mm']),
           caster_gradient_deg_per_25mm=round(float(g[0] * 25), 3),
           spec_pose=bz, shock_closed_mm=round(s.shock0, 2),
           align={k: dict(target_deg=round(TARGET[k], 6), tol_deg=round(BAND[k], 6),
                          as_minutes=MINUTES[k], scan_deg=round(float(ref[k]), 4),
                          fit_deg=round(float(bz[k]), 4)) for k in TARGET},
           factory_lift_mm=round(float(lift0), 2),
           lift_range_mm=[round(float(min(lift_lo, lift_hi)), 1), round(float(max(lift_lo, lift_hi)), 1)],
           lifts=lifts, lca_adjust=lca_adjust)
with open(W.out_file('kinematics.json'), 'w', encoding='utf-8') as f:
    json.dump(out, f, ensure_ascii=False, indent=2, default=lambda a: np.asarray(a).tolist())
print('\nwrote', W.out_file('kinematics.json'))
