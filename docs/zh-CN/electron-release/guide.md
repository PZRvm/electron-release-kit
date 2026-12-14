# 如何把 Electron 安装包发布到 GitHub Release

Electron Release Kit 把同一版本的各平台产物汇总到一个 GitHub Release 草稿中。工作流按发布计划核对每个远端文件，全部通过后再公开。

## 先预览版本变更

在应用目录运行下面的命令，选择高于当前版本的稳定版本号。确认预览后，去掉 --print 再运行一次，保存版本号、锁文件和发布说明，并在发版 PR 中审核这些改动。

```bash
npx erk prepare-release --print
```

## 合并后怎么验收？

对照 package.json 核对标签，按目标架构检查安装包和更新源。下载 SHA256SUMS.txt 和相应文件，逐项核对摘要。只看到 Windows 安装包还不够，已安装的客户端还需要 latest.yml。

## 为什么工作流跳过了发布？

先检查 PR 是否已合并、来源分支是否符合配置、版本检查是否通过。标签已有公开版本时可能跳过。先查看草稿和日志，再决定是否需要改版本。

- [项目文档](https://github.com/PZRvm/electron-release-kit/blob/main/docs/how-it-works.md)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-CN/#start)
- [示例应用版本 v1.0.0](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.0)
- [示例应用版本 v1.0.1](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.1)
- [发布记录](https://github.com/PZRvm/electron-release-kit-demo/actions/runs/48626829485)

## 相关指南

[用 GitHub Actions 自动发布 Electron 应用](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-github-actions/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-release/)
