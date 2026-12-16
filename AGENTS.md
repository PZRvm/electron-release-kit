# 给自动化代理的说明

这个仓库的长期说明都放在 `docs/` 下，会持续更新。开始工作前先读下面这些，以文档为准，不要凭以前的会话或记忆推断：

- [`docs/workflow/git-workflow.md`](docs/workflow/git-workflow.md)：分支与合并的工作流。功能分支从 `dev` 切出，通过 PR 合并进 `dev`；`main` 只在发版时更新。
- [`docs/development.md`](docs/development.md)：本机怎么跑测试和检查、CI 做了什么、怎么发版。
- [`docs/configuration.md`](docs/configuration.md)：`release-kit.config.json`、工作流输入与环境变量。
- [`docs/architecture.md`](docs/architecture.md)：代码结构。`src/lib` 按功能分了 8 个目录，目录之间只能往下依赖；改源码前先看它。

面向使用者的文档有三种语言：`docs/`（简体中文）、`docs/en/`、`docs/zh-TW/`。行为有变化时三份要同步。

官网（`docs/` 下的静态站点，由 `scripts/site/build.mjs` 构建）中所有面向使用者的文档和 FAQ 延伸阅读链接（如 `faq/`、`configuration/`、`how-it-works/`、`api/`）都必须生成站内独立网页并保持三语同步，不要把站内文档或 FAQ 链接直接指向 GitHub 上的 Markdown 文件；只有仓库源码、Demo 发布页、构建记录等真实外部入口指向 GitHub。

发现这里的说明与仓库的实际情况不符，先向用户指出来，再按实际情况修正文档。
