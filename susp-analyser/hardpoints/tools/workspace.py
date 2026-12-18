"""Workspace layout shared by every vehicle-year / axle suspension project.

    susp-analyser/
      reference/<vehicle>/<axle>/         原始扫描 STL（不进 git）
      hardpoints/tools/                   本目录：可复用的提取 / 求解 / 渲染工具
      hardpoints/<vehicle>/<axle>/
        steps/                            该悬架专有的提取过程脚本
        output/                           硬点、运动学、校验数据，以及镜像后的 stl_left
        png/<kind>/                       过程与交付图片：
          views/ study/ renders/ kinematics/ export/（export/closeups/ 为逐硬点特写）

vehicle 形如 gwm-tank-300-2021，axle 取 front-susp / rear-susp。

用法（step 脚本开头）：
    import os, sys
    HERE = os.path.dirname(os.path.abspath(__file__))
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'tools'))
    import workspace
    W = workspace.use(__file__)          # 按脚本所在目录自动定位车型工作区

之后 mesh.load(key)、render(...) 等工具都会读写当前工作区。命令行：
    python workspace.py list                    # 列出已有工作区
    python workspace.py new <vehicle> <axle>    # 为新车新悬架建好目录骨架
    python workspace.py show [<vehicle>/<axle>]
"""
import os
import sys

TOOLS = os.path.dirname(os.path.abspath(__file__))
HARDPOINTS = os.path.dirname(TOOLS)
SUSP = os.path.dirname(HARDPOINTS)
REFERENCE = os.path.join(SUSP, 'reference')
VIEWER = os.path.join(SUSP, 'viewer')

PNG_KINDS = ('views', 'study', 'renders', 'kinematics', 'export')

_ACTIVE = None


class Workspace(object):
    """Paths of one vehicle-year / axle project."""

    def __init__(self, vehicle, axle):
        self.vehicle = vehicle
        self.axle = axle
        self.key = '%s/%s' % (vehicle, axle)
        self.ref = os.path.join(REFERENCE, vehicle, axle)
        self.dir = os.path.join(HARDPOINTS, vehicle, axle)
        self.steps = os.path.join(self.dir, 'steps')
        self.out = os.path.join(self.dir, 'output')
        self.png = os.path.join(self.dir, 'png')
        self.susp = SUSP
        self.viewer = VIEWER

    def out_file(self, *parts):
        """Path under output/, creating the parent directory."""
        path = os.path.join(self.out, *parts)
        d = os.path.dirname(path)
        if d and not os.path.isdir(d):
            os.makedirs(d)
        return path

    def png_file(self, name, kind='study'):
        """Path under png/<kind>/, creating the bucket directory."""
        path = os.path.join(self.png, kind, name)
        d = os.path.dirname(path)
        if d and not os.path.isdir(d):
            os.makedirs(d)
        return path

    def ensure(self):
        """Create the directory skeleton (for a newly added vehicle / axle)."""
        for d in [self.ref, self.steps, self.out] + [os.path.join(self.png, k) for k in PNG_KINDS]:
            if not os.path.isdir(d):
                os.makedirs(d)
        return self


def _infer(script_file):
    """(vehicle, axle) when script_file lives in hardpoints/<vehicle>/<axle>/..., else None."""
    here = os.path.dirname(os.path.abspath(script_file))
    try:
        rel = os.path.relpath(here, HARDPOINTS)
    except ValueError:                      # another drive on Windows
        return None
    parts = rel.split(os.sep)
    if parts[0] == '..' or len(parts) < 2 or parts[0] in ('tools', '__pycache__'):
        return None
    return parts[0], parts[1]


def discover():
    """[(vehicle, axle), ...] of project folders under hardpoints/."""
    found = []
    if not os.path.isdir(HARDPOINTS):
        return found
    for vehicle in sorted(os.listdir(HARDPOINTS)):
        vd = os.path.join(HARDPOINTS, vehicle)
        if vehicle in ('tools', '__pycache__') or vehicle.startswith('.') or not os.path.isdir(vd):
            continue
        for axle in sorted(os.listdir(vd)):
            ad = os.path.join(vd, axle)
            if os.path.isdir(ad) and (os.path.isdir(os.path.join(ad, 'steps')) or
                                      os.path.isdir(os.path.join(ad, 'output'))):
                found.append((vehicle, axle))
    return found


def _from_env():
    key = os.environ.get('SUSP_WORK')
    if key:
        vehicle, _, axle = key.replace('\\', '/').strip('/').partition('/')
        if vehicle and axle:
            return vehicle, axle
    v, a = os.environ.get('SUSP_VEHICLE'), os.environ.get('SUSP_AXLE')
    if v and a:
        return v, a
    return None


def _resolve(script_file=None):
    pair = _infer(script_file) if script_file else None
    if pair is None:
        pair = _from_env()
    if pair is None:
        found = discover()
        if len(found) == 1:
            pair = found[0]
        elif not found:
            raise RuntimeError('no vehicle workspace under %s '
                               '(create one: python workspace.py new <vehicle> <axle>)' % HARDPOINTS)
        else:
            raise RuntimeError('several workspaces found (%s); set SUSP_WORK=<vehicle>/<axle>'
                               % ', '.join('%s/%s' % p for p in found))
    return pair


def use(script_file=None):
    """Activate the workspace owning script_file (else SUSP_WORK or the only workspace)."""
    global _ACTIVE
    _ACTIVE = Workspace(*_resolve(script_file))
    return _ACTIVE


def active():
    """The active workspace, resolving it on first use."""
    return _ACTIVE if _ACTIVE is not None else use()


def _print_ws(ws):
    print('workspace  %s' % ws.key)
    for label, p in (('reference', ws.ref), ('steps', ws.steps), ('output', ws.out),
                     ('png', ws.png), ('viewer', ws.viewer)):
        print('  %-9s %s%s' % (label, p, '' if os.path.isdir(p) else '  (缺失)'))


def main(argv):
    cmd = argv[0] if argv else 'show'
    if cmd == 'list':
        for v, a in discover():
            print('%s/%s' % (v, a))
        return 0
    if cmd == 'new':
        if len(argv) != 3:
            print('usage: python workspace.py new <vehicle> <axle>')
            return 2
        ws = Workspace(argv[1], argv[2]).ensure()
        _print_ws(ws)
        print('\nnext: put the scan STLs in %s, then copy/adapt steps/ from another workspace.'
              % ws.ref)
        return 0
    if cmd == 'show':
        if len(argv) >= 2:
            vehicle, _, axle = argv[1].replace('\\', '/').strip('/').partition('/')
            ws = Workspace(vehicle, axle)
        else:
            ws = Workspace(*_resolve(None))
        _print_ws(ws)
        return 0
    print(__doc__.split('命令行：')[-1].rstrip())
    return 2


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
