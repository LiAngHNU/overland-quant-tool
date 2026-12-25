# minitool · 小红书小工具离线包

把 `viewer/` 产品页打包成小红书小工具容器可加载的离线 H5 zip。页面结构、样式与脚本直接取自 `viewer/`，不做二次编写。

## 文件

| 路径 | 说明 |
| --- | --- |
| `build.py` | 复制 `viewer/app.html` 为 `index.html`，把 `viewer/` 的脚本平铺复制到 `dist/` 并打 zip，同时做容器合规审计 |
| `susp-lift-calculator.zip` | 可上传的小工具包（顶层直接是 `index.html`，脚本 9 个：`geometry/kinematics/geometry_rear/kinematics_rear/meshes/meshes_rear/mesh3d/charts/app`） |
| `dist/` | 解包中间目录，内容与 zip 相同，`*.gitignore` 已排除，每次构建重新生成 |

## 构建

```bash
cd susp-analyser/minitool
python build.py
```

构建会校验：包根有 `index.html`、无内联脚本、无外部链接、脚本全为 `./` 相对路径、
无被禁 API、文本体积低于提示线、zip 顶层无多余目录。审计规则来自
[`.skill/minitool-zip-builder/`](../../.skill/minitool-zip-builder/README.md)。

修改 `viewer/app.html`、`viewer/app.js` 或 `viewer/charts.js` 后重跑本脚本即可同步离线包。
