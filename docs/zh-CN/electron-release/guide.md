# Electron 打包发布：如何将应用上传到 GitHub Releases？

用 electron-builder 打包 Electron 应用，通过 GitHub Actions 把 macOS、Windows 和 Linux 的安装包、自动更新清单和发布说明一起发布到 GitHub Releases。

首次发版时，在公开 GitHub 仓库的应用目录安装 electron-release-kit（ERK），在仓库根目录运行 npx erk init。选好发布平台，包含 macOS 时配置 Sparkle 密钥。准备应用版本号和发布说明，再把同仓库的 PR 合入发布分支。ERK 先把文件上传到草稿，逐个校验后再公开。

## 用 GitHub CLI 核对一次真实发版

示例应用 v1.0.1 只发布了 macOS 版。arm64 和 x64 各有一个首次安装用的 DMG、一个更新用的 ZIP 和一份 Sparkle 更新清单，另有共享的发布说明和 SHA256SUMS.txt。运行这条只读命令，应看到 tag 为 v1.0.1、draft 为 false、files 为 8。

```bash
gh release view v1.0.1 --repo PZRvm/electron-release-kit-demo \
  --json tagName,isDraft,assets \
  --jq '{tag: .tagName, draft: .isDraft, files: (.assets | length)}'
```

## 五阶段发布流水线

| 阶段              | 核心命令          | 校验与防护重点                                                                     |
| ----------------- | ----------------- | ---------------------------------------------------------------------------------- |
| 1. 版本门禁       | erk version       | 在 npm ci 之前仅用 Node 内置模块运行，核对版本号、锁文件、发布说明与纯文档跳过规则 |
| 2. 多目标并行打包 | erk build         | 按 targets 并行构建，自动设置 CSC_FOR_PULL_REQUEST=true 并保持仓库原始换行符       |
| 3. macOS 收尾校验 | erk mac-artifacts | 校验代码签名和 DMG，测试原生桥加载，用 EdDSA 签名更新 ZIP                          |
| 4. 跨平台汇总校验 | erk collect       | 核对 appcast 中的 ZIP 签名、latest\*.yml 中的文件摘要和发布说明，合并 Windows 清单 |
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

已公开的版本不会被覆盖。重试时，ERK 保留草稿中校验一致的附件，补传缺失或不匹配的文件，删除发布计划外的附件。重试前请检查草稿里是否有手动上传的文件。

## 只改文档的 PR 合并后会触发重新打包吗？

按默认 releaseInputs 规则，如果该标签已有公开版本，且打包所需的文件没有变化，工作流会跳过打包。只有标签或草稿时，仍可能从标签对应的提交重新构建并补发。

## Electron Release Kit 发布的是 Electron 本身吗？

ERK 发布你自己的应用。例如应用的版本是 1.0.1，运行时可以是 Electron 45。package.json 的 version 决定发布标签 v1.0.1，项目安装的 Electron 依赖决定打包使用的运行时版本。

- [项目文档](https://pzrvm.github.io/electron-release-kit/zh-CN/how-it-works/)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-CN/quickstart/)
- [示例应用版本 v1.0.0](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.0)
- [示例应用版本 v1.0.1](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.1)
- [发布记录](https://github.com/PZRvm/electron-release-kit-demo/actions/runs/48626829485)
- [如何配置 electron-builder 打包并发布到 GitHub？](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-builder-release/)
- [按架构打包 Electron 的 macOS、Windows 和 Linux 版本](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-cross-platform-build/)
- [如何在 macOS、Windows 和 Linux 上实现 Electron 应用内更新？](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-auto-update/)
- [v1.0.1 · release.yml](https://github.com/PZRvm/electron-release-kit-demo/blob/v1.0.1/.github/workflows/release.yml)

## 相关指南

[用 GitHub Actions 自动发布 Electron 应用](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-github-actions/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-release/)
