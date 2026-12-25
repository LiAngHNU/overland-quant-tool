# susp-analyser · 悬架改装计算器

长城坦克 300（2021 款）悬架升高/四轮定位计算器的全部子工程。数据来自实车扫描模型（`reference/`，本地保留、不入库），
硬点提取在 `hardpoints/`，计算与展示引擎在 `viewer/`，再由构建脚本派生离线小工具与微信小程序。

## 目录

| 目录 | 角色 | 说明 |
| --- | --- | --- |
| [`hardpoints/`](hardpoints/README.md) | 数据源 | 扫描模型硬点/衬套孔提取工具、各悬架工作区、输出 JSON/CSV 与过程 PNG |
| [`viewer/`](viewer/README.md) | 唯一真源 | 网页版 `app.html`（产品页）、`index.html`（桌面硬点查看器）、几何/运动学/网格/图表引擎与三套测试 |
| [`minitool/`](minitool/README.md) | 分发 | 小红书小工具离线 H5：`build.py` 把 `viewer/` 打包为 `susp-lift-calculator.zip` |
| [`miniprogram/`](miniprogram/README.md) | 界面基准 / 分发 | 微信小程序：`build.py` 生成 `dist/`；**三端 UI 排布以小程序版为准** |
| [`promo/`](promo/README.md) | 素材 | 手机竖屏 live 视频、封面与四轮定位总结图，均由脚本驱动真实页面抓帧 |
| [`icon/`](icon/README.md) | 素材 | 黑金图标 SVG、生成脚本与 1024/512/144 三档导出 |
| `reference/` | 本地数据 | 原始扫描 STL 与镜像后的模型（体积大，`.gitignore` 排除，不入库） |

## 界面同步约定

三端产品页使用同一套排布（以 `miniprogram/src/pages/index/` 为准）：

1. 顶部 `<h1>悬架改装计算器</h1>`，下接车型/年款/夜间模式卡片。
2. 独立小节标题行 `.sec.secrow`：`悬架几何动态展示` + 右侧 `前悬架/后悬架` 切换，位于舞台卡片之外。
3. 舞台卡片：画布、左上四行读数、视角切换、行程按钮、画布下拖拽提示、可折叠的「模拟四轮定位」面板。
4. 独立小节标题行 `悬架几何图表`，下接一张整宽 `#plot` 画布：每个图窗固定 2:1 宽高比纵向排列，图窗内绘制标题、坐标轴、
   刻度、读数说明和 `?` 按钮；说明面板内嵌展开、可同时打开多个；三维视角整块隐藏。

`viewer/app.html` 与 `viewer/app.js` 已按此同步，`viewer/charts.js` 是前后端共用的图表引擎
（浏览器挂 `window.ChartsModule`，Node/小程序走 CommonJS）。修改图表逻辑只改 `viewer/charts.js`，
再重跑 `miniprogram/build.py` 与 `minitool/build.py`。

## 数据流

```
reference/<vehicle>/<axle>/*.stl
  └─ hardpoints/<vehicle>/<axle>/steps/*.py   （tools/ 复用库）
       ├─ output/hardpoints.json / kinematics.json / validation.json
       └─ 40/41_export_js.py、50_meshes.py ──> viewer/geometry*.js、viewer/kinematics*.js、viewer/mesh*.js
                                                  ├─ viewer/（网页版）
                                                  ├─ minitool/build.py ──> minitool/susp-lift-calculator.zip
                                                  └─ miniprogram/build.py ──> miniprogram/dist/
```
