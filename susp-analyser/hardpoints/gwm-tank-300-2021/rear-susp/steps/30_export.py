"""Consolidate the rear fits, mirror the +Y parts to the left, derive geometry, export.

Datum = 悬架_底盘_安装基准 scan frame (mm): X +rearward, Y +right, Z +up,
X=0 at the front steering-axle centreline, Z=0 at hub height. Everything is reported
in the LEFT-side convention (Y <= 0):
  * left links and the left wheel were scanned on -Y and are reported as measured;
  * right links, damper and halfshaft were scanned on +Y and are mirrored about Y=0;
  * the panhard rod links the left axle bracket to the right chassis bracket, so it is
    a single cross-car part and its two eyes are kept as measured (not mirrored).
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

OUT = W.out
MIR = os.path.join(OUT, 'stl_left')
np.set_printoptions(suppress=True, precision=3)

# rear parts that take part in the five-link model / visualisation
REAR_PARTS = ['chassis', 'axle', 'link_ul', 'link_ll', 'link_ur', 'link_lr',
              'panhard', 'shock', 'spring', 'halfshaft', 'wheel', 'bumpstop']
# parts that span both sides (or already sit on the left) and must not be mirrored
KEEP = {'chassis', 'axle', 'panhard', 'wheel', 'link_ul', 'link_ll', 'bumpstop'}


def mirror_pt(p):
    return [float(p[0]), -float(p[1]), float(p[2])]


def canon_ax(a, canon):
    """Unit direction with component `canon` positive."""
    v = np.asarray(a, float)
    v = v / np.linalg.norm(v)
    if v[canon] < 0:
        v = -v
    return [float(c) for c in v]


def mirror_ax(a, canon):
    """Reflect a direction about Y=0, then flip it so component `canon` stays positive."""
    v = np.asarray(a, float) * np.array([1.0, -1.0, 1.0])
    return canon_ax(v, canon)


def r4(v):
    return [round(float(c), 4) for c in v]


def r1(v):
    return [round(float(c), 1) for c in v]


def quality(f):
    return 'bushing bore r=%.1f, rms %.2f, %d faces' % (f['r'], f['rms'], f['n'])


def mirror_stl(key, path):
    """Negate Y and swap two vertices per triangle so faces stay outward."""
    V, F = load(key)
    Vm = V.copy()
    Vm[:, 1] *= -1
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


def main():
    os.makedirs(OUT, exist_ok=True)
    os.makedirs(MIR, exist_ok=True)
    fits = json.load(open(os.path.join(OUT, 'raw_fits.json'), encoding='utf-8'))

    rec = []

    def add(hid, cn, part, xyz, axis, note):
        rec.append(dict(id=hid, name_cn=cn, part=part,
                        xyz=None if xyz is None else r1(xyz),
                        axis=None if axis is None else r4(axis),
                        note=note))

    # ---- links: left side as measured, right side mirrored about Y=0
    LK = [('ul', 'link_ul', '左上连杆', False, '上'),
          ('ur', 'link_ur', '右上连杆', True, '上'),
          ('ll', 'link_ll', '左下连杆', False, '下'),
          ('lr', 'link_lr', '右下连杆', True, '下')]
    for key, part, cn, mir, tier in LK:
        e = fits['links'][key]
        for end, end_cn, owner in (('front', '前安装点', 'chassis'), ('rear', '后安装点', 'axle')):
            f = e[end]
            c, a = f['centre'], f['axis']
            if mir:
                c = mirror_pt(c)
                a = mirror_ax(a, 1)          # +Y-pointing bushing axis
            else:
                a = canon_ax(a, 1)
            note = quality(f) + ('; mirrored from the +Y side' if mir else '')
            add('link_%s_%s_%s' % (key, end, owner), '%s-%s %s' % (cn, '车架' if owner == 'chassis' else '桥壳', end_cn),
                part, c, a, note)

    # ---- panhard: cross-car rod, kept in the measured frame
    p = fits['panhard']
    add('panhard_left_axle', '止推杆-桥壳 左安装点', 'panhard',
        p['left']['centre'], canon_ax(p['left']['axis'], 0),
        quality(p['left']) + '; rod runs to the right chassis bracket, kept as measured')
    add('panhard_right_chassis', '止推杆-车架 右安装点', 'panhard',
        p['right']['centre'], canon_ax(p['right']['axis'], 0),
        quality(p['right']) + '; cross-car rod, kept as measured (not mirrored)')

    # ---- damper: scanned on +Y, mirrored to the left
    sh = fits['shock']
    add('shock_upper_chassis', '减振器-车架 上安装点', 'shock',
        mirror_pt(sh['upper_centre']), mirror_ax(sh['pin']['axis'], 0),
        'damper body axis x mount pin axis, gap %.2f mm; mirrored from the +Y side' % sh['upper_gap_mm'])
    add('shock_lower_axle', '减振器-桥壳 下安装点', 'shock',
        mirror_pt(sh['lower_centre']), mirror_ax(sh['eye']['axis'], 0),
        'damper body axis x eye bore axis, gap %.2f mm; mirrored from the +Y side' % sh['lower_gap_mm'])

    # ---- wheel centre (left wheel, measured on -Y)
    wh = fits['wheel']
    wow = wh['axis']
    add('wheel_centre', '车轮中心(轮毂轴线)', 'wheel',
        wh['centre'], canon_ax(wow, 1), 'fitted from the tyre band, see spin_axis (left wheel)')

    # ---- derived geometry (all in the left-unified frame where applicable)
    P = {r['id']: np.array(r['xyz'], float) for r in rec}
    A = {r['id']: np.array(r['axis'], float) for r in rec}
    lens = {}
    for key, part, cn, mir, tier in LK:
        lens[key] = round(float(np.linalg.norm(P['link_%s_rear_axle' % key] - P['link_%s_front_chassis' % key])), 2)
    s = A['wheel_centre'] / np.linalg.norm(A['wheel_centre'])
    so_l = -s             # outboard spin axis of the LEFT wheel
    camber_l = float(np.degrees(np.arcsin(so_l[2])))
    toe_l = float(np.degrees(np.arcsin(so_l[0])))
    thrust = float(np.degrees(np.arctan2(s[0], s[1])))
    ax = np.array(fits['axle']['axis'], float)
    ax = ax / np.linalg.norm(ax)
    derived = dict(
        link_lengths_mm=dict(upper_left=lens['ul'], upper_right=lens['ur'],
                             lower_left=lens['ll'], lower_right=lens['lr']),
        panhard_length_mm=p['length_mm'],
        shock_length_mm=sh['length_mm'],
        track_mm=round(float(-2 * P['wheel_centre'][1]), 1),
        wheelbase_mm=round(float(P['wheel_centre'][0]), 1),
        tyre_radius_mm=wh['tyre_radius_mm'],
        wheel_spin_axis=r4(s),
        camber_left_deg=round(-camber_l, 2),
        camber_right_deg=round(camber_l, 2),
        toe_left_deg=round(-toe_l, 2),
        toe_right_deg=round(toe_l, 2),
        thrust_deg=round(thrust, 2),
        axle_housing_axis=r4(ax),
        axle_housing_roll_deg=round(float(np.degrees(np.arctan2(ax[2], ax[1]))), 2),
        axle_housing_yaw_deg=round(float(np.degrees(np.arctan2(ax[0], ax[1]))), 2),
        hub_right_crosscheck=dict(
            centre=r1(fits['axle']['hub_right']['centre']),
            axis=r4(fits['axle']['hub_right']['axis']),
            note='halfshaft hub fitted on +Y; X/Z agree with the left wheel axis within ~1.5 mm'),
        link_tilt_deg=dict(
            upper=round(float(np.degrees(np.arctan2(
                P['link_ul_rear_axle'][2] - P['link_ul_front_chassis'][2],
                np.hypot(P['link_ul_rear_axle'][0] - P['link_ul_front_chassis'][0],
                         P['link_ul_rear_axle'][1] - P['link_ul_front_chassis'][1])))), 2),
            lower=round(float(np.degrees(np.arctan2(
                P['link_ll_rear_axle'][2] - P['link_ll_front_chassis'][2],
                np.hypot(P['link_ll_rear_axle'][0] - P['link_ll_front_chassis'][0],
                         P['link_ll_rear_axle'][1] - P['link_ll_front_chassis'][1])))), 2)),
    )
    print('derived:', json.dumps(derived, ensure_ascii=False, indent=2))

    payload = dict(
        datum='悬架_底盘_安装基准.stl scan frame',
        units='mm',
        handedness='left side (-Y); right links/damper/halfshaft mirrored about Y=0; '
                   'panhard spans the car and is kept as measured',
        axes=dict(X='+rearward, X=0 at the front steering axle centreline',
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
    for key in REAR_PARTS:
        fname = PARTS[key]
        src = os.path.join(W.ref, fname)
        dst = os.path.join(MIR, fname)
        V, F = load(key)
        if key not in KEEP and V[:, 1].min() >= 0:
            mirror_stl(key, dst)
            print('  mirrored -> %s' % fname)
        else:
            import shutil
            shutil.copyfile(src, dst)
            print('  copied   -> %s' % fname)


if __name__ == '__main__':
    main()
