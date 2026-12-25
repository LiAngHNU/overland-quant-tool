# hardpoints/tools · 可复用工具库

与具体车型无关的 Python 工具，由各悬架工作区的 `steps/*.py` 调用。详细用法见上级 [`../README.md`](../README.md)。

| 文件 | 作用 |
| --- | --- |
| `workspace.py` | 工作区定位与骨架：`W.ref / W.steps / W.out / W.png / W.viewer`，`workspace.use(__file__)`、`list/new/show` |
| `stlutil.py` | 二进制/ASCII STL 读取与顶点焊接 |
| `mesh.py` | 按 `PARTS` 表装载当前工作区 `reference/` 中的零件并缓存 |
| `bore.py` | 衬套孔拟合：端面环 RANSAC 圆 + 三维圆柱精修 |
| `primitives.py` | 圆柱/球面最小二乘拟合等基础几何 |
| `decimate.py` | 双边网格简化与双向表面偏差评估 |
| `kinematics.py` | 前双叉臂运动学求解器（与 `viewer/kinematics.js` 同构） |
| `kinematics_rear.py` | 后五连杆整体桥运动学求解器（与 `viewer/kinematics_rear.js` 同构） |
| `render.py` | 驱动 Blender 无头渲染，按文件名前缀落 `png/renders` 或 `png/kinematics` |
| `render_blender.py` | Blender 内运行的 Workbench 着色渲染器 |
| `__pycache__/` | Python 字节码缓存（忽略，不入库） |

依赖：Python 3.7+、numpy / scipy / matplotlib。渲染需要 Blender，默认路径可用环境变量 `BLENDER` 覆盖。
