# 如何把 Electron 安装包发布到 GitHub Release

Electron Release Kit 把同一版本的各平台产物汇总到一个 GitHub Release 草稿中。工作流按发布计划核对每个远端文件，全部通过后再公开。

跨平台 Electron 应用通常需要在不同的 CI 运行器上分别打包，一旦某个平台上传中断，很容易留下残缺版本或清单不一致的 Release。Electron Release Kit 将只读的构建任务与具备写入权限的发布任务隔离，先上传到 GitHub Release 草稿并逐一核对大小与 SHA-256 摘要，全部通过后才公开发布，且绝不覆盖已公开的旧版本。

## 五阶段发布流水线

| 阶段              | 核心命令          | 校验与防护重点                                                                     |
| ----------------- | ----------------- | ---------------------------------------------------------------------------------- |
| 1. 版本门禁       | erk version       | 在 npm ci 之前仅用 Node 内置模块运行，核对版本号、锁文件、发布说明与纯文档跳过规则 |
| 2. 多目标并行打包 | erk build         | 按 targets 并行构建，自动设置 CSC_FOR_PULL_REQUEST=true 并保持仓库原始换行符       |
| 3. macOS 收尾校验 | erk mac-artifacts | 执行严格 codesign 校验、原生桥加载冒烟、EdDSA appcast 签名与 hdiutil verify        |
| 4. 跨平台汇总校验 | erk collect       | 核对 appcast 签名、latest\*.yml 的 SHA-512、发布说明完整性，并合并 Windows 清单    |
| 5. 原子公开发布   | erk publish       | 上传全部产物与 SHA256SUMS.txt 到草稿 Release，远端核对大小与 SHA-256 后公开        |

## 先预览版本变更

在应用目录运行下面的命令，选择高于当前版本的稳定版本号。确认预览后，去掉 --print 再运行一次，保存版本号、锁文件和发布说明，并在发版 PR 中审核这些改动。

```bash
npx erk prepare-release --print
```

## 发版前自检清单

- 确认 package.json 为稳定的 X.Y.Z 版本，且通过 npm version 或 erk prepare-release 与锁文件保持一致。
- 确认 electron-builder 的首个 publish 配置或 package.json 的 repository 指向公开的 GitHub 仓库。
- 提交符合 changelogs/\*\*/release-notes-v<version>.md 规则的发布说明（或在配置中将 releaseNotes.strict 设为 false）。
- 保留 .github/workflows/release.yml 中检查 PR 已合并且来自同一仓库的安全条件。

## 合并后怎么验收？

对照 package.json 核对标签，按目标架构检查安装包和更新源。下载 SHA256SUMS.txt 和相应文件，逐项核对摘要。只看到 Windows 安装包还不够，已安装的客户端还需要 latest.yml。

## 为什么工作流跳过了发布？

先检查 PR 是否已合并、来源分支是否符合配置、版本检查是否通过。标签已有公开版本时可能跳过。先查看草稿和日志，再决定是否需要改版本。

## 上传到一半 CI 失败会覆盖线上版本吗？

不会。已发布的 Release 永远不会被覆盖。中断的附件会留在草稿 Release 中，重试工作流时会自动定位该草稿并仅补传缺失附件，校验通过后再公开。

## 只改文档的 PR 合并后会触发重新打包吗？

当当前版本号已经发布时不会触发。版本门禁在 npm ci 之前检查 git diff，若仅改动 Markdown、docs/**、.github/** 或 LICENSE，会自动跳过构建并直接通过。

## Electron Release Kit 发布的是 Electron 本身吗？

它发布的是你的应用。以示例应用 v1.0.1 为例，这次只发布 macOS 版，共有 8 个文件。两种架构各有一个首次安装用的 DMG、一个更新用的 ZIP 和一个 Sparkle 更新源，另有共享的发布说明 release-notes-v1.0.1.md 和校验清单 SHA256SUMS.txt。

- [项目文档](https://github.com/PZRvm/electron-release-kit/blob/main/docs/how-it-works.md)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-CN/quickstart/)
- [示例应用版本 v1.0.0](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.0)
- [示例应用版本 v1.0.1](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.1)
- [发布记录](https://github.com/PZRvm/electron-release-kit-demo/actions/runs/48626829485)
- [v1.0.1 · release.yml](https://github.com/PZRvm/electron-release-kit-demo/blob/v1.0.1/.github/workflows/release.yml)

## 相关指南

[用 GitHub Actions 自动发布 Electron 应用](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-github-actions/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-release/)
