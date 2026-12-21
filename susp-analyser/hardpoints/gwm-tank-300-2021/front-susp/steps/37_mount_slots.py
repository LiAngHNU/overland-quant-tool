"""Measure the eccentric-bolt slots in the chassis LCA brackets and where the arm sits in them.

Each lower-arm pivot passes through two bracket plates.  Looking along the pivot (X), the
slot through each plate is an obround whose long axis lies roughly lateral; the arm's steel
sleeve is a circle inside it, so the bolt centre can travel +-(a + r_slot - r_sleeve) from the
slot centre.  The scanned hard point gives where the arm currently sits in that travel.

The inner slot wall is a cylinder extruded along X, so its face normals lie in the YZ plane;
the flared chamfer ring around the mouth tilts toward +-X and is filtered out by |Nx| < 0.12.
Where a plate only exposes its chamfer (rear mount, forward plate), an outer fit is kept as
a consistency check but not used for the travel.

Writes output/mount_slots.json, which 40_check_kin.py embeds into kinematics.json and
41_export_js.py exports as GEO.lca_adjust.
"""
import json
import os
import sys
import numpy as np
from scipy.optimize import least_squares

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'tools'))
import workspace  # noqa: E402
W = workspace.use(__file__)
from bore import face_data, circle_fit_ls  # noqa: E402

np.set_printoptions(suppress=True, precision=2)
HP = json.load(open(os.path.join(W.out, 'hardpoints.json'), encoding='utf-8'))
P = {r['id']: np.array(r['xyz'], float) for r in HP['points'] if r['xyz']}

Cc, Nc = face_data('chassis')
Cl, Nl = face_data('lca')

BOX = (64.0, 45.0, 35.0)          # X, Y, Z half-extents around the pivot hard point
TIGHT = (22.0, 14.0)              # Y, Z half-extents of the slot mouth itself (drops stray faces)
RADIAL = 26.0                     # YZ reach around the hard point for plate faces
BIN = 3.0                         # X bin width when separating the two bracket plates
MIN_FACES = 60                    # a bin this full belongs to a plate wall, not a stray face
SPLIT = 20.0                      # plates closer than this in X are treated as one wall
NX_WALL = 0.30                    # wall faces: normal nearly perpendicular to the bore axis
NX_INNER = 0.12                   # inner slot wall: no chamfer tilt at all
R_SLOT = (8.0, 9.3)               # inner slot wall radius (sleeve clearance)
R_OUTER = (9.6, 12.0)             # outer chamfer ring, diagnostic only
A_SLOT = (4.0, 14.0)              # straight-half length of the obround
PHI = (-0.3, 0.3)                 # slot tilt from +Y toward +Z, radians
TOLS = (1.2, 0.8, 0.5)


def stadium_res(p, Q):
    cy, cz, phi, a, r = p
    c, s = np.cos(phi), np.sin(phi)
    dy, dz = Q[:, 0] - cy, Q[:, 1] - cz
    u = dy * c + dz * s
    v = -dy * s + dz * c
    uc = np.clip(u, -a, a)
    return np.hypot(u - uc, v) - r


def fit_stadium(Q, seed, r_bounds):
    x0 = np.array([seed[0], seed[1], 0.0, 8.8, 0.5 * (r_bounds[0] + r_bounds[1])])
    lb = np.array([seed[0] - 15, seed[1] - 15, PHI[0], A_SLOT[0], r_bounds[0]])
    ub = np.array([seed[0] + 15, seed[1] + 15, PHI[1], A_SLOT[1], r_bounds[1]])
    mask = np.ones(len(Q), bool)
    sol = None
    for tol in TOLS:
        sol = least_squares(stadium_res, x0, args=(Q[mask],), bounds=(lb, ub),
                            loss='soft_l1', f_scale=0.35, xtol=1e-12, ftol=1e-12)
        x0 = sol.x
        res = np.abs(stadium_res(sol.x, Q))
        keep = res <= tol
        if keep.sum() < 20:
            break
        mask = keep
    res = stadium_res(sol.x, Q)
    return dict(cy=float(sol.x[0]), cz=float(sol.x[1]), phi_deg=float(np.degrees(sol.x[2])),
                a=float(sol.x[3]), r=float(sol.x[4]), n_in=int(mask.sum()), n=int(len(Q)),
                frac=float(mask.sum()) / max(1, len(Q)),
                rms=float(np.sqrt(np.mean(res[mask] ** 2))) if mask.any() else float('nan'),
                inlier_tol=TOLS[-1]), mask


