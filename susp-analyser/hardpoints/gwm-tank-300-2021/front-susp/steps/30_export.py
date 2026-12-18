"""Consolidate, mirror the +Y parts to the left, derive angles, export.

Datum = 悬架_底盘_安装基准 scan frame (mm): X +rearward, Y +right, Z +up, X=0 at the
front axle centreline, Z=0 at hub height. Everything is reported for the LEFT side.
"""
import json
import os
import sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'tools'))
import workspace  # noqa: E402
W = workspace.use(__file__)
from mesh import load, PARTS  # noqa: E402
from bore import face_data  # noqa: E402
from primitives import fit_cylinder, _unit  # noqa: E402

OUT = W.out
MIR = os.path.join(OUT, 'stl_left')
np.set_printoptions(suppress=True)


def fit(key, ctr, half, d0, r0, along_max=None, r_tol=1.8, nd=0.42):
    C, N = face_data(key)
    return fit_cylinder(C, N, np.asarray(ctr, float), np.asarray(d0, float), r0,
                        r_tol=r_tol, n_dot_max=nd, box=np.asarray(ctr, float),
                        box_pad=np.asarray(half, float), along_max=along_max)


def spin_axis():
    """Wheel spin axis from circle centres fitted independently in Y bands."""
    V, F = load('wheel')
    Vm = V.copy(); Vm[:, 1] *= -1
    tri = np.cross(Vm[F[:, 1]] - Vm[F[:, 0]], Vm[F[:, 2]] - Vm[F[:, 0]])
    ln = np.linalg.norm(tri, axis=1)
    ok = ln > 1e-9
    Nw = tri[ok] / ln[ok][:, None]
    Cw = Vm[F].astype(float).mean(1)[ok]
    e = np.array([0, 1, 0.0])
    pts = []
    for y0 in range(-900, -690, 25):
        m = (Cw[:, 1] > y0) & (Cw[:, 1] <= y0 + 25) & (np.abs(Nw @ e) < 0.30)
        if m.sum() < 400:
            continue
        P = Cw[m]
        rho = np.hypot(P[:, 0], P[:, 2] - 28.75)
        band = rho > 330
        if band.sum() < 120:
            continue
        Q = P[band]
        # least-squares circle in the X-Z plane
        A = np.stack([2 * Q[:, 0], 2 * (Q[:, 2] - 28.75), np.ones(len(Q))], 1)
        s, *_ = np.linalg.lstsq(A, Q[:, 0] ** 2 + (Q[:, 2] - 28.75) ** 2, rcond=None)
        pts.append([s[0], y0 + 12.5, s[1] + 28.75, np.sqrt(max(s[2] + s[0] ** 2 + s[1] ** 2, 0))])
    pts = np.array(pts)
    Y = pts[:, 1]
    cx = np.polyfit(Y, pts[:, 0], 1)
    cz = np.polyfit(Y, pts[:, 2], 1)
    d = _unit(np.array([cx[0], 1.0, cz[0]]))
    y_ref = -805.0
    c = np.array([np.polyval(cx, y_ref), y_ref, np.polyval(cz, y_ref)])
    return c, d, pts


def mirror_stl(key, path):
    """Negate Y and swap two vertices per triangle so faces stay outward."""
    V, F = load(key)
    Vm = V.copy(); Vm[:, 1] *= -1
    Fm = F[:, [0, 2, 1]]
    n = len(Fm)
    out = np.zeros((n, 50), np.uint8)
    tri = Vm[Fm].astype('<f4')
    nt = np.cross(Vm[Fm[:, 1]] - Vm[Fm[:, 0]], Vm[Fm[:, 2]] - Vm[Fm[:, 0]])
    ln = np.maximum(np.linalg.norm(nt, axis=1), 1e-12)
    out[:, 0:12] = np.ascontiguousarray(nt / ln[:, None], dtype='<f4').view(np.uint8)
    out[:, 12:48] = np.ascontiguousarray(tri, dtype='<f4').reshape(n, 9).view(np.uint8)
    with open(path, 'wb') as f:
        f.write(b'\0' * 80 + np.array([n], '<u4').tobytes())
        f.write(out.tobytes())


