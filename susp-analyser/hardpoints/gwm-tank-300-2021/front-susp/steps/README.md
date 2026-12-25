# front-susp/steps · 前悬架提取流程

按编号顺序运行；所有脚本通过 `workspace.use(__file__)` 自动定位工作区，不要写死相对路径。

| 阶段 | 脚本 | 作用 / 产物 |
| --- | --- | --- |
| 观察 | `06_views.py` `07_datum.py` `08_zoom.py` `09_probe.py` | 零件三视图、基准面/基准轴拟合、局部放大与孔轴探测 |
| 探针 | `11_uca.py` `12_scan.py` `13_check.py` `14_eyelet.py` `15_circles.py` `16_probe2.py` `17_knuckle.py` `18_lower.py` `19_balls.py` `21_kingpin.py` `22_low.py` `23_bj.py` `24_kingpin2.py` `25_lca_sweep.py` `26_wheel_trod.py` `27_last.py` | 上/下控制臂衬套、减振上下点、球头、转向拉杆、轮心与主销轴线拟合，以及下臂安装孔位扫描 |
| 渲染 | `20_krender.py` | 关键部位 Blender 特写（`png/kinematics/k_*`） |
| 汇总 | `30_export.py` `31_verify.py` `32_crossval.py` `33_chassis_check.py` `34_pitch.py` | 镜像生成左侧 STL、导出硬点、校验与交叉验证、车架/扫描台姿态复核 |
| 标注 | `35_scene.py` `36_closeups.py` | Blender 验证场景与逐硬点特写（后两步在 Blender 内运行） |
| 导出 | `37_mount_slots.py` `40_check_kin.py` `41_export_js.py` `50_meshes.py` | 下臂偏心孔行程、运动学拟合、生成 `viewer/geometry.js` 与 `viewer/meshes.js` |
