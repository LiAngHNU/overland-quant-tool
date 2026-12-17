#!/usr/bin/env python3
"""小工具图标：黑底金色，抽象的叉臂 + 弹簧 + 减振器。

一条 V 形叉臂收到右侧轮毂，V 里嵌一圈螺旋弹簧和一根活塞杆，完事。
金色取自 viewer/app.html 的 :root[data-theme="gold"]。
"""

from __future__ import annotations

import math
import subprocess
import sys
import tempfile
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

HERE = Path(__file__).resolve().parent
EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
SIZES = (1024, 512, 144)

INK = "#0b0b0e"
GOLD = "#d9a441"
GOLD_HI = "#f7dc94"
GOLD_MID = "#bd8630"
GOLD_LO = "#8a6524"
PLATE = "#1c1c26"
AU = "url(#au)"

A = (96, 116)          # 上臂车架支点
B = (96, 396)          # 下臂车架支点
K = (360, 256)         # 两臂收敛点（球头）
HUB = (402, 256)
SPRING_A = (150, 256)
SPRING_B = (292, 256)


def seg(p, q, t):
    return (p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t)


def unit(p, q):
    dx, dy = q[0] - p[0], q[1] - p[1]
    L = math.hypot(dx, dy) or 1.0
    return (dx / L, dy / L)


def dot(p):
    return "{:.1f} {:.1f}".format(p[0], p[1])


def path(o, d, stroke, w, opacity=None, cap="round"):
    a = ('d="{}" fill="none" stroke="{}" stroke-width="{:.1f}" stroke-linecap="{}" '
         'stroke-linejoin="round"').format(d, stroke, w, cap)
    if opacity is not None:
        a += ' opacity="{}"'.format(opacity)
    o.append("<path " + a + "/>")


def poly(pts):
    return "M{}".format(dot(pts[0])) + "".join("L{}".format(dot(p)) for p in pts[1:])


def zigzag(a, b, amp, peaks):
    """弹簧的抽象画法：沿轴来回摆，比真螺旋在小尺寸上更耐看。"""
    ux, uy = unit(a, b)
    nx, ny = -uy, ux
    pts = [a]
    for i in range(1, peaks + 1):
        t = i / (peaks + 1)
        c = seg(a, b, t)
        s = amp if i % 2 else -amp
        pts.append((c[0] + s * nx, c[1] + s * ny))
    pts.append(b)
    return pts