HP = [
    # id, name_cn, part, centre, axis, quality note
    ('uca_front_chassis', '上控制臂-车架 前安装点', 'uca', (-154.9, -426.0, 448.1), (-0.997, 0.009, 0.078), 'bushing bore r=27.7, rms 0.57, 7227 faces'),
    ('uca_rear_chassis',  '上控制臂-车架 后安装点', 'uca', (86.0, -410.5, 380.3),   (-0.996, -0.069, 0.060), 'bushing bore r=28.8, rms 0.52, 6720 faces'),
    ('lca_front_chassis', '下控制臂-车架 前安装点', 'lca', (-237.4, -350.7, -52.7), (-1.000, 0.007, 0.008), 'bushing bore r=29.9, rms 0.48, 17213 faces'),
    ('lca_rear_chassis',  '下控制臂-车架 后安装点', 'lca', (196.3, -356.0, -49.6),  (1.000, -0.004, -0.010), 'bushing bore r=30.2, rms 0.36, 12582 faces'),
    ('shock_upper_chassis', '减振器-车架 上安装点', 'shockbrk', (-35.8, -493.8, 473.8), (-0.008, -0.126, -0.992), 'mount bushing axis, r=21.8, rms 0.43, 8570 faces'),
    ('shock_lower_lca',     '减振器-下控制臂 下安装点', 'shock', (-44.0, -549.0, -36.5), (1.0, 0.0, 0.0), 'eye bushing: 4 concentric circles r=7.2/13.1/18.0/26.4, rms<=0.45'),
    ('trod_outer_knuckle',  '转向拉杆外安装点(球头)', 'trod_end', (-144.2, -740.8, 43.6), None, 'rod-end stud axis x housing axis, gap 1.7 mm'),
    ('trod_inner_rack',     '转向拉杆内安装点(内拉杆球头)', 'gearbox', (-143.0, -394.0, 45.0), None, 'inside the bellows; Y is +/-25 mm, X/Z on the inner-rod axis'),
    ('wheel_centre',        '车轮中心(轮毂轴线)', 'wheel', None, None, 'fitted from the tyre band, see spin_axis'),
    # derived, not requested but needed by the visualiser
    ('bj_upper', '上球头中心(主销上端)', 'uca', (35.2, -616.5, 400.1), None, 'UCA ball joint: housing axis x stud axis, gap 0.2 mm'),
    ('bj_lower', '下球头中心(主销下端)', 'lca', (-11.9, -724.5, -82.8), None, 'LCA ball joint housing axis, SAI 12.7 / caster 5.2'),
]


