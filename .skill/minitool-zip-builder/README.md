# minitool-zip-builder

小红书小工具构建开发 skill。入口文档是 [`SKILL.md`](SKILL.md)（包含完整工作流程与自检要求），本 README 只做索引。

| 路径 | 说明 |
| --- | --- |
| `SKILL.md` | skill 主体：把小工具 / H5 页面打包为符合容器规范的离线 zip 的步骤与门禁 |
| `skill-package.json` | skill 元数据（名称、版本） |
| [`references/`](references/README.md) | 容器能力、JS/CSS 兼容性、跨端适配、性能预算、离线 H5 优化与 zip 产物规范 |
| [`scripts/`](scripts/README.md) | 产物审计脚本（Python 与 Node 两个版本） |

本项目用它约束 `susp-analyser/minitool/` 的打包装配与体积检查。
