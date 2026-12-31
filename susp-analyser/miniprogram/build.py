#!/usr/bin/env python3
"""把 viewer/ 的引擎装配成可直接打开的微信小程序工程 dist/。

引擎的单一真源仍然是 viewer/：这里只做三件事
  1. src/ 原样拷到 dist/（页面、样式、手写引擎件）
  2. viewer/ 的计算/渲染文件拷进 dist/engine/，把 window.* 改成 CommonJS 导出
  3. 核对配色三方一致（app.html / theme.js / app.wxss，含光照方向）、引用闭合、
     wxss 选择器可用、画布不被 DOM 压住、包体不超主包 2MB 上限
"""

import re
import shutil
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
VIEWER = HERE.parent / "viewer"
SRC = HERE / "src"
DIST = HERE / "dist"
PKG_LIMIT = 2 * 1024 * 1024
LIBS = ["geometry.js", "kinematics.js", "geometry_rear.js", "kinematics_rear.js",
        "meshes.js", "meshes_rear.js", "mesh3d.js", "plots.js"]
LOCAL = ["env.js", "base64.js", "theme.js", "stage.js"]

TAIL = "})(typeof window === 'undefined' ? globalThis : window);"
COLORS = ("bg", "bg2", "card", "card2", "line", "txt", "dim", "accent", "alt", "good", "bad")
RAW = ("shell", "rubber", "alpha")

problems = []

if hasattr(sys.stdout, "reconfigure"):          # Windows 控制台默认 GBK，报告里有中文
    sys.stdout.reconfigure(encoding="utf-8")


def check(cond, label):
    print(("  ok   " if cond else "  FAIL ") + label)
    if not cond:
        problems.append(label)


def sub_once(text, old, new, label):
    n = text.count(old)
    if n != 1:
        raise SystemExit("%s: 期望 1 处 %r，实际 %d 处 —— viewer/ 的源码改过了，同步改这里。"
                         % (label, old[:48], n))
    return text.replace(old, new)


# ------------------------------------------------------------------ transforms

def to_geometry(t):
    return sub_once(t, "window.GEO = {", "module.exports = {", "geometry.js")


def to_geometry_rear(t):
    return sub_once(t, "window.GEO_REAR = {", "module.exports = {", "geometry_rear.js")


def to_meshes(t):
    return sub_once(t, "window.MESH = {", "module.exports = {", "meshes.js")


def to_meshes_rear(t):
    return sub_once(t, "window.MESH_REAR = {", "module.exports = {", "meshes_rear.js")


def to_kinematics(t):
    t = sub_once(t, TAIL, "})(require('./env'));", "kinematics.js")
    return t + ("\n// 小程序没有 window，两个导出挂在 engine/env.js 的单一对象上。\n"
                "var env = require('./env');\n"
                "module.exports = { Wishbone: env.Wishbone, kin: env.kin };\n")


def to_kinematics_rear(t):
    t = sub_once(t, TAIL, "})(require('./env'));", "kinematics_rear.js")
    return t + ("\n// 后悬架求解器同样挂在 engine/env.js 的单一对象上。\n"
                "var env = require('./env');\n"
                "module.exports = { SolidAxle: env.SolidAxle };\n")


def to_mesh3d(t):
    t = sub_once(t, TAIL, "})(require('./env'));", "mesh3d.js")
    t = sub_once(t, "function bytesOf(b64) {",
                 "function bytesOf(b64) {\n"
                 "    /* 小程序既无 atob 也无 Buffer；自己解码还顺带保证 byteOffset 为 0，\n"
                 "       否则下面的 Int16Array 视图在共享池上会因未对齐而抛错。 */\n"
                 "    return require('./base64').toBytes(b64);", "mesh3d.js bytesOf")
    return t + "\nmodule.exports = require('./env').M3D;\n"


def to_plots(t):
    """plots.js 本来就是 CommonJS + 浏览器双导出，原样复用，不再另存一份。"""
    return t


