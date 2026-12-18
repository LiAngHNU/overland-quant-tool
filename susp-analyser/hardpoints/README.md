# 硬点提取工程

按 **车型-年款 / 前、后悬架** 分工作区存放扫描模型、提取脚本、导出数据与图片素材。
`viewer/` 是唯一真源：`41_export_js.py` / `50_meshes.py` 把本目录测出的数据写进 `viewer/geometry.js`、
`viewer/meshes.js`，改完再重跑 `miniprogram/build.py`（或 `minitool/build.py`）即可。

## 目录规范

```
susp-analyser/
  reference/<vehicle>/<axle>/        原始扫描 STL（大文件，不进 git）
  hardpoints/
    tools/                           可复用工具（与具体车型无关）
    <vehicle>/<axle>/
      steps/                         该悬架专有的提取过程脚本（含车型常量）
      output/                        硬点、运动学、校验数据与镜像件
      png/
        views/                       各零件三视图 + 轴测投影（p_*）
        study/                       局部放大 / 探测 / 清洗（z_ probe_ chk_ look_ raw_ clean_）
        renders/                     Blender 着色渲染（b_* t_*）
        kinematics/                  运动学分析渲染（k_* m_*）
        export/                      硬点标注总览（hp_*）与逐点特写 export/closeups/
```

命名约定：

- `vehicle`：小写短横线，`品牌-车型-年款`，如 `gwm-tank-300-2021`（长城坦克 300 · 2021 款）
- `axle`：`front-susp` / `rear-susp`
- 现有工作区：`gwm-tank-300-2021/front-susp`（对应 `reference/gwm-tank-300-2021/front-susp/` 的 14 个 STL）

## 可复用工具（`hardpoints/tools/`）

| 模块 | 作用 |
| --- | --- |
| `workspace.py` | 工作区定位与建骨架：`W.ref / W.steps / W.out / W.png / W.viewer`，`W.out_file()`、`W.png_file(name, kind)` |
| `stlutil.py` | 纯 numpy 二进制/ASCII STL 读取 + 顶点焊接 |
| `mesh.py` | 按 `PARTS` 表从当前工作区 `reference/` 装载零件并缓存；`load / geom / normals / sample` |
| `bore.py` | 衬套孔拟合：端面环 RANSAC 圆拟合 + 三维圆柱精修（`ring_bore` / `face_data` / `circle_fit_ls`） |
| `primitives.py` | 圆柱 / 球面最小二乘拟合等基础几何 |
| `decimate.py` | 双边网格简化与双向表面偏差评估（`bilateral_grid / decimate / chamfer / stats`） |
| `kinematics.py` | 双叉臂运动学求解器（`from_hardpoints(hp, spin_axis)`，与 `viewer/kinematics.js` 同构） |
| `render.py` | 驱动 Blender 无头渲染：`render(name, parts, view, ...)`，按文件名前缀自动落 `png/renders` 或 `png/kinematics`，也可显式 `bucket=` |
| `render_blender.py` | Blender 内运行的 Workbench 着色渲染器；STL 目录由 `render.py` 通过配置传入 |

依赖：Python 3.7+、numpy / scipy / matplotlib（`06`–`13` 画图用）；Blender 默认路径
`D:\Program Files\Blender\blender.exe`，可用环境变量 `BLENDER` 覆盖。

### 在 step 脚本里使用工作区

每个 step 脚本开头固定四行（按脚本所在目录自动识别车型/悬架，之后所有工具都跟着走）：

```python
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'tools'))
import workspace
W = workspace.use(__file__)
```

从外部调用工具（如 `python hardpoints/tools/render.py`）时，用环境变量 `SUSP_WORK=<vehicle>/<axle>`
指定工作区；只有一个工作区时自动选中。脚本里不要再写死 `../../reference` 或 `output/` 路径，
一律用 `W.ref`、`W.out_file(...)`、`W.png_file(...)`。

## 新增车型 / 年款 / 前后悬架

```bash
python hardpoints/tools/workspace.py list
python hardpoints/tools/workspace.py new byd-tang-2023 rear-susp   # 建好 reference/ 与 steps/output/png 骨架
python hardpoints/tools/workspace.py show                         # 核对路径
```

1. 把扫描 STL 放进 `reference/<vehicle>/<axle>/`。文件名与 `mesh.PARTS` 的映射表一致
   （`悬架_上控制臂.stl`、`悬架_下控制臂.stl`、`悬架_车轮.stl` 等）；若新扫描命名不同，在
   `tools/mesh.py` 的 `PARTS` 里补充/调整，或在新的 steps 里自行装载。
2. 把现有 steps 复制到新工作区，改其中带坐标常量的脚本（拟合框、指标目标值等）；通用库无需改动。
3. 按下面的顺序跑流程，产物会自动分桶落到新工作区的 `output/` 与 `png/`。

## 当前流程：`gwm-tank-300-2021/front-susp`

| 步骤 | 做什么 | 产物 |
| --- | --- | --- |
| `06_views.py` | 每个零件的三视图 + 轴测散点 | `png/views/p_*.png` |
| `07_datum.py` | 对称面 / 纵向轴基准拟合 | 终端输出 |
| `08_zoom.py` `09_probe.py` | 局部放大与孔轴探测 | `png/study/z_* probe_*` |
| `11`–`19` `21`–`27` | 各安装点探针：双叉臂衬套、减振上下点、球头、转向拉杆、轮心 | 终端输出（拟合依据） |
| `20_krender.py` | 关键部位的 Blender 特写 | `png/kinematics/k_*.png` |
| `30_export.py` | 汇总硬点、推导角度、镜像生成左侧 STL、导出 JSON/CSV | `output/hardpoints.json/.csv`、`output/stl_left/` |
| `31_verify.py` | 校验镜像 STL 的几何/朝向/轮心 | 终端输出 |
| `32_crossval.py` | 逐点交叉验证（拟合残差、配合件同轴复测、表面距离） | `output/validation.json` |
| `33_chassis_check.py` `34_pitch.py` | 车架侧复核、扫描台俯仰/侧倾 | 终端输出（存 `output/chassis_check.txt` 等） |
| `35_scene.py` | Blender 验证场景：标记点 + 主销轴线 | `output/hardpoints.blend`、`png/export/hp_*.png` |
| `36_closeups.py` | 逐硬点特写（标记球嵌在真实孔里） | `png/export/closeups/*.png` |
| `40_check_kin.py` | 跑运动学求解、拟合原厂高度、生成升高行程表 | `output/kinematics.json` |
| `41_export_js.py` | 生成网页版几何数据 | `viewer/geometry.js` |
| `50_meshes.py` | 网格简化 + 量化成手机端灰模 | `viewer/meshes.js` |

```bash
cd susp-analyser/hardpoints
python gwm-tank-300-2021/front-susp/steps/30_export.py
python gwm-tank-300-2021/front-susp/steps/40_check_kin.py
python gwm-tank-300-2021/front-susp/steps/41_export_js.py
python gwm-tank-300-2021/front-susp/steps/50_meshes.py
# Blender 内运行的两步：
blender --background --python gwm-tank-300-2021/front-susp/steps/35_scene.py
blender --background --python gwm-tank-300-2021/front-susp/steps/36_closeups.py
```
