# miniprogram/src/engine · 引擎胶水

| 文件 | 归属 | 说明 |
| --- | --- | --- |
| `env.js` | 手写 | 单一 global 对象，供由 `viewer/` 改写的 `kinematics*` / `mesh3d` 挂载与读取（小程序无 `window`） |
| `base64.js` | 手写 | 网格 base64 解码，不依赖 `atob` / `Buffer`，保证 `byteOffset === 0` |
| `theme.js` | 手写 | `getComputedStyle` 替身：两套主题配色与叠加层样式常量 |
| `stage.js` | 手写 | 舞台绘制核心：相机、轨道、量角器、读数、触摸手势，前后悬架与四视角 |
| `geometry.js` `kinematics.js` `geometry_rear.js` `kinematics_rear.js` `meshes.js` `meshes_rear.js` `mesh3d.js` `charts.js` | 生成 | 构建时从 `../../../viewer/` 拷入 `dist/engine/`，不在此保存副本 |

`dist/engine/charts.js` 与网页版共用同一份 `viewer/charts.js`（CommonJS + 浏览器双导出，构建时原样复制）；
修改图表布局、文案或帮助内容只需改 `viewer/charts.js` 后重跑 `miniprogram/build.py`。