def plate_clusters(px):
    cx, cy, cz = px
    inbox = ((np.abs(Cc[:, 0] - cx) <= BOX[0]) & (np.abs(Cc[:, 1] - cy) <= BOX[1]) &
             (np.abs(Cc[:, 2] - cz) <= BOX[2]))
    wall = inbox & (np.abs(Nc[:, 0]) < NX_WALL)
    wall &= np.hypot(Cc[:, 1] - cy, Cc[:, 2] - cz) < RADIAL
    idx = np.where(wall)[0]
    x0 = cx - BOX[0]
    nb = int(round(2 * BOX[0] / BIN))
    bins = np.clip(np.floor((Cc[idx, 0] - x0) / BIN).astype(int), 0, nb - 1)
    cnt = np.bincount(bins, minlength=nb)
    hot = np.where(cnt >= MIN_FACES)[0]
    runs = []
    step = max(1, int(round(SPLIT / BIN)))
    for b in hot:
        if runs and b - runs[-1][-1] <= step + 1:
            runs[-1].append(b)
        else:
            runs.append([b])
    return [idx[np.isin(bins, run)] for run in runs]


def measure_mount(name, hid):
    px = P[hid]
    print('\n=== %s  hard point %s ===' % (name, np.round(px, 2)))
    plates = []
    for sel in plate_clusters(px):
        X = Cc[sel]
        inner_sel = sel[np.abs(Nc[sel, 0]) < NX_INNER]
        Xi = Cc[inner_sel]
        Xi = Xi[(np.abs(Xi[:, 1] - px[1]) <= TIGHT[0]) & (np.abs(Xi[:, 2] - px[2]) <= TIGHT[1])]
        rec = dict(x_cluster=[round(float(X[:, 0].min()), 1), round(float(X[:, 0].max()), 1)],
                   n_faces=int(len(X)))
        if len(Xi) >= 60:
            fit, mask = fit_stadium(Xi[:, 1:3], px[1:3], R_SLOT)
            xin = Xi[mask, 0]
            rec['inner'] = fit
            rec['inner_x_range'] = [round(float(xin.min()), 1), round(float(xin.max()), 1)]
            valid = (fit['frac'] >= 0.5 and fit['rms'] < 0.30 and
                     fit['r'] < R_SLOT[1] - 0.05 and fit['a'] < A_SLOT[1] - 0.1)
        else:
            valid = False
        if valid:
            fit = rec['inner']
            print('  plate x=[%.1f, %.1f]  inner wall x=[%.1f, %.1f]  n=%d' %
                  (rec['x_cluster'][0], rec['x_cluster'][1],
                   rec['inner_x_range'][0], rec['inner_x_range'][1], fit['n']))
            print('    c=(%.2f, %.2f)  tilt %.2f deg  a=%.2f  r=%.2f  %d/%d inliers  rms %.3f' %
                  (fit['cy'], fit['cz'], fit['phi_deg'], fit['a'], fit['r'],
                   fit['n_in'], fit['n'], fit['rms']))
        else:
            outer, omask = fit_stadium(X[:, 1:3], px[1:3], R_OUTER)
            rec['outer_only'] = outer
            print('  plate x=[%.1f, %.1f]  n=%d  (no clean inner wall)' %
                  (rec['x_cluster'][0], rec['x_cluster'][1], len(X)))
            print('    outer chamfer: c=(%.2f, %.2f)  tilt %.2f deg  a=%.2f  r=%.2f  %d/%d  rms %.3f' %
                  (outer['cy'], outer['cz'], outer['phi_deg'], outer['a'], outer['r'],
                   outer['n_in'], outer['n'], outer['rms']))
        plates.append(rec)

    inner = [p for p in plates if 'outer_only' not in p]
    if not inner:
        raise RuntimeError('%s: no plate shows a clean inner slot wall' % name)
    w = np.array([p['inner']['n_in'] for p in inner], float)
    cy = float(np.sum(w * [p['inner']['cy'] for p in inner]) / w.sum())
    cz = float(np.sum(w * [p['inner']['cz'] for p in inner]) / w.sum())
    phi = float(np.sum(w * [np.radians(p['inner']['phi_deg']) for p in inner]) / w.sum())
    a = float(np.sum(w * [p['inner']['a'] for p in inner]) / w.sum())
    r = float(np.sum(w * [p['inner']['r'] for p in inner]) / w.sum())
    axis = np.array([np.cos(phi), np.sin(phi)])

    # the arm's steel sleeve, measured on the LCA eyelet itself
    cx, y0, z0 = px
    inbox = ((np.abs(Cl[:, 0] - cx) <= 48) & (np.abs(Cl[:, 1] - y0) <= 14) &
             (np.abs(Cl[:, 2] - z0) <= 14))
    wall = inbox & (np.abs(Nl[:, 0]) < NX_WALL)
    near = np.hypot(Cl[:, 1] - y0, Cl[:, 2] - z0) < 12.0
    Xs = Cl[wall & near]
    Qs = Xs[:, 1:3]
    mask = np.ones(len(Qs), bool)
    for tol in (0.8, 0.5, 0.35):
        sy, sz, sr = circle_fit_ls(Qs[mask])
        keep = np.abs(np.hypot(Qs[:, 0] - sy, Qs[:, 1] - sz) - sr) <= tol
        if keep.sum() < 12:
            break
        mask = keep
    sy, sz, sr = circle_fit_ls(Qs[mask])
    sx = Xs[mask, 0]
    sres = np.hypot(Qs[mask, 0] - sy, Qs[mask, 1] - sz) - sr
    print('  sleeve bore: c=(%.2f, %.2f)  r=%.2f  x=[%.1f, %.1f]  %d/%d inliers  rms %.3f'
          % (sy, sz, sr, sx.min(), sx.max(), int(mask.sum()), len(Qs),
             float(np.sqrt(np.mean(sres ** 2)))))

    half = a + r - sr
    cur = float(np.dot(px[1:3] - np.array([cy, cz]), axis))
    cur_bore = float(np.dot(np.array([sy, sz]) - np.array([cy, cz]), axis))
    d = dict(inboard_sign='+s = inboard (+Y)',
             hardpoint=[round(float(v), 2) for v in px],
             slot_centre_yz=[round(cy, 2), round(cz, 2)],
             slot_axis_yz=[round(float(axis[0]), 6), round(float(axis[1]), 6)],
             slot_tilt_deg=round(float(np.degrees(phi)), 3),
             arc_half_mm=round(a, 2), slot_radius_mm=round(r, 2),
             slot_width_mm=round(2 * r, 2), slot_length_mm=round(2 * (a + r), 2),
             sleeve_radius_mm=round(float(sr), 2),
             sleeve_centre_yz=[round(float(sy), 2), round(float(sz), 2)],
             sleeve_x_range=[round(float(sx.min()), 1), round(float(sx.max()), 1)],
             sleeve_rms_mm=round(float(np.sqrt(np.mean(sres ** 2))), 3),
             half_travel_mm=round(float(half), 2), travel_mm=round(float(2 * half), 2),
             current_mm=round(cur, 2), current_from_bore_mm=round(cur_bore, 2),
             room_inboard_mm=round(float(half - cur), 2),
             room_outboard_mm=round(float(half + cur), 2),
             plates=plates)
    print('  -> centre (%.2f, %.2f)  axis (%.5f, %.5f)  tilt %.2f deg' %
          (cy, cz, axis[0], axis[1], np.degrees(phi)))
    print('     slot %.1f x %.1f mm, sleeve r=%.2f -> bolt travel +-%.2f mm (%.1f mm total)' %
          (2 * (a + r), 2 * r, sr, half, 2 * half))
    print('     arm sits at %+.2f mm from slot centre -> %+.2f mm inboard room, %+.2f mm outboard room'
          % (cur, half - cur, -(half + cur)))
    return d


def strip_arrays(o):
    if isinstance(o, dict):
        return {k: strip_arrays(v) for k, v in o.items() if k not in ('mask', 'plates_dbg')}
    if isinstance(o, (list, tuple)):
        return [strip_arrays(v) for v in o]
    if isinstance(o, (np.floating, np.integer)):
        return float(o) if isinstance(o, np.floating) else int(o)
    return o


out = dict(units='mm', inboard='+Y',
           note='obround slot in the two chassis bracket plates (YZ plane); bolt travel = '
                'arc half + slot radius - sleeve radius; s measured from slot centre along axis, '
                'positive inboard',
           front=measure_mount('LCA front mount', 'lca_front_chassis'),
           rear=measure_mount('LCA rear mount', 'lca_rear_chassis'))
with open(W.out_file('mount_slots.json'), 'w', encoding='utf-8') as f:
    json.dump(strip_arrays(out), f, ensure_ascii=False, indent=2, default=float)
print('\nwrote', W.out_file('mount_slots.json'))