PATCH = {"geometry.js": to_geometry, "meshes.js": to_meshes,
         "kinematics.js": to_kinematics, "geometry_rear.js": to_geometry_rear,
         "meshes_rear.js": to_meshes_rear, "kinematics_rear.js": to_kinematics_rear,
         "mesh3d.js": to_mesh3d, "plots.js": to_plots}


# ----------------------------------------------------------------------- build

def wipe():
    """清空 dist/。微信开发者工具开着工程时会把目录句柄攥着，rmtree 常在最后一步
       rmdir 根目录上撞 WinError 32，所以退化成逐个删内容 —— 反正每个文件都会重写一遍。"""
    if not DIST.exists():
        DIST.mkdir(parents=True)
        return
    try:
        shutil.rmtree(DIST)
    except OSError:
        for f in sorted(DIST.rglob("*"), reverse=True):
            try:
                if f.is_file():
                    f.unlink()
                elif not any(f.iterdir()):
                    f.rmdir()
            except OSError:
                pass
    DIST.mkdir(parents=True, exist_ok=True)


def assemble():
    wipe()
    for f in sorted(SRC.rglob("*")):        # 逐个拷，不用 copytree：dist/ 可能因被占用而仍存在
        if f.is_file():
            d = DIST / f.relative_to(SRC)
            d.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(f, d)
    for name in LIBS:
        src = VIEWER / name
        if not src.exists():
            raise SystemExit("缺少 viewer/%s" % name)
        text = src.read_text(encoding="utf-8")
        out = PATCH[name](text)
        (DIST / "engine" / name).write_text(out, encoding="utf-8")


# ---------------------------------------------------------------------- audit

def parse_vars(css, selector):
    """app.html 的 :root[...] 或 app.wxss 的 .t-xxx 里的 --x: y 声明。"""
    m = re.search(re.escape(selector) + r"\s*\{([^}]*)\}", css)
    if not m:
        raise SystemExit("找不到样式块 " + selector)
    out = {}
    for decl in m.group(1).split(";"):
        kv = decl.split(":")
        if len(kv) == 2 and kv[0].strip().startswith("--"):
            out[kv[0].strip()[2:]] = kv[1].strip()
    return out


def parse_palette(js, theme):
    """engine/theme.js 的 PALETTES 字面量。值可能是带逗号的 '160,168,182'，所以按引号取。"""
    m = re.search(r"\b%s:\s*\{(.*?)\}" % theme, js, re.S)
    if not m:
        raise SystemExit("theme.js 里找不到 " + theme)
    pairs = re.findall(r"(\w+)\s*:\s*('[^']*'|\"[^\"]*\"|[^\s,]+)", m.group(1))
    return {k: v.strip("'\"") for k, v in pairs}


def same(a, b):
    if a == b:
        return True
    try:
        return abs(float(a) - float(b)) < 1e-9
    except ValueError:
        return False


