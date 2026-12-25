# front-susp · 前双叉臂悬架硬点工作区

扫描模型位于 `susp-analyser/reference/gwm-tank-300-2021/front-susp/`（不入库）。

| 子目录 | 说明 |
| --- | --- |
| [`steps/`](steps/README.md) | 提取、校验、导出脚本（车型常量在此） |
| [`output/`](output/README.md) | 硬点/运动学/校验 JSON、CSV、Blender 场景与镜像 STL |
| [`png/`](png/README.md) | 三视图、探测过程、Blender 渲染、运动学图与硬点标注总览 |

数据最终由 `steps/41_export_js.py` / `steps/50_meshes.py` 写入 `../../../viewer/geometry.js`、`viewer/meshes.js`。
