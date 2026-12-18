"""Drive blender --background to render shaded views of the scan STLs.

Call from a step script:  from render import render
    render('b_uca_iso.png', ['uca'], 'iso')                 # -> png/renders/ (b_/t_ prefix)
    render('k_asm_front.png', ['uca', 'lca'], 'front')      # -> png/kinematics/ (k_/m_ prefix)
    render('study.png', ['lca'], 'side', bucket='study')    # explicit bucket wins

STL directory comes from the active workspace (workspace.use) so the same call works
for any vehicle-year / axle. Set BLENDER to override the executable path.
"""
import json
import os
import subprocess
import tempfile

import workspace

HERE = os.path.dirname(os.path.abspath(__file__))
BL = os.environ.get('BLENDER', r'D:\Program Files\Blender\blender.exe')


def _bucket(name, bucket):
    if bucket:
        return bucket
    if name.startswith(('b_', 't_')):
        return 'renders'
    if name.startswith(('k_', 'm_')):
        return 'kinematics'
    return 'study'


def render(name, parts, view='iso', span=None, centre=None, res=900, clip_per_part=None,
           bucket=None, ws=None):
    ws = ws or workspace.active()
    out = ws.png_file(name, _bucket(name, bucket))
    cfg = {'out': out.replace('\\', '/'), 'stl_dir': ws.ref.replace('\\', '/'),
           'parts': list(parts), 'view': view, 'res': res}
    if span:
        cfg['span'] = span
    if centre:
        cfg['centre'] = list(centre)
    if clip_per_part:
        cfg['clip_per_part'] = {k: [list(c) for c in v] for k, v in clip_per_part.items()}
    fd, p = tempfile.mkstemp(suffix='.json', prefix='susp_render_')
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as f:
            json.dump(cfg, f)
        r = subprocess.run([BL, '--background', '--python', os.path.join(HERE, 'render_blender.py'),
                            '--', p], capture_output=True, text=True)
    finally:
        os.remove(p)
    ok = os.path.exists(out)
    print(('OK  ' if ok else 'FAIL') + ' ' + name)
    if not ok:
        print(r.stdout[-3000:]); print(r.stderr[-2000:])
    return ok


if __name__ == '__main__':
    render('b_uca_iso.png', ['uca'], 'iso')
    render('b_uca_front.png', ['uca'], 'front')
    render('b_uca_side.png', ['uca'], 'side')
    render('b_uca_top.png', ['uca'], 'top')
    render('b_all_iso.png', ['chassis', 'uca', 'lca', 'shock', 'knuckle', 'wheel', 'trod_end',
                             'gearbox', 'strut', 'flange', 'arb', 'arblink', 'shockbrk', 'arbbrk'], 'iso')
