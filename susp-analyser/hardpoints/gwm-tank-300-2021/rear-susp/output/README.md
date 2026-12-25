# rear-susp/output · 后悬架输出数据

| 文件 | 说明 |
| --- | --- |
| `hardpoints.json` / `hardpoints.csv` | 后五连杆、潘哈德杆、减振器、桥壳与轮心的左侧约定硬点 |
| `kinematics.json` | 整体桥行程范围、推进角/外倾规格与运动学校验结果（对应 `viewer/geometry_rear.js`） |
| `raw_fits.json` | 各安装眼孔的原始拟合记录 |
| `validation.json` | 硬点交叉验证结果 |
| `stl_left/` | 镜像后的左侧 STL 集合（体积大，不入库；由 `steps/30_export.py` 重建） |
