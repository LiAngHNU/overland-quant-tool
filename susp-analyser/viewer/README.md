# viewer · 悬架改装计算器网页版

所有数据与引擎的唯一真源。直接用浏览器打开 `app.html` 即可离线运行（无外链、无模块脚本、无内联脚本）。

## 文件

| 文件 | 说明 |
| --- | --- |
| `app.html` | 产品页：车型/年款/夜间模式、悬架几何动态展示（前/后悬架切换、舞台画布、读数、视角、行程按钮、拖拽提示、模拟四轮定位）、悬架几何图表（单张 `#plot` 画布 + 更多车型待开发）。布局与微信小程序版同步 |
| `app.js` | 产品页交互与舞台绘制：相机/轨道/量角器/读数/触摸拖动、前/后悬架模式切换、主题、升高预设、偏心螺丝与可调上臂滑块、一键四轮定位、图表适配器 |
| `charts.js` | 共用图表引擎（UMD）：单画布纵向堆叠 2:1 图窗，绘制标题、`?` 按钮、坐标轴、刻度、容差带/基准线、读数说明与内嵌帮助面板；`ChartsModule = {Charts, CURVES, VIEW_CURVES, NAME, HELP, keysFor, baseHeight}` |
| `plots.js` | 小程序端共享单图表面板引擎（CommonJS + 浏览器双导出，`miniprogram/build.py` 原样拷进 `dist/engine/plots.js`）：曲线数据（增益按当前行程相对行程 0 点的变化量）、容差带、高亮点与差值签、按视角可见图表裁剪（`VIEW_CURVES` / `REAR_VIEW_CURVES`）与帮助文案 |
| `geometry.js` | 前悬架硬点、原厂姿态、升高预设表与对齐规格（由硬点流程生成） |
| `geometry_rear.js` | 后整体桥硬点、行程范围与推进角/外倾规格（由硬点流程生成） |
| `kinematics.js` | 前双叉臂运动学求解器 `Wishbone`（浏览器挂全局，供 `app.js`/`index.html` 使用） |
| `kinematics_rear.js` | 后五连杆整体桥求解器 `SolidAxle`（含限位块、横向/纵向位移、推进角） |
| `meshes.js` / `meshes_rear.js` | 前/后悬架简化灰模与量化网格数据 |
| `mesh3d.js` | 软件 3D 渲染器：投影、深度排序、光照、描边、地面网格 |
| `index.html` | 桌面版硬点查看器：读取同一套求解器，拖动行程查看角度并旋转模型 |
| `test-app.js` | 产品页无头自检：用 DOM/canvas 录制桩逐条验证数据、交互、图表画布布局、帮助面板、多端合规约束 |
| `test-mesh.js` | 网格简化与渲染链路自检 |
| `test-viewer.js` | 桌面硬点查看器求解与标注自检 |

## 运行与测试

```bash
cd susp-analyser/viewer
# 浏览器打开 app.html 或 index.html
node test-app.js
node test-mesh.js
node test-viewer.js
```

## 页面结构（与小程序对齐）

- 顶部标题 + 车型/年款/夜间模式卡片。
- `<div class="sec secrow"><span>悬架几何动态展示</span><div id="axle">…</div></div>` 独立于舞台卡片。
- 舞台卡片 `#motion` 内：`#board`（画布、左上读数、右上视角按钮、两侧行程按钮）、`#tip` 提示、`#adj` 模拟四轮定位。
- `<div class="sec" id="curveSec">悬架几何图表</div>` 后接 `#curve` 卡片，内部只有 `<canvas id="plot">` 与 `更多车型待开发`。
- `app.js` 中的 `chartStage` 把前后悬架的系列/指标/规格接到 `charts.js`；`paintCharts()` 根据 `st.view` 决定绘制或隐藏图表区域，
  `三维` 视角 `keys()` 为空，整块图表隐藏。
- 修改图表样式或帮助文案时改 `charts.js`（小程序与离线小工具共用）；修改页面结构时同步 `miniprogram/src/pages/index/` 与 `app.html`。
