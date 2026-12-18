"""Headless shaded renderer for the scan STLs.

Run:  blender --background --python render_blender.py -- <config.json>
config.json: {"out": "...png", "stl_dir": ".../reference/<vehicle>/<axle>",
              "parts": ["uca", ...], "view": "front|top|side|iso",
              "clip": [[xmin,xmax],[ymin,ymax],[zmin,zmax]] or null, "size": 900}
Driven from Python by render.py so stl_dir and out follow the active workspace.
"""
import bpy
import numpy as np
import os
import struct
import sys

NAMES = {
    'chassis':  '悬架_底盘_安装基准.stl',
    'uca':      '悬架_上控制臂.stl',
    'lca':      '悬架_下控制臂.stl',
    'shock':    '悬架_减振器.stl',
    'shockbrk': '悬架_减振器安装支座.stl',
    'strut':    '悬架_减振器总成.stl',
    'wheel':    '悬架_车轮.stl',
    'trod_end': '悬架_转向拉杆末端.stl',
    'gearbox':  '悬架_转向机.stl',
    'knuckle':  '悬架_转向节.stl',
    'flange':   '悬架_转向节法兰.stl',
    'arb':      '悬架_防倾杆.stl',
    'arbbrk':   '悬架_防倾杆安装座.stl',
    'arblink':  '悬架_防倾杆连杆.stl',
}
COLS = {'chassis': (.55, .55, .58, 1), 'uca': (.85, .2, .2, 1), 'lca': (.2, .45, .9, 1),
        'shock': (.15, .75, .3, 1), 'shockbrk': (.5, .5, .95, 1), 'strut': (.1, .75, .8, 1),
        'wheel': (.9, .8, .15, 1), 'trod_end': (.95, .55, .1, 1), 'gearbox': (.1, .6, .6, 1),
        'knuckle': (.8, .2, .8, 1), 'flange': (.6, .4, .2, 1), 'arb': (.5, .9, .2, 1),
        'arbbrk': (.95, .5, .7, 1), 'arblink': (.7, .7, .2, 1)}


def read_stl(path):
    with open(path, 'rb') as f:
        f.seek(80)
        n = struct.unpack('<I', f.read(4))[0]
        raw = np.frombuffer(f.read(n * 50), dtype=np.uint8).reshape(n, 50)
    v = raw[:, 12:48].copy().view('<f4').reshape(n * 3, 3).astype(np.float64)
    return v


def add_part(stl_dir, key, clip=None):
    v = read_stl(os.path.join(stl_dir, NAMES[key]))
    if clip is not None:
        lo = np.array([c[0] for c in clip], float)
        hi = np.array([c[1] for c in clip], float)
        m = np.all((v >= lo) & (v <= hi), axis=1)
        v = v[m]
    n = len(v) // 3
    me = bpy.data.meshes.new(key)
    me.vertices.add(len(v))
    me.vertices.foreach_set('co', v.astype(np.float32).ravel())
    me.loops.add(n * 3)
    me.loops.foreach_set('vertex_index', np.arange(n * 3, dtype=np.int32))
    me.polygons.add(n)
    me.polygons.foreach_set('loop_start', (np.arange(n, dtype=np.int32) * 3))
    me.polygons.foreach_set('loop_total', np.ones(n, dtype=np.int32) * 3)
    me.polygons.foreach_set('use_smooth', np.ones(n, dtype=bool))
    me.update()
    me.validate()
    ob = bpy.data.objects.new(key, me)
    bpy.context.collection.objects.link(ob)
    ob.color = COLS.get(key, (1, 1, 1, 1))
    return ob


def setup_scene():
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete()
    for block in (bpy.data.meshes, bpy.data.objects):
        for b in list(block):
            block.remove(b)
    sc = bpy.context.scene
    sc.render.engine = 'BLENDER_WORKBENCH'
    sc.display.shading.light = 'STUDIO'
    sc.display.shading.color_type = 'OBJECT'
    sc.display.shading.show_shadows = True
    sc.display.shading.show_cavity = True
    sc.render.resolution_x = sc.render.resolution_y = 900
    sc.render.film_transparent = False
    cam_d = bpy.data.objects.new('Cam', bpy.data.cameras.new('Cam'))
    cam_d.data.type = 'ORTHO'
    cam_d.data.clip_start = 1.0
    cam_d.data.clip_end = 40000.0
    sc.collection.objects.link(cam_d)
    sc.camera = cam_d
    return sc


def aim(sc, view, ctr, size):
    import mathutils
    c = np.array(ctr, float)
    VIEWS = {'front': ((-1, 0, 0), (0, 0, 1)), 'rear': ((1, 0, 0), (0, 0, 1)),
             'top': ((0, 0, -1), (0, 1, 0)), 'bottom': ((0, 0, 1), (0, 1, 0)),
             'right': ((0, -1, 0), (0, 0, 1)), 'left': ((0, 1, 0), (0, 0, 1)),
             'side': ((0, 1, 0), (0, 0, 1)),
             'iso': ((-0.577, -0.577, 0.577), (0, 0, 1)),
             'iso2': ((0.577, -0.577, 0.577), (0, 0, 1))}
    d, u = np.array(VIEWS[view][0], float), np.array(VIEWS[view][1], float)
    d /= np.linalg.norm(d)
    z = -d
    x = np.cross(u, z)
    x /= np.linalg.norm(x)
    y = np.cross(z, x)
    M = mathutils.Matrix(((x[0], y[0], z[0], c[0] - d[0] * 4000),
                          (x[1], y[1], z[1], c[1] - d[1] * 4000),
                          (x[2], y[2], z[2], c[2] - d[2] * 4000),
                          (0, 0, 0, 1)))
    sc.camera.matrix_world = M
    sc.camera.data.ortho_scale = size
    bpy.context.view_layer.update()
    inv = M.inverted()
    print('AIM', view, 'cam -Z world=', [round(v, 3) for v in (M.to_3x3() @ mathutils.Vector((0, 0, -1)))],
          'centre->cam', [round(v, 1) for v in (inv.to_3x3() @ mathutils.Vector(c.tolist()) + inv.translation)])


if __name__ == '__main__':
    import json
    argv = sys.argv[sys.argv.index('--') + 1:]
    cfg = json.load(open(argv[0], encoding='utf-8'))
    sc = setup_scene()
    lo_all, hi_all = [], []
    for k in cfg['parts']:
        ob = add_part(cfg['stl_dir'], k,
                      cfg.get('clip_per_part', {}).get(k) if cfg.get('clip_per_part') else None)
        bb = [ob.matrix_world @ __import__('mathutils').Vector(c) for c in ob.bound_box]
        bb = np.array(bb)
        lo_all.append(bb.min(0)); hi_all.append(bb.max(0))
    lo = np.min(lo_all, 0); hi = np.max(hi_all, 0)
    ctr = (lo + hi) / 2
    span = hi - lo
    size = cfg.get('size', float(max(span[0], span[1])))
    if cfg.get('centre'):
        ctr = np.array(cfg['centre'], float)
    if cfg.get('span'):
        sp = cfg['span']
        size = float(max(sp)) if isinstance(sp, (list, tuple)) else float(sp)
    aim(sc, cfg.get('view', 'iso'), ctr, size)
    sc.render.resolution_x = sc.render.resolution_y = int(cfg.get('res', 900))
    sc.render.filepath = cfg['out']
    bpy.ops.render.render(write_still=True)
    print('WROTE', cfg['out'])
