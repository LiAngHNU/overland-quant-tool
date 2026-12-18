"""Blender verification scene: unified left-side meshes + labelled hard-point markers.

Run:  blender --background --python 35_scene.py -- [out_dir]

Writes hardpoints.blend (open it and click around) plus three orthographic renders with
the markers and the kingpin axis visible, so the extracted points can be eyeballed
against the actual bushing eyes.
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
OUT = W.out
STL_DIR = os.path.join(OUT, 'stl_left')
np.set_printoptions(suppress=True, precision=1)

MARK = {
    'uca_front_chassis':   (.95, .20, .20),
    'uca_rear_chassis':    (.75, .10, .45),
    'lca_front_chassis':   (.15, .50, .95),
    'lca_rear_chassis':    (.10, .80, .85),
    'shock_upper_chassis': (.95, .75, .10),
    'shock_lower_lca':     (.20, .85, .25),
    'trod_outer_knuckle':  (.95, .45, .05),
    'trod_inner_rack':     (.55, .30, .90),
    'wheel_centre':        (.90, .90, .90),
    'bj_upper':            (1.0, .05, .05),
    'bj_lower':            (.05, .30, 1.0),
}


def read_stl(path):
    with open(path, 'rb') as f:
        f.seek(80)
        n = struct.unpack('<I', f.read(4))[0]
        raw = np.frombuffer(f.read(n * 50), dtype=np.uint8).reshape(n, 50)
    v = raw[:, 12:48].copy().view('<f4').reshape(n * 3, 3).astype(np.float64)
    # weld the triangle soup: ~3x fewer verts, and the .blend stays openable
    key = np.rint(v * 1000).astype(np.int64)
    uniq, inv = np.unique(key, axis=0, return_inverse=True)
    return uniq / 1000.0, inv.reshape(-1, 3).astype(np.int32)


def mesh_obj(name, verts, faces, col, alpha=1.0):
    n = len(faces)
    me = bpy.data.meshes.new(name)
    me.vertices.add(len(verts))
    me.vertices.foreach_set('co', verts.astype(np.float32).ravel())
    me.loops.add(n * 3)
    me.loops.foreach_set('vertex_index', faces.ravel())
    me.polygons.add(n)
    me.polygons.foreach_set('loop_start', np.arange(n, dtype=np.int32) * 3)
    me.polygons.foreach_set('loop_total', np.full(n, 3, dtype=np.int32))
    me.polygons.foreach_set('use_smooth', np.ones(n, dtype=bool))
    me.update()
    me.validate()
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    ob.color = (col[0], col[1], col[2], alpha)
    return ob


def rod(p0, p1, r, name):
    p0 = np.asarray(p0, float); p1 = np.asarray(p1, float)
    d = p1 - p0
    bpy.ops.mesh.primitive_cylinder_add(vertices=20, radius=r,
                                        depth=float(np.linalg.norm(d)),
                                        location=tuple((p0 + p1) / 2))
    ob = bpy.context.view_layer.objects.active
    ob.name = name
    ob.rotation_mode = 'QUATERNION'
    ob.rotation_quaternion = mathutils.Vector(d).to_track_quat('Z', 'Y')
    return ob


def label(text, loc, col, size=26):
    cu = bpy.data.curves.new('lbl_' + text, type='FONT')
    cu.body = text
    cu.size = size
    cu.extrude = 0.5
    ob = bpy.data.objects.new('lbl_' + text, cu)
    bpy.context.collection.objects.link(ob)
    ob.location = tuple(np.asarray(loc, float) + np.array([28.0, 0, 20.0]))
    ob.color = (col[0], col[1], col[2], 1)
    return ob


def main():
    hp = json.load(open(os.path.join(OUT, 'hardpoints.json'), encoding='utf-8'))

    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete()
    for coll in (bpy.data.meshes, bpy.data.objects, bpy.data.curves):
        for b in list(coll):
            coll.remove(b)
    sc = bpy.context.scene
    sc.render.engine = 'BLENDER_WORKBENCH'
    sc.display.shading.light = 'STUDIO'
    sc.display.shading.color_type = 'OBJECT'
    sc.display.shading.show_shadows = True
    sc.display.shading.show_cavity = True
    sc.unit_settings.system = 'METRIC'
    sc.unit_settings.length_unit = 'MILLIMETERS'
    sc.unit_settings.scale_length = 0.001

    grey = (.52, .52, .55)
    for fname in sorted(os.listdir(STL_DIR)):
        if not fname.endswith('.stl'):
            continue
        verts, faces = read_stl(os.path.join(STL_DIR, fname))
        mesh_obj(os.path.splitext(fname)[0], verts, faces, grey)

    P = {r['id']: np.array(r['xyz'], float) for r in hp['points'] if r['xyz']}
    for hid, p in P.items():
        c = MARK.get(hid, (1, 1, 1))
        bpy.ops.mesh.primitive_uv_sphere_add(segments=20, ring_count=12,
                                             radius=13.0, location=tuple(p))
        ob = bpy.context.view_layer.objects.active
        ob.name = 'pt_' + hid
        ob.color = (c[0], c[1], c[2], 1)
        for k, ax in enumerate((np.array([1., 0, 0]), np.array([0, 1., 0]), np.array([0, 0, 1.]))):
            rod(p, p + ax * 34.0, 1.6, 'ax_%s_%d' % (hid, k)).color = (.1, .1, .1, 1)
        label(hid, p, c)

    u = P['bj_upper'] - P['bj_lower']
    u /= np.linalg.norm(u)
    rod(P['bj_lower'] - u * 170, P['bj_upper'] + u * 170, 3.5, 'kingpin').color = (1, 0, 0, 1)
    wc = P['wheel_centre']
    label('SAI %.2f  CASTER %.2f' % (hp['derived']['sai_deg'], hp['derived']['caster_deg']),
          wc + np.array([0, -60, 470]), (1, 1, 0), 40)
    rod(wc - np.array([0, 480, 0]), wc + np.array([0, 480, 0]), 3.0,
        'spin_axis').color = (0, 1, 1, 1)

    blend = os.path.join(OUT, 'hardpoints.blend')
    bpy.ops.wm.save_as_mainfile(filepath=blend)
    print('WROTE', blend, 'objects=%d' % len(bpy.data.objects))

    cam = bpy.data.objects.new('Cam', bpy.data.cameras.new('Cam'))
    cam.data.type = 'ORTHO'
    cam.data.clip_start = 1.0
    cam.data.clip_end = 40000.0
    sc.collection.objects.link(cam)
    sc.camera = cam
    sc.render.resolution_x = sc.render.resolution_y = 1400

    centre = 0.5 * (P['bj_lower'] + P['bj_upper'])
    views = {'hp_front': ((-1, 0, 0), (0, 0, 1), 1500),
             'hp_side':  ((0, 1, 0), (0, 0, 1), 1500),
             'hp_iso':   ((-.577, -.577, .577), (0, 0, 1), 1900)}
    for name, (dv, uv, size) in views.items():
        dd = np.array(dv, float); dd /= np.linalg.norm(dd)
        z = -dd
        x = np.cross(np.array(uv, float), z); x /= np.linalg.norm(x)
        y = np.cross(z, x)
        base = np.array(centre, float) - dd * 4000
        cam.matrix_world = mathutils.Matrix(((x[0], y[0], z[0], base[0]),
                                             (x[1], y[1], z[1], base[1]),
                                             (x[2], y[2], z[2], base[2]),
                                             (0, 0, 0, 1)))
        cam.data.ortho_scale = size
        bpy.context.view_layer.update()
        sc.render.filepath = W.png_file(name + '.png', 'export')
        bpy.ops.render.render(write_still=True)
        print('WROTE', sc.render.filepath)


if __name__ == '__main__':
    main()
