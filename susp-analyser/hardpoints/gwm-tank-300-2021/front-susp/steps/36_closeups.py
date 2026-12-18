"""Per-hard-point close-up verification renders: marker sphere inside the real bushing eye.

Run:  blender --background --python 36_closeups.py
Each point is rendered front + side with only the mating parts clipped around it.
"""
import bpy
import json
import mathutils
import os
import struct
import sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'tools'))
import workspace  # noqa: E402
W = workspace.use(__file__)
from mesh import PARTS  # noqa: E402

STL_DIR = os.path.join(W.out, 'stl_left')
OUT = os.path.join(W.png, 'export', 'closeups')
np.set_printoptions(suppress=True, precision=1)

SHOW = {
    'uca_front_chassis':   ('chassis', 'uca'),
    'uca_rear_chassis':    ('chassis', 'uca'),
    'lca_front_chassis':   ('chassis', 'lca'),
    'lca_rear_chassis':    ('chassis', 'lca'),
    'shock_upper_chassis': ('chassis', 'strut'),
    'shock_lower_lca':     ('lca', 'strut'),
    'trod_outer_knuckle':  ('knuckle', 'trod_end'),
    'trod_inner_rack':     ('gearbox', 'trod_end'),
    'bj_upper':            ('uca', 'knuckle'),
    'bj_lower':            ('lca', 'knuckle'),
    'wheel_centre':        ('wheel', 'flange'),
}
HALF = 135.0
VIEWS = {'front': (np.array([-1., 0, 0]), np.array([0, 0, 1.])),
         'side': (np.array([0, 1., 0]), np.array([0, 0, 1.]))}


def read_stl(path):
    with open(path, 'rb') as f:
        f.seek(80)
        n = struct.unpack('<I', f.read(4))[0]
        raw = np.frombuffer(f.read(n * 50), dtype=np.uint8).reshape(n, 50)
    return raw[:, 12:48].copy().view('<f4').reshape(n * 3, 3).astype(np.float64)


def clear():
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete()
    for coll in (bpy.data.meshes, bpy.data.objects, bpy.data.curves):
        for b in list(coll):
            coll.remove(b)


def add_mesh(name, verts, col):
    n = len(verts) // 3
    me = bpy.data.meshes.new(name)
    me.vertices.add(len(verts))
    me.vertices.foreach_set('co', verts.astype(np.float32).ravel())
    me.loops.add(n * 3)
    me.loops.foreach_set('vertex_index', np.arange(n * 3, dtype=np.int32))
    me.polygons.add(n)
    me.polygons.foreach_set('loop_start', np.arange(n, dtype=np.int32) * 3)
    me.polygons.foreach_set('loop_total', np.full(n, 3, dtype=np.int32))
    me.polygons.foreach_set('use_smooth', np.ones(n, dtype=bool))
    me.update()
    me.validate()
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    ob.color = (col[0], col[1], col[2], 1)
    return ob


def billboard(text, loc, right, up, size=30.0):
    nrm = np.cross(right, up)
    R = mathutils.Matrix((tuple(right), tuple(up), tuple(nrm))).transposed()
    cu = bpy.data.curves.new('t', type='FONT')
    cu.body = text
    cu.size = size
    cu.extrude = 0.4
    cu.align_x = 'CENTER'
    cu.align_y = 'CENTER'
    ob = bpy.data.objects.new('t_' + text[:12], cu)
    bpy.context.collection.objects.link(ob)
    ob.matrix_world = mathutils.Matrix.Identity(4)
    ob.rotation_euler = R.to_euler()
    ob.location = tuple(np.asarray(loc, float))
    ob.color = (1, 1, 1, 1)
    return ob


def main():
    os.makedirs(OUT, exist_ok=True)
    hp = json.load(open(os.path.join(W.out, 'hardpoints.json'), encoding='utf-8'))
    P = {r['id']: np.array(r['xyz'], float) for r in hp['points'] if r['xyz']}

    sc = bpy.context.scene
    sc.render.engine = 'BLENDER_WORKBENCH'
    sc.display.shading.light = 'STUDIO'
    sc.display.shading.color_type = 'OBJECT'
    sc.display.shading.show_shadows = True
    sc.display.shading.show_cavity = True
    sc.render.resolution_x = sc.render.resolution_y = 760

    cache = {}
    for hid, parts in SHOW.items():
        c = P[hid]
        for vname, (dv, uv) in VIEWS.items():
            clear()
            cam = bpy.data.objects.new('Cam', bpy.data.cameras.new('Cam'))
            cam.data.type = 'ORTHO'
            cam.data.clip_start = 0.5
            cam.data.clip_end = 20000.0
            sc.collection.objects.link(cam)
            sc.camera = cam
            for k in parts:
                f = PARTS[k]
                if f not in cache:
                    cache[f] = read_stl(os.path.join(STL_DIR, f))
                v = cache[f].reshape(-1, 3, 3)
                keep = np.all(np.abs(v - c) <= HALF + 40, axis=(1, 2))
                if keep.sum() < 10:
                    continue
                add_mesh(k, v[keep].reshape(-1, 3), (.55, .55, .58))
            bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=14,
                                                 radius=11.0, location=tuple(c))
            ob = bpy.context.view_layer.objects.active
            ob.name = 'marker'
            ob.color = (1, .1, .1, 1)
            for ax in np.eye(3):
                bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=1.4, depth=44.0,
                                                    location=tuple(c + ax * 22.0))
                o = bpy.context.view_layer.objects.active
                o.rotation_mode = 'QUATERNION'
                o.rotation_quaternion = mathutils.Vector(ax).to_track_quat('Z', 'Y')
                o.color = (.08, .08, .08, 1)

            d = dv / np.linalg.norm(dv)
            z = -d
            x = np.cross(uv, z); x /= np.linalg.norm(x)
            y = np.cross(z, x)
            base = c - d * 2000
            cam.matrix_world = mathutils.Matrix(((x[0], y[0], z[0], base[0]),
                                                 (x[1], y[1], z[1], base[1]),
                                                 (x[2], y[2], z[2], base[2]),
                                                 (0, 0, 0, 1)))
            cam.data.ortho_scale = 2 * HALF
            billboard('%s\n%.1f, %.1f, %.1f' % (hid, c[0], c[1], c[2]),
                      c + y * (HALF * .70), x, y, 22.0)
            bpy.context.view_layer.update()
            sc.render.filepath = os.path.join(OUT, '%s_%s.png' % (hid, vname))
            bpy.ops.render.render(write_still=True)
            print('WROTE', sc.render.filepath)


if __name__ == '__main__':
    main()
