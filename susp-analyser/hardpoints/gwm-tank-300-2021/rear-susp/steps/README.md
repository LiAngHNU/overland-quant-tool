# rear-susp/steps · 后悬架提取流程

| 阶段 | 脚本 | 作用 / 产物 |
| --- | --- | --- |
| 观察 | `01_explore.py` `02_zoom.py` `03_probe.py` `04_detail.py` | 零件范围、放大面云、安装眼孔圆柱拟合与轮心测量、安装孔特写 |
| 支架复核 | `05_chassis.py` `06_brackets.py` `07_wheel.py` | 车架支架孔测量并与连杆/潘哈德/减振器眼孔交叉核对，探测后轮旋转轴与减振下点 |
| 硬点 | `10_measure.py` | 汇总五连杆/潘哈德/减振器全部安装点与轮心轴线 |
| 汇总校验 | `30_export.py` `31_verify.py` `32_crossval.py` | 合并拟合、镜像右侧件、导出硬点/CSV 与 `stl_left/`，校验镜像与交叉复核 |
| 运动学 | `40_check_kin.py` `41_export_js.py` | 校验五连杆求解器、扫行程/侧倾，生成 `viewer/geometry_rear.js` |
| 网格 | `50_meshes.py` | 简化并量化后桥零件灰模，生成 `viewer/meshes_rear.js` |
| `__pycache__/` | — | 字节码缓存（忽略，不入库） |