def build_svg():
    o = ['<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">',
         '<defs>'
         '<radialGradient id="bg" cx="46%" cy="40%" r="76%">'
         '<stop offset="0" stop-color="#17171f"/><stop offset=".58" stop-color="#0c0c11"/>'
         '<stop offset="1" stop-color="#050508"/></radialGradient>'
         '<linearGradient id="au" gradientUnits="userSpaceOnUse" x1="70" y1="60" x2="450" y2="470">'
         '<stop offset="0" stop-color="{}"/><stop offset=".45" stop-color="{}"/>'
         '<stop offset="1" stop-color="#b8802a"/></linearGradient>'
         '</defs>'.format(GOLD_HI, GOLD),
         '<rect width="512" height="512" fill="url(#bg)"/>',
         '<rect x="16" y="16" width="480" height="480" rx="48" fill="none" stroke="{}" '
         'stroke-width="2.5" opacity=".3"/>'.format(GOLD_LO)]

    # 叉臂：两条粗线收到轮毂
    for p in (A, B):
        path(o, "M{}L{}".format(dot(p), dot(K)), INK, 34)
        path(o, "M{}L{}".format(dot(p), dot(K)), AU, 24)
        path(o, "M{}L{}".format(dot(seg(p, K, .16)), dot(seg(p, K, .84))), GOLD_HI, 6, opacity=".75")

    # 减振器：筒身 + 伸向轮毂的活塞杆
    path(o, "M{}L{}".format(dot(SPRING_B), dot(seg(SPRING_B, K, .86))), INK, 28)
    path(o, "M{}L{}".format(dot(SPRING_B), dot(seg(SPRING_B, K, .86))), GOLD, 14)
    o.append('<rect x="{}" y="234" width="{}" height="44" rx="22" fill="#22222d" stroke="{}" '
             'stroke-width="3.5"/>'.format(SPRING_A[0] + 4, SPRING_B[0] - SPRING_A[0] + 12, GOLD_MID))

    # 弹簧座 + 折线弹簧
    ux, uy = unit(SPRING_A, SPRING_B)
    nx, ny = -uy, ux
    for p, half in ((SPRING_A, 62), (SPRING_B, 54)):
        path(o, "M{:.1f} {:.1f}L{:.1f} {:.1f}".format(p[0] - half * nx, p[1] - half * ny,
                                                      p[0] + half * nx, p[1] + half * ny), INK, 26)
        path(o, "M{:.1f} {:.1f}L{:.1f} {:.1f}".format(p[0] - half * nx, p[1] - half * ny,
                                                      p[0] + half * nx, p[1] + half * ny), GOLD_MID, 17)
    zz = zigzag(SPRING_A, SPRING_B, 46, 4)
    path(o, poly(zz), INK, 26)
    path(o, poly(zz), AU, 18)
    path(o, poly(zz), GOLD_HI, 5, opacity=".7")

    # 轮毂
    o.append('<circle cx="{}" cy="{}" r="46" fill="{}" stroke="{}" stroke-width="10"/>'.format(
        HUB[0], HUB[1], INK, AU))
    o.append('<circle cx="{}" cy="{}" r="15" fill="{}"/>'.format(HUB[0], HUB[1], GOLD))

    # 车架支点
    for p in (A, B):
        o.append('<circle cx="{}" cy="{}" r="17" fill="{}" stroke="{}" stroke-width="6"/>'.format(
            p[0], p[1], INK, GOLD_HI))
        o.append('<circle cx="{}" cy="{}" r="5.5" fill="{}"/>'.format(p[0], p[1], GOLD_HI))

    o.append("</svg>")
    return "\n".join(o)


def raster(svg, size, png):
    body = svg.replace('width="512" height="512"', 'width="{}" height="{}"'.format(size, size), 1)
    page = ('<!doctype html><html><head><meta charset="utf-8"><style>'
            'html,body{margin:0;padding:0;background:' + INK + ';overflow:hidden}'
            'svg{display:block}</style></head><body>' + body + "</body></html>")
    with tempfile.TemporaryDirectory() as td:
        f = Path(td) / "icon.html"
        f.write_text(page, encoding="utf-8")
        subprocess.run(
            [EDGE, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run",
             "--no-default-browser-check", "--force-device-scale-factor=1",
             "--default-background-color=0b0b0eff", "--window-size={},{}".format(size, size),
             "--screenshot={}".format(png), f.as_uri()],
            check=True, capture_output=True)
    return Path(png)


def main():
    svg = build_svg()
    (HERE / "icon.svg").write_text(svg, encoding="utf-8")
    print("母版 icon.svg ({} 字节)".format(len(svg)))

    made = []
    for size in SIZES:
        name = "icon-{}".format(size)
        out = HERE / name
        out.mkdir(exist_ok=True)
        png = raster(svg, size, out / (name + ".png"))
        if not png.exists():
            raise SystemExit("渲染失败: {}".format(png))
        made.append(png)
        for ext in ("jpg", "jpeg"):
            dst = out / "{}.{}".format(name, ext)
            subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(png),
                            "-q:v", "2", str(dst)], check=True, capture_output=True)
            made.append(dst)

    for f in sorted(made):
        print("  {:<28} {:>7.1f} KiB".format(f.relative_to(HERE).as_posix(), f.stat().st_size / 1024))


if __name__ == "__main__":
    main()
