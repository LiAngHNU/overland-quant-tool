# miniprogram/src/engine · 引擎胶水

| 文件 | 归属 | 说明 |
| --- | --- | --- |
| `env.js` | 手写 | 单一 global 对象，供由 `viewer/` 改写的 `kinematics*` / `mesh3d` 挂载与读取（小程序无 `window`） |
| `base64.js` | 手写 | 网格 base64 解码，不依赖 `atob` / `Buffer`，保证 `byteOffset === 0` |
| `theme.js` | 手写 | `getComputedStyle` 替身：两套主题配色与叠加层样式常量 |
| `stage.js` | 手写 | 舞台绘制核心：相机、按图标注、硬点圆圈（`hardpoint/hardpoints`）、触摸手势、高度档位与安装点求解（`stockShift` 默认最小误差安装位、`alignAdj` 静止姿态确定性求解、`restResidual` 静止姿态偏差）、`resetAll`、后悬左右独立行程（`setRear`/`setRearSide`）、读数（`readoutData`）（`P.series`/`baseSeries`/`setRel`/`setHeight`/`applyAdj`/`alignAdj` 等） |
| `geometry.js` `kinematics.js` `geometry_rear.js` `kinematics_rear.js` `meshes.js` `meshes_rear.js` `mesh3d.js` `plots.js` | 生成 | 构建时从 `../../../viewer/` 拷入 `dist/engine/`，不在此保存副本 |

`dist/engine/plots.js` 与网页版共用同一份 `viewer/plots.js`（CommonJS + 浏览器双导出，构建时原样复制）；
修改图表布局、坐标轴、文案或帮助内容只需改 `viewer/plots.js` 后重跑 `miniprogram/build.py`。
