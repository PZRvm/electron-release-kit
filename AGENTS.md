# 给自动化代理的说明

这个仓库的长期说明都放在 `docs/` 下，会持续更新。开始工作前先读下面这些，以文档为准，不要凭以前的会话或记忆推断：

- [`docs/workflow/git-workflow.md`](docs/workflow/git-workflow.md)：分支与合并的工作流。功能分支从 `dev` 切出，通过 PR 合并进 `dev`；`main` 只在发版时更新。
- [`docs/development.md`](docs/development.md)：本机怎么跑测试和检查、CI 做了什么、怎么发版。
- [`docs/configuration.md`](docs/configuration.md)：`release-kit.config.json`、工作流输入与环境变量。
- [`docs/architecture.md`](docs/architecture.md)：代码结构。`src/lib` 按功能分了 8 个目录，目录之间只能往下依赖；改源码前先看它。

面向使用者的文档有三种语言：`docs/`（简体中文）、`docs/en/`、`docs/zh-TW/`。行为有变化时三份要同步。

发现这里的说明与仓库的实际情况不符，先向用户指出来，再按实际情况修正文档。

## 本地的 `book/` 目录

`book/` 放只在本机使用的资料，不提交：它在 `.git/info/exclude` 里被忽略，不写进 `.gitignore`，所以新克隆的仓库里没有它。长期说明仍以上面的 `docs/` 为准，`book/` 只是干活时用的图纸；想先看全貌，读 `book/skeleton/README.md`。

```text
book/
├── plans/       实现计划，一份计划一个文件；plans/README.md 是模板
└── skeleton/    项目骨架：入口、目录地图、各层职责、发现的问题
```

- 多步骤的改动（要改多个文件，或分几个阶段）先在 `book/plans/YYYY-MM-DD-<功能名>.md` 写计划：按 `plans/README.md` 的模板写，带 To-do 清单。一两行就能改完的不用写。
- 照计划施工：按 To-do 的顺序做，做完一项就把 `- [ ]` 改成 `- [x]`；中断后从第一个没勾的项接着做。计划里没写的事不做。
- `book/` 不存在时按上面的结构新建，并把 `/book/` 加进 `.git/info/exclude`。不要把它写进 `.gitignore`，也不要 `git add` 它。
