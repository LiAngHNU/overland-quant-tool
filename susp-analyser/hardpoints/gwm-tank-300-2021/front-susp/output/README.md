# front-susp/output · 前悬架输出数据

| 文件 | 说明 |
| --- | --- |
| `hardpoints.json` / `hardpoints.csv` | 左侧约定的硬点坐标（球头、衬套孔、减振上下点、轮心等） |
| `kinematics.json` | 原厂姿态、主销内倾/后倾、外倾/前束、升高行程表与运动学校验结果（对应 `viewer/geometry.js` 冻结表） |
| `mount_slots.json` | 下控制臂前后安装孔内偏心螺丝可调范围与当前原厂位置 |
| `validation.json` / `validation_log.txt` | 逐点拟合残差、同轴复测与表面距离交叉验证记录 |
| `chassis_check.txt` | 车架侧复核输出 |
| `hardpoints.blend` / `hardpoints.blend1` | Blender 验证场景与自动备份（`*.blend*` 不入库，可由 `steps/35_scene.py` 重建） |
| `stl_left/` | 镜像生成的左侧 STL 集合（体积大，不入库；由 `steps/30_export.py` 重建） |
