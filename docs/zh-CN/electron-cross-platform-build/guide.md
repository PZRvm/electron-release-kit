# 按架构打包 Electron 的 macOS、Windows 和 Linux 版本

默认目标包括 macOS arm64、macOS x64 和 Windows x64。指定 targets 会替换默认列表，请列出应用实际支持的全部平台与架构。

桌面端项目往往不需要一刀切地全平台发布：有的团队只发 Apple 芯片 Mac 和 Windows x64，有的需要补充 Windows arm64 或 Linux AppImage。Electron Release Kit（ERK）允许在 release-kit.config.json 中自由组合 6 个目标中的任意非空子集，并在发布前拦截未声明产物或意外停发的架构。

## 在 electron-builder.yml 中规避 Ubuntu 24.04 AppImage FUSE2 报错

Ubuntu 24.04 默认不再预装 libfuse2。在 electron-builder 26 中设置 toolsets.appimage: "1.0.3" 可切换至静态链接的 AppImage 运行时，避免启动时报错缺少 libfuse.so.2。

```yaml
# electron-builder.yml (optional AppImage runtime for Ubuntu 24.04 without libfuse2)
appImage:
  # or in release-kit: toolsets.appimage: "1.0.3" inside electron-builder config
  artifactName: '${productName}-${version}-linux-${arch}.${ext}'
toolsets:
  appimage: '1.0.3'
```

## 全部 6 个构建目标与依赖要求

| 目标标识    | 默认状态 | 产物与更新清单                                  | 特殊要求                                      |
| ----------- | -------- | ----------------------------------------------- | --------------------------------------------- |
| mac-arm64   | 默认启用 | \*-mac-arm64.dmg, \*.zip, appcast-arm64.xml     | 需配置 Sparkle EdDSA 公私钥                   |
| mac-x64     | 默认启用 | \*-mac-x64.dmg, \*.zip, appcast-x64.xml         | 生成独立的 Intel Mac 更新源                   |
| win-x64     | 默认启用 | \*-win-x64-setup.exe, latest.yml                | 使用 NSIS 与 electron-updater，可选配签名证书 |
| win-arm64   | 按需启用 | \*-win-arm64-setup.exe, 共用 latest.yml         | 要求应用安装 electron-updater >= 6.6.4        |
| linux-x64   | 按需启用 | \*-linux-x86_64.AppImage, latest-linux.yml      | 通过 electron-updater 更新，附带 SHA-256 校验 |
| linux-arm64 | 按需启用 | \*-linux-arm64.AppImage, latest-linux-arm64.yml | 在 Linux ARM64 独立打包并生成对应清单         |

## 选择构建矩阵

新应用可将以下 JSON 写入 release-kit.config.json。它选择 Apple 芯片、两种 Windows 架构以及 Linux x64。需要 Intel Mac 时再加入 mac-x64。

```json
{ "targets": ["mac-arm64", "win-x64", "win-arm64", "linux-x64"] }
```

## 多架构构建核对清单

- targets 数组必须至少保留一个目标，空数组会在校验阶段直接失败。
- 若 targets 中不包含任何 macOS 目标，可将 Sparkle 公私钥留空。
- 启用 win-arm64 前先确认应用依赖中的 electron-updater >= 6.6.4。
- 仅在确认旧架构用户迁移方案后，才开启 release.allowDroppedTargets。

## 为什么 Windows ARM 需要新版更新器？

发布 win-arm64 时使用 electron-updater 6.6.4 或以上版本。较早的版本可能在 ARM 设备上选错 x64 安装包。请核对两个安装包和共用的 latest.yml 条目。

## 以后能停发某个架构吗？

工具包会比较上一公开版本，默认阻止意外停发。启用 allowDroppedTargets 前先确认旧用户和更新源的安排，并从最后一个支持该架构的版本测试升级。

## 支持只发 macOS 或只发 Windows 吗？

支持。自 1.4.0 起支持任意单平台或单架构组合，例如只发 ["mac-arm64"] 或 ["win-x64", "win-arm64"]。

## 推送到 CI 前如何在本地单独打包某个目标？

在应用目录执行 npx erk build --mac --arm64、npx erk build --win --x64 或 npx erk build --linux --x64，即可复用同一套发布配置与钩子。

- [配置指南](https://pzrvm.github.io/electron-release-kit/zh-CN/configuration/)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-CN/quickstart/)
- [如何配置 electron-builder 打包并发布到 GitHub？](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-builder-release/)
- [如何在 macOS、Windows 和 Linux 上实现 Electron 应用内更新？](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-auto-update/)

## 相关指南

[Electron 自动更新报错排查：macOS 签名、已损坏与 latest.yml](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-auto-update-troubleshooting/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-cross-platform-build/)
