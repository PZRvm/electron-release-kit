# Electron 自动更新怎样找到正确的安装包？

已安装的应用需要匹配的更新清单和可下载的更新包。Electron Release Kit 在 macOS 生成 Sparkle 的 appcast，在 Windows 和 Linux 生成 electron-updater 所需的清单。

当各平台的文件名、架构后缀或更新源清单出现偏差时，应用内更新往往会静默失败。Electron Release Kit 按架构统一产物命名与清单格式，在 macOS 自动写入对应架构的 Sparkle 订阅地址，并在发布前校验 Windows 与 Linux 成品包内的 resources/app-update.yml 是否指向同一公开仓库。

## 各平台更新引擎与清单对照表

| 目标        | 安装包 / 更新包                       | 更新引擎                    | 更新清单文件              |
| ----------- | ------------------------------------- | --------------------------- | ------------------------- |
| mac-arm64   | _-mac-arm64.dmg, _-mac-arm64.zip      | Sparkle (EdDSA)             | appcast-arm64.xml         |
| mac-x64     | _-mac-x64.dmg, _-mac-x64.zip          | Sparkle (EdDSA)             | appcast-x64.xml           |
| win-x64     | \*-win-x64-setup.exe (含 .blockmap)   | electron-updater (NSIS)     | latest.yml                |
| win-arm64   | \*-win-arm64-setup.exe (含 .blockmap) | electron-updater >= 6.6.4   | latest.yml（与 x64 共用） |
| linux-x64   | \*-linux-x86_64.AppImage              | electron-updater (AppImage) | latest-linux.yml          |
| linux-arm64 | \*-linux-arm64.AppImage               | electron-updater (AppImage) | latest-linux-arm64.yml    |

## 检查真实更新附件

用 GitHub CLI 列出示例项目的公开附件。这个示例只发 macOS。将 appcast-arm64.xml 对应到 ARM 更新 ZIP，将 appcast-x64.xml 对应到 Intel 更新 ZIP。DMG 用于安装。

```bash
gh release view v1.0.1 --repo PZRvm/electron-release-kit-demo --json assets --jq '.assets[].name'
```

## 更新源排查清单

- 保持 GitHub 仓库为公开状态，因为私有仓库的 .../releases/latest/download/<file> 链接会返回 404。
- 确认 electron-builder 的首个 publish 配置或 package.json 的 repository 与实际发布仓库完全一致。
- 切勿在 publish 配置中写入 token 或 password，避免凭据被打包进客户端。
- 结合 SHA256SUMS.txt 核对附件完整性，并在排查 Windows/Linux 找不到更新时检查成品中的 app-update.yml。

## 其他平台读取哪一份清单？

Windows 的 NSIS 安装包使用 latest.yml。Linux x64 读取 latest-linux.yml，Linux arm64 读取 latest-linux-arm64.yml。在 Windows 或 Linux 成品中检查 resources/app-update.yml 指向的仓库。

## 怎样确认升级成功？

在测试机安装上一个公开版本，触发更新，重启后核对应用版本。若没有发现更新，先比对已安装版本、更新源地址和架构，再决定是否重新打包。

## Apple 芯片与 Intel Mac 如何避免下错更新包？

两个架构会各自生成独立的 appcast-arm64.xml 与 appcast-x64.xml，并写入对应的 Info.plist SUFeedURL；汇总阶段还会按架构单独校验 CFBundleVersion（sparkle:version）单调递增。

## 更新源支持多语言发布说明吗？

支持。在配置中启用 releaseNotes.translations 后，macOS 会生成 appcast-<arch>.<locale>.xml，Windows 的 latest.yml 也会包含按语言索引的 localizedReleaseNotes 字段。

- [项目文档](https://github.com/PZRvm/electron-release-kit/blob/main/docs/how-it-works.md)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-CN/quickstart/)
- [示例应用版本 v1.0.0](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.0)
- [示例应用版本 v1.0.1](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.1)
- [发布记录](https://github.com/PZRvm/electron-release-kit-demo/actions/runs/48626829485)

## 相关指南

[Electron 自动更新选 Sparkle 还是 electron-updater？](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-updater-alternatives/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-auto-update/)
