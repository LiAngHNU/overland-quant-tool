# overland-quant-tool

悬架改装计算器（长城坦克 300 · 2021 款）的完整工程：从扫描模型提取硬点、建立前双叉臂与后五连杆整体桥运动学，到网页版、离线小工具与微信小程序三端界面，以及图标、宣传素材。

## 目录

| 目录 | 说明 |
| --- | --- |
| [`susp-analyser/`](susp-analyser/README.md) | 主工程：硬点数据、求解器、三端界面、图标与宣传素材 |
| [`.skill/minitool-zip-builder/`](.skill/minitool-zip-builder/README.md) | 小红书小工具离线 zip 的构建规范与审计脚本（skill） |

`susp-analyser/` 下：

| 目录 | 说明 |
| --- | --- |
| [`hardpoints/`](susp-analyser/hardpoints/README.md) | 扫描硬点提取：工具库、各车型/悬架工作区、输出数据与过程图 |
| [`viewer/`](susp-analyser/viewer/README.md) | 网页版真源：产品页 `app.html`、桌面查看器 `index.html`、求解/渲染引擎与测试 |
| [`minitool/`](susp-analyser/minitool/README.md) | 小红书小工具离线包：`build.py` 从 `viewer/` 打包出 zip |
| [`miniprogram/`](susp-analyser/miniprogram/README.md) | 微信小程序：产品页布局的基准版本，`build.py` 生成 `dist/` |
| [`promo/`](susp-analyser/promo/README.md) | 宣传素材：手机竖屏 live 视频、封面、四轮定位总结图 |
| [`icon/`](susp-analyser/icon/README.md) | 应用图标源文件与各尺寸导出 |
| `reference/` | 原始扫描 STL（体积大，已在 `.gitignore` 中排除，不入库） |

## 三端关系

- **界面布局以微信小程序版为准**：标题、车型/年款/夜间模式卡片、「悬架几何动态展示」小节标题行（含前/后悬架切换）、
  舞台卡片（画布 + 读数/视角/行程按钮 + 拖拽提示 + 默认折叠的「模拟四轮定位」）、「悬架几何图表」小节标题行、
  单张整宽纵向堆叠的图表画布（固定 2:1 图窗，标题/坐标轴/说明面板全画在画布内）。
- **`susp-analyser/viewer/` 是数据与引擎唯一真源**：`charts.js`、`geometry*.js`、`kinematics*.js`、
  `mesh*.js` 由两套构建脚本取用；`minitool/build.py` 直接打包 `viewer/` 页面，
  `miniprogram/build.py` 把同一批引擎改写成 CommonJS 后输出到 `miniprogram/dist/`。
- 改界面时先改小程序模板/样式，再把同样的结构与文案同步到 `viewer/app.html`、`viewer/app.js`，最后重跑两个构建脚本。

## 常用命令

```bash
cd susp-analyser/viewer
node test-app.js          # 产品页无头自检（DOM/canvas 录制桩）
node test-mesh.js         # 网格简化链路自检
node test-viewer.js       # 桌面硬点查看器自检

cd susp-analyser/miniprogram
python build.py           # 生成 dist/（21 个文件 + 内置审计）
node test-mp.js           # 小程序无头自检

cd susp-analyser/minitool
python build.py           # 生成 dist/ 与 susp-lift-calculator.zip
```

提交约定：`susp-analyser/reference/`、各 `dist/`、`stl_left/`、`*.blend*`、`__pycache__/` 不入库；扫描模型文件不要提交。