def audit_colors():
    html = (VIEWER / "app.html").read_text(encoding="utf-8")
    wxss = (DIST / "app.wxss").read_text(encoding="utf-8")
    js = (DIST / "engine" / "theme.js").read_text(encoding="utf-8")
    for theme in ("gold", "green"):
        sel = ':root[data-theme="%s"]' % theme
        want = parse_vars(html, sel)
        got = {k: v for k, v in parse_vars(wxss, ".t-" + theme).items()
               if not k.startswith("safe-area")}
        pal = parse_palette(js, theme)
        bad = []
        for key in COLORS + RAW:
            w = want.get(key)
            if w is None:
                bad.append("%s 在 app.html 里被改名或删掉了" % key)
                continue
            if pal.get(key) is None or not same(pal[key], w):
                bad.append("theme.js %s: %s != %s" % (key, pal.get(key), w))
            if key in COLORS and not same(got.get(key, ""), w):
                bad.append("app.wxss --%s: %s != %s" % (key, got.get(key), w))
        check(not bad, "%s 配色三方一致（app.html / theme.js / app.wxss）" % theme
              + ("" if not bad else "，差异: " + "; ".join(bad[:4])))
    lay = parse_vars(html, ":root")
    lm = re.search(r"LAYOUT = \{([^}]*)\}", js)
    mjs = dict(re.findall(r"(\w+):\s*(\d+)", lm.group(1))) if lm else {}
    check(all(same(mjs.get(k, ""), lay.get(k, "").replace("px", "")) for k in
              ("rail", "pres", "inset")),
          "版式常量一致: rail/pres/inset = %s" % " ".join(
              lay.get(k, "?") for k in ("rail", "pres", "inset")))
    # 光照方向决定每一档明暗，抄错就是整台模型换了一种打光，所以和 app.js 也核一遍
    aj = (VIEWER / "app.js").read_text(encoding="utf-8")
    mapp = re.search(r"lightVec\s*=\s*K\.unit\(\[([^\]]+)\]\)", aj)
    mthm = re.search(r"LIGHT_VEC = \[([^\]]+)\]", js)
    want = [x.strip() for x in mapp.group(1).split(",")] if mapp else []
    got = [x.strip() for x in mthm.group(1).split(",")] if mthm else []
    check(bool(want) and want == got, "光照方向与 app.js 一致: " + " ".join(want or ["?"]))


def audit_refs():
    files = sorted(f for f in DIST.rglob("*") if f.is_file())
    for name in LOCAL:
        check((DIST / "engine" / name).exists(), "手写引擎件就位: engine/%s" % name)
    check((DIST / "engine" / "plots.js").exists(), "共享图表引擎就位: engine/plots.js")
    js = [f for f in files if f.suffix == ".js"]
    missing = []
    for f in js:
        for dep in re.findall(r"require\(['\"]([^'\"]+)['\"]\)", f.read_text(encoding="utf-8")):
            if not dep.startswith("."):
                continue
            t = (f.parent / dep)
            if not (t.with_suffix(".js").exists() or (t / "index.js").exists()):
                missing.append("%s -> %s" % (f.relative_to(DIST).as_posix(), dep))
    check(not missing, "全部相对 require 都能解析" + ("" if not missing else "，缺: " + str(missing)))

    pages = [f for f in files if f.suffix in (".js", ".wxml", ".wxss")]
    hits = []
    for f in pages:
        body = re.sub(r"/\*[\s\S]*?\*/|^\s*//.*$", "", f.read_text(encoding="utf-8"), flags=re.M)
        for pat in ("document.", "getComputedStyle", "localStorage", "sessionStorage",
                    "window.addEventListener", "location.search", "alert(", "fetch("):
            if pat in body:
                hits.append("%s: %s" % (f.relative_to(DIST).as_posix(), pat))
    check(not hits, "产物内无浏览器 DOM 调用" + ("" if not hits else "，命中: " + ", ".join(hits)))

    app = json_load(DIST / "app.json")
    for page in app["pages"]:
        for ext in (".js", ".wxml", ".wxss", ".json"):
            check((DIST / (page + ext)).exists(), "页面文件齐备: %s%s" % (page, ext))


def json_load(path):
    import json
    return json.loads(path.read_text(encoding="utf-8"))


def audit_wxss():
    """WXSS 的选择器解析器不认通配符 *，报的是「error at token `*`」这种整文件编译失败。
       > 与 + 在部分内核上同样不可靠，所以这里连兄弟/子选择器一起挡在构建阶段。"""
    bad = []
    for f in sorted(SRC.rglob("*.wxss")):
        text = re.sub(r"/\*[\s\S]*?\*/", "", f.read_text(encoding="utf-8"))
        for sel in re.findall(r"([^{}]+)\{", text):
            if re.search(r"[*+>~]", sel):
                bad.append("%s: %s" % (f.relative_to(SRC).as_posix(), sel.strip()))
    check(not bad, "wxss 选择器无通配符与兄弟组合器" + ("" if not bad else "，命中: " + "; ".join(bad)))


