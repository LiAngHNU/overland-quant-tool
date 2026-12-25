# promo · 宣传素材

手机竖屏演示视频、封面与四轮定位总结图。全部由脚本驱动真实的 `viewer/app.html`（真实拖动路径）抓帧生成，
不手绘界面截图。

## 文件

| 文件 | 说明 |
| --- | --- |
| `capture.js` | 前/侧/俯视 live 抓帧：CDP 控制 Edge，按 `node capture.js [views] [fps]` 运行，输出 9:18.7（1080×2244）竖屏帧与 `live-*.mp4`、`cover-*.png` |
| `capture-rear.js` | 后悬架（后视/俯视）live 抓帧 |
| `capture-align.js` | 模拟四轮定位（原厂/可调上臂）live 抓帧，生成 `live-align-*.mp4`、`cover-align-*.png` |
| `align-live.html` / `summary-align.html` | 四轮定位总结卡与总结图的模板页面 |
| `live-*.mp4` | 竖屏 9:18 1080×2160 MP4（用户可转为 live 图），时长控制在 3.9 s 内 |
| `cover-*.png` | 各视频对应封面 |
| `align-summary.png` | 四轮定位总结卡导出图（深色底、金色强调，文案与配色固定） |

## 约定

- 画面尺寸与节奏：9:18 竖屏，单条约 3.9 s，适合抖音/小红书 live 图。
- 总结卡：深色底 + 金色重点色，标题/结论文案固定，不随意改动措辞与配色。
- 素材由脚本重跑即可复现，浏览器路径默认 Windows Edge + Chrome DevTools Protocol；如路径不同改脚本顶部常量。
