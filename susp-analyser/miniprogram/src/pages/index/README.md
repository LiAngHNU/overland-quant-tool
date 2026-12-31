# miniprogram/src/pages/index · 产品主页面

唯一会调用 `wx.*` 的页面，负责把舞台引擎与单图表面板引擎接到小程序的 canvas 2d / touch 事件上。
布局是三端基准（9:18 一屏不滚动，见 `../../../docs/ui-redesign.md`）：自绘顶部行 → 车型/年款/自定义改装卡片 →
悬架几何展示卡（工具条 → 左侧竖向车轮行程控制条 + canvas 舞台并排，后悬右侧再并一根行程条 → 画布下方定位读数条）→ 功能区卡
（4 等分 tab + 标题行 + 单张曲线画布 + 翻页引导，或开发中空态）→ 底部抽屉（自定义改装（含模拟四轮定位分组）/ 参数说明 / 四轮定位说明）。

| 文件 | 说明 |
| --- | --- |
| `index.js` | 页面逻辑：首帧数据与一屏高度预算（`remeasure` 弹性分配）、舞台/图表画布挂载与尺寸同步（`#plotA`/`#plotB` 按 `plotAlt` 重建；切悬架时 `pickSusp` 先 `stageOff` 卸载画布并落 `susp`、回调里挂载并 `reattachStage()`；`_syncLayout` 在切视角后按新列宽 resize）、触摸分发（车轮/车桥拖曳、双指缩放）、左右竖向行程条（后悬按 `data-s` 分 L/R 驱动 `tL`/`tR`；`barTicksFor(susp)` 生成 0.5″ 刻度，`_barTickSnap` 点按吸附、拖动连续）与数值/读数条同步、自定义改装（高度 10 档滑条 + 刻度线、上下控制臂 原厂/可调、标题栏「恢复原厂」`onAdjReset`）、模拟四轮定位分组（四滑块、`onAdjAlign` 一键定位 + 超差 toast、`residualData()` 偏差行、`onAdjHelp` 说明）、抽屉开关、图表横向滑动与跨视角翻页（`stepChart` / `onPrev` / `onNext` / `pagerOf` 翻页引导文案）、主题切换与本地存储、深链接参数解析（`?susp=rear&v=…&theme=…&lift=…&lca=1&sf=…` 等）、拖动中按帧合并与图表节流、分享路径 |
| `index.wxml` | 页面结构：顶部行、车型卡、舞台卡（工具条：左 前后悬架 / 右 加宽视图药丸 + 左右竖向行程条 + 画布 + 读数条）、功能区卡（tab + 标题行 + A/B 曲线画布 + 翻页引导 + 空态）、三类底部抽屉（`mod / help / note`）；图表内部（坐标轴、曲线、图例）在 canvas 内绘制 |
| `index.wxss` | 页面样式：两套主题变量、卡片与安全区、竖向行程条（左 accent / 右 alt）、读数条、药丸（视图 54px、原厂/可调 64px 等宽）、tab、抽屉与滑块、高度刻度线、四轮定位偏差行（`.ares`/`.arb`/`.r-good`/`.r-bad`）、翻页引导；不用通配符与兄弟选择器 |
| `index.json` | 页面配置 |

- 舞台绘制在 `../../engine/stage.js`，单张图表引擎是共享的 `viewer/plots.js`（构建到 `dist/engine/plots.js`）。
- 图表画布高度随剩余空间与 tab 切换变化，`index.js` 通过 `plotAlt` 在 `#plotA`/`#plotB` 间重建原生层。
- 改动后执行 `cd ../.. && python build.py && node test-mp.js`。