CARD_CLASS = re.compile(r'class="[^"]*\bcard\b')


def layering_hits(body):
    """扫一遍 wxml，返回「画布前面还排着 DOM」的位置。body 是去掉注释的模板文本。"""
    stack, bad = [], []
    for m in re.finditer(r"<(/?)([a-zA-Z][-\w]*)((?:[^<>\"']|\"[^\"]*\"|'[^']*')*?)(/?)>", body):
        closing, name, attrs = m.group(1), m.group(2), m.group(3)
        top = stack[-1] if stack else None
        # 父块开标签到画布之间只许有空白：夹了元素或文字，原生层就会盖在它们上面
        first = top is None or not body[top["content"]:m.start()].strip()
        if closing:
            for i in range(len(stack) - 1, -1, -1):        # 宽松配对，闭合即出栈到这一层
                if stack[i]["name"] == name:
                    del stack[i:]
                    break
            continue
        if name == "canvas":
            # 卡片本身允许排在别的卡片/标题后面，所以层级要求只管到卡片为止
            chain = [{"label": "画布", "first": first, "card": False}] + stack[::-1]
            stop = next((i for i, n in enumerate(chain) if n["card"]), len(chain))
            hits = [n["label"] for n in chain[:stop] if not n["first"]]
            if hits:
                bad.append("画布前压着 DOM: " + "、".join(hits))
            continue
        cls = re.search(r'class="([^"]*)"', attrs)
        stack.append({"name": name, "first": first, "content": m.end(),
                      "label": name + "." + (cls.group(1).split("{{")[0].strip() or "?") if cls else name,
                      "card": bool(CARD_CLASS.search(attrs))})
    return bad


def audit_layering():
    """<canvas type="2d"> 画在原生层上：同一个卡片里只要还有排在它前面的 DOM（元素或文字），
       模拟器就把那块层按卡片的内边距落位，标题被整个盖掉，触点换算（用的是布局盒）也跟着错位，
       按钮就点不着了。所以从画布往上到卡片为止，每一层都必须是父块的第一个元素：
       小节标题写在卡片外面，标题行做成 DOM 放在曲线画布上方（不改动 canvas 内部的 2x2 读数）。"""
    body = re.sub(r"<!--[\s\S]*?-->", "",
                  (SRC / "pages" / "index" / "index.wxml").read_text(encoding="utf-8"))
    bad = layering_hits(body)
    check(not bad, "画布到卡片之间全是首元素（原生层不压 DOM）" +
          ("" if not bad else "，命中: " + "; ".join(bad)))


def audit_size():
    files = sorted(f for f in DIST.rglob("*") if f.is_file())
    want = {f.relative_to(SRC).as_posix() for f in SRC.rglob("*") if f.is_file()}
    want |= set("engine/" + n for n in LIBS)
    extra = sorted({f.relative_to(DIST).as_posix() for f in files} - want)
    check(not extra, "dist/ 里没有上一版残留" + ("" if not extra else ": " + ", ".join(extra)))
    total = sum(f.stat().st_size for f in files)
    biggest = max(files, key=lambda f: f.stat().st_size)
    print("  ..   %d 个文件，合计 %.1f KiB，最大 %s %.1f KiB"
          % (len(files), total / 1024, biggest.name, biggest.stat().st_size / 1024))
    check(total < PKG_LIMIT, "主包 %.1f KiB 低于 2 MiB 上限" % (total / 1024))


if __name__ == "__main__":
    assemble()
    audit_colors()
    audit_refs()
    audit_wxss()
    audit_layering()
    audit_size()
    print("\n%s\n%s" % ("工程已生成: %s" % DIST if not problems else "存在 %d 项问题" % len(problems),
                        "" if not problems else "\n".join(" - " + x for x in problems)))
    sys.exit(1 if problems else 0)
