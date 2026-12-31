# miniprogram/src · 小程序源码

`../build.py` 会把本目录原样拷进 `dist/`，再把 `../../viewer/` 的引擎文件拷进 `dist/engine/`。
本目录只保留手写的小程序外壳；**产品页 UI 排布以这里为基准**，网页版与离线小工具跟随同步（需求见 `../../docs/ui-redesign.md`）。

| 文件 / 目录 | 说明 |
| --- | --- |
| `app.js` | 小程序入口 `App({})` |
| `app.json` | 页面注册与全局窗口样式（`navigationStyle: custom`，顶部行自绘；深色底） |
| `app.wxss` | 全局样式与配色变量（与 `viewer/`、`engine/theme.js` 三方对齐） |
| `project.config.json` | 开发者工具工程配置（`touristappid` 占位，发布前替换为真实 AppID） |
| `sitemap.json` | 搜索索引配置 |
| `assets/` | 顶部行图标（`icon.png`） |
| `engine/` | 手写引擎胶水（`env/base64/theme/stage`）；`plots.js` 等由构建脚本生成到 `dist/engine/` |
| `pages/` | 页面目录，当前只有 `index/` 单页 |

修改本目录后重新 `python build.py` 并运行 `node test-mp.js`。
