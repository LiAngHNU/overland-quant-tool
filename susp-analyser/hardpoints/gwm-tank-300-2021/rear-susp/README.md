# rear-susp · 后五连杆整体桥硬点工作区

扫描模型位于 `susp-analyser/reference/gwm-tank-300-2021/rear-susp/`（不入库）。坐标约定：`X +后`、`Y +右`、`Z +上`，
输出统一换算成左侧视角（`Y ≤ 0`）；潘哈德杆为跨车身件，两端眼孔保留实测位置不作镜像。

| 子目录 | 说明 |
| --- | --- |
| [`steps/`](steps/README.md) | 探测、汇总、交叉验证与导出脚本 |
| [`output/`](output/README.md) | 后桥硬点、校验、拟合原始记录与镜像 STL |
| [`png/`](png/README.md) | 过程图（当前以 `study/` 探测图为主） |

数据最终由 `steps/41_export_js.py` / `steps/50_meshes.py` 写入 `../../../viewer/geometry_rear.js`、`viewer/meshes_rear.js`。
