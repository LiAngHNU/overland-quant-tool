#!/usr/bin/env python3
"""把 viewer/ 里的小程序页面装配成小红书小工具离线包。

页面本身已经是容器规范的写法（入口在根、脚本全部外置、无外链），所以这里只做三件事：
复制产物到 dist/、核对引用闭合、按 zip 根打包（压缩的是目录内容，不是目录本身）。
"""

import re
import shutil
import sys
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
SRC = HERE.parent / "viewer"
DIST = HERE / "dist"
ZIP = HERE / "susp-lift-calculator.zip"
ENTRY = "index.html"
LIBS = ["app.js", "charts.js", "geometry.js", "geometry_rear.js", "kinematics.js",
        "kinematics_rear.js", "meshes.js", "meshes_rear.js", "mesh3d.js"]
ALLOWED = {".html", ".css", ".js", ".json", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg",
           ".woff", ".woff2"}

problems = []

if hasattr(sys.stdout, "reconfigure"):          # Windows 控制台默认 GBK，报告里有中文
    sys.stdout.reconfigure(encoding="utf-8")


def check(cond, label):
    print(("  ok   " if cond else "  FAIL ") + label)
    if not cond:
        problems.append(label)


def assemble():
    if DIST.exists():
        shutil.rmtree(DIST)
    DIST.mkdir(parents=True)
    shutil.copyfile(SRC / "app.html", DIST / ENTRY)
    for name in LIBS:
        shutil.copyfile(SRC / name, DIST / name)


def audit_dir():
    files = sorted(f for f in DIST.rglob("*") if f.is_file())
    names = [f.relative_to(DIST).as_posix() for f in files]

    check(ENTRY in names, "%s 在包根目录" % ENTRY)
    check(all(Path(n).suffix.lower() in ALLOWED for n in names),
          "仅含允许的文件类型: " + ", ".join(names))
    check(not re.search(r"node_modules|\.map$|\.DS_Store|vite\.config|webpack\.config",
                        " ".join(names)), "无开发垃圾文件")

    html = (DIST / ENTRY).read_text(encoding="utf-8")
    check(html.lstrip().lower().startswith("<!doctype html>"), "有 <!DOCTYPE html>")
    check('lang="zh-CN"' in html and 'charset="utf-8"' in html.lower(), "lang / charset 齐备")
    vp = re.search(r'<meta name="viewport" content="([^"]+)"', html)
    check(bool(vp) and all(k in vp.group(1) for k in
                           ("width=device-width", "initial-scale=1", "viewport-fit=cover")),
          "viewport 含 device-width / initial-scale / viewport-fit")
    check(not re.search(r"<script(?![^>]*\ssrc=)[^>]*>", html), "入口无内联 <script>")
    check("type=\"module\"" not in html, "无 type=\"module\"")
    check(not re.search(r"<(base|iframe|object)\b", html, re.I), "无 base / iframe / object")
    check(not re.search(r"https?://", html), "入口无任何 http(s) 引用")
    check(not re.search(r"\son[a-z]+\s*=", html), "无行内事件属性")

    refs = re.findall(r'<script[^>]+src="([^"]+)"', html)
    check(all(r.startswith("./") for r in refs), "脚本全部为 ./. 相对路径: " + " ".join(refs))
    missing = [r for r in refs if not (DIST / r.lstrip("./")).exists()]
    check(not missing, "引用的脚本都在包内" + ("" if not missing else "，缺: " + str(missing)))
    check(not re.search(r'<img[^>]+src|url\((?!data:)', html), "无外链图片 / 背景图")

    code = "".join((DIST / n).read_text(encoding="utf-8") for n in LIBS)
    code = re.sub(r"/\*[\s\S]*?\*/", "", code)
    banned = ["fetch(", "XMLHttpRequest", "new WebSocket(", "new Worker(", "eval(",
              "new Function(", "WebAssembly", "navigator.geolocation", "navigator.clipboard",
              "requestFullscreen", "window.open(", "window.prompt(", "localStorage",
              "sessionStorage", "indexedDB", "document.cookie", "navigator.serviceWorker"]
    hits = [b for b in banned if b in code]
    check(not hits, "包内 JS 未调用被禁能力" + ("" if not hits else "，命中: " + ", ".join(hits)))

    biggest = max(files, key=lambda f: f.stat().st_size)
    total = sum(f.stat().st_size for f in files)
    print("  ..   解压后 %d 个文件，合计 %.1f KiB，最大 %s %.1f KiB"
          % (len(files), total / 1024, biggest.name, biggest.stat().st_size / 1024))
    check(total < 5 * 1024 * 1024, "文本合计低于 5 MiB 提示线")


def pack():
    if ZIP.exists():
        ZIP.unlink()
    with zipfile.ZipFile(ZIP, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for f in sorted(DIST.rglob("*")):
            if f.is_file():
                zf.write(f, f.relative_to(DIST).as_posix())
    with zipfile.ZipFile(ZIP) as zf:
        top = [i.filename for i in zf.infolist()]
    check(top[0] == ENTRY or ENTRY in top, "zip 顶层直接是 %s（未多套一层目录）" % ENTRY)
    check(not any("/" in n for n in top), "包内为平铺结构: " + ", ".join(top))
    print("  ..   zip %.1f KiB -> %s" % (ZIP.stat().st_size / 1024, ZIP))


if __name__ == "__main__":
    assemble()
    audit_dir()
    pack()
    print("\n%s" % ("打包完成" if not problems else "存在 %d 项问题" % len(problems)))
    sys.exit(1 if problems else 0)
