# icon · 应用图标

黑底金色图标：抽象的 V 形叉臂 + 螺旋弹簧 + 减振器，金色取自 `viewer/app.html` 的 `--accent`（`#d9a441`）。

| 文件 | 说明 |
| --- | --- |
| `icon.svg` | 矢量源文件 |
| `make_icon.py` | 用 Microsoft Edge 无头渲染 SVG，导出三档 PNG/JPG |
| `icon-1024/` | 1024×1024 导出（png / jpg / jpeg） |
| `icon-512/` | 512×512 导出（png / jpg / jpeg） |
| `icon-144/` | 144×144 导出（png / jpg / jpeg，小程序/小工具常用尺寸） |

```bash
python susp-analyser/icon/make_icon.py
```