def main():
    os.makedirs(OUT, exist_ok=True)
    os.makedirs(MIR, exist_ok=True)

    wc, wd, bands = spin_axis()
    print('wheel spin axis: c=%s d=%s' % (np.round(wc, 1), np.round(wd, 4)))
    print('  tyre band circle centres (%d bands):' % len(bands))
    for cx_, y_, cz_, r_ in bands:
        print('    Y=%7.1f  X=%7.2f  Z=%7.2f  R=%6.1f' % (y_, cx_, cz_, r_))

    rec = []
    for hid, cn, part, ctr, ax, note in HP:
        if hid == 'wheel_centre':
            ctr, ax = tuple(np.round(wc, 1)), tuple(np.round(wd, 4))
        rec.append(dict(id=hid, name_cn=cn, part=part,
                        xyz=None if ctr is None else [round(float(v), 1) for v in ctr],
                        axis=None if ax is None else [round(float(v), 4) for v in ax],
                        note=note))

    # ---- derived angles from the left-side hard points
    P = {r['id']: np.array(r['xyz'], float) for r in rec if r['xyz']}
    kp = _unit(P['bj_upper'] - P['bj_lower'])
    dz = abs(kp[2])
    sai = float(np.degrees(np.arctan2(abs(kp[1]), dz)))
    caster = float(np.degrees(np.arctan2(kp[0], dz)))
    camber = float(np.degrees(np.arcsin(np.clip(wd[2], -1, 1))))
    toe = float(np.degrees(np.arctan2(wd[0], wd[1])))
    # tie rod / control arm steering-plane checks
    tr = P['trod_outer_knuckle'] - P['trod_inner_rack']
    derived = dict(
        kingpin=dict(point=[round(v, 1) for v in P['bj_lower']],
                     dir=[round(v, 4) for v in kp],
                     length_mm=round(float(np.linalg.norm(P['bj_upper'] - P['bj_lower'])), 1)),
        sai_deg=round(sai, 2), caster_deg=round(caster, 2),
        camber_deg=round(camber, 2), toe_deg=round(toe, 2),
        track_mm=round(float(-2 * P['wheel_centre'][1]), 1),
        tyre_radius_mm=round(float(np.median(bands[:, 3])), 1),
        shock_length_mm=round(float(np.linalg.norm(P['shock_upper_chassis'] - P['shock_lower_lca'])), 1),
        tie_rod_length_mm=round(float(np.linalg.norm(tr)), 1),
        tie_rod_angle_from_lateral_deg=round(float(np.degrees(np.arctan2(
            abs(tr[2]), abs(tr[1])))), 2),
        uca_axis_tilt_deg=round(float(np.degrees(np.arctan2(
            abs(P['uca_rear_chassis'][2] - P['uca_front_chassis'][2]),
            abs(P['uca_rear_chassis'][0] - P['uca_front_chassis'][0])))), 2),
        lca_axis_tilt_deg=round(float(np.degrees(np.arctan2(
            abs(P['lca_rear_chassis'][2] - P['lca_front_chassis'][2]),
            abs(P['lca_rear_chassis'][0] - P['lca_front_chassis'][0])))), 2),
        reference_spec=dict(sai_deg=12.3, caster_deg=4.0),
    )
    print('\nderived:', json.dumps(derived, ensure_ascii=False, indent=2))

    payload = dict(
        datum='悬架_底盘_安装基准.stl scan frame',
        units='mm', handedness='left side (-Y); strut and wheel mirrored about Y=0',
        axes=dict(X='+rearward, X=0 at front steering axle centreline',
                  Y='+right, Y=0 vehicle centreline',
                  Z='+up, Z=0 at hub height'),
        side='left', points=rec, derived=derived)
    with open(os.path.join(OUT, 'hardpoints.json'), 'w', encoding='utf-8') as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
    with open(os.path.join(OUT, 'hardpoints.csv'), 'w', encoding='utf-8-sig') as f:
        f.write('id,name_cn,part,x_mm,y_mm,z_mm,ax,ay,az,note\n')
        for r in rec:
            x = r['xyz'] or ['', '', '']
            a = r['axis'] or ['', '', '']
            f.write('%s,%s,%s,%s,%s,%s,%s,%s,%s,"%s"\n' % (
                r['id'], r['name_cn'], r['part'], x[0], x[1], x[2], a[0], a[1], a[2], r['note']))
    print('\nwrote', os.path.join(OUT, 'hardpoints.json'))

    # ---- unified left-side mesh set
    for key, fname in PARTS.items():
        src = os.path.join(W.ref, fname)
        dst = os.path.join(MIR, fname)
        V, F = load(key)
        if V[:, 1].min() >= 0 and key != 'chassis':
            mirror_stl(key, dst)
            print('  mirrored -> %s' % fname)
        else:
            if not os.path.exists(dst):
                import shutil
                shutil.copyfile(src, dst)


if __name__ == '__main__':
    main()
