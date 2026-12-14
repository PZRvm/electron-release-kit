# 按架构打包 Electron 的 macOS、Windows 和 Linux 版本

默认目标包括 macOS arm64、macOS x64 和 Windows x64。指定 targets 会替换默认列表，请列出应用实际支持的全部平台与架构。

## 选择构建矩阵

新应用可将以下 JSON 写入 release-kit.config.json。它选择 Apple 芯片、两种 Windows 架构以及 Linux x64。需要 Intel Mac 时再加入 mac-x64。

```json
{ "targets": ["mac-arm64", "win-x64", "win-arm64", "linux-x64"] }
```

## 为什么 Windows ARM 需要新版更新器？

发布 win-arm64 时使用 electron-updater 6.6.4 或以上版本。较早的版本可能在 ARM 设备上选错 x64 安装包。请核对两个安装包和共用的 latest.yml 条目。

## 以后能停发某个架构吗？

工具包会比较上一公开版本，默认阻止意外停发。启用 allowDroppedTargets 前先确认旧用户和更新源的安排，并从最后一个支持该架构的版本测试升级。

- [项目文档](https://github.com/PZRvm/electron-release-kit/blob/main/docs/configuration.md)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-CN/#start)

## 相关指南

[electron-builder 如何发布带作用域的 npm 包？](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-builder-release/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-cross-platform-build/)
