# minitool-zip-builder/scripts

小工具 zip 产物审计脚本，校验确定性打包结构、顶层入口、文件类型与文本体积限制（zip 建议 2 MiB、上限 10 MiB，文本合计提示线 5 MiB 等）。

| 文件 | 用法 |
| --- | --- |
| `audit_artifact.py` | `python audit_artifact.py <zip>`（或作为模块导入） |
| `audit_artifact.mjs` | `node audit_artifact.mjs <zip>`，规则与 Python 版一致，供无 Python 环境使用 |

`minitool/build.py` 已内建同类检查；本目录脚本用于独立复核产物。
