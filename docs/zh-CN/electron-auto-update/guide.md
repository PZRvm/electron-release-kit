# Electron 自动更新怎样找到正确的安装包？

已安装的应用需要匹配的更新清单和可下载的更新包。Electron Release Kit 在 macOS 生成 Sparkle 的 appcast，在 Windows 和 Linux 生成 electron-updater 所需的清单。

## 检查真实更新附件

用 GitHub CLI 列出示例项目的公开附件。这个示例只发 macOS。将 appcast-arm64.xml 对应到 ARM 更新 ZIP，将 appcast-x64.xml 对应到 Intel 更新 ZIP。DMG 用于安装。

```bash
gh release view v1.0.1 --repo PZRvm/electron-release-kit-demo --json assets --jq '.assets[].name'
```

## 其他平台读取哪一份清单？

Windows 的 NSIS 安装包使用 latest.yml。Linux x64 读取 latest-linux.yml，Linux arm64 读取 latest-linux-arm64.yml。在 Windows 或 Linux 成品中检查 resources/app-update.yml 指向的仓库。

## 怎样确认升级成功？

在测试机安装上一个公开版本，触发更新，重启后核对应用版本。若没有发现更新，先比对已安装版本、更新源地址和架构，再决定是否重新打包。

- [项目文档](https://github.com/PZRvm/electron-release-kit/blob/main/docs/how-it-works.md)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-CN/#start)
- [示例应用版本 v1.0.0](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.0)
- [示例应用版本 v1.0.1](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.1)
- [发布记录](https://github.com/PZRvm/electron-release-kit-demo/actions/runs/48626829485)

## 相关指南

[Electron 自动更新选 Sparkle 还是 electron-updater？](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-updater-alternatives/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-auto-update/)
