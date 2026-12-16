"""Drive blender --background to render shaded views of the parts."""
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
BL = r'D:\Program Files\Blender\blender.exe'


def render(name, parts, view='iso', span=None, centre=None, res=900, clip_per_part=None):
    cfg = {'out': os.path.join(HERE, name).replace('\\', '/'), 'parts': parts, 'view': view,
           'res': res}
    if span:
        cfg['span'] = span
    if centre:
        cfg['centre'] = list(centre)
    if clip_per_part:
        cfg['clip_per_part'] = {k: [list(c) for c in v] for k, v in clip_per_part.items()}
    p = os.path.join(HERE, '_cfg.json')
    with open(p, 'w', encoding='utf-8') as f:
        json.dump(cfg, f)
    r = subprocess.run([BL, '--background', '--python', os.path.join(HERE, 'render_blender.py'),
                        '--', p], capture_output=True, text=True)
    ok = os.path.exists(cfg['out'])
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
