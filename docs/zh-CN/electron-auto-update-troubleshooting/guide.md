# Electron 自动更新报错排查：macOS 签名、已损坏与 latest.yml

汇总 Electron 打包与自动更新常见报错的根因与修复方案，涵盖 Squirrel.Mac 无证书报错、macOS“已损坏，无法打开”、latest.yml 404 以及 Ubuntu 24.04 AppImage 缺少 libfuse.so.2。

Electron 应用内更新最常遇到四类故障：Squirrel.Mac 拦截未签名或 ad-hoc 签名的 macOS 应用、未公证 DMG 首次启动触发 Gatekeeper 隔离提示、私有仓库或 publish 配置偏差导致 latest.yml 返回 404，以及 Ubuntu 24.04 缺少 FUSE2 导致 AppImage 无法启动。Electron Release Kit（ERK）在汇总阶段自动拦截大部分清单和仓库错误，并在 macOS 用 Sparkle + EdDSA 取代 Squirrel.Mac。

## 经 erk collect 自动核验的最小 release-kit.config.json

ERK 会在发布前自动核对 artifacts.baseName、目标产物、latest\*.yml 更新源及 appcast 签名，防止异常更新清单流入线上。

```json
{
  "targets": ["mac-arm64", "mac-x64", "win-x64", "linux-x64"],
  "artifacts": { "baseName": "my-electron-app" },
  "releaseNotes": { "strict": true }
}
```

## Electron 自动更新与打包常见报错速查表

| 报错信息 / 异常现象                                           | 根本原因                                                                            | 标准解决方法                                                                              |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Could not get code signature for running application          | electron-updater 在 macOS 使用 Squirrel.Mac，强制要求 Apple 开发者签名              | 改用 ERK 的 Sparkle + EdDSA 方案，ad-hoc 签名（identity: "-"）即可自动更新                |
| “应用已损坏，无法打开” / 无法验证开发者                       | 未公证的 macOS DMG 首次从浏览器下载会带有 com.apple.quarantine 隔离标记             | 首次安装右键 → 打开（或执行 xattr -cr /Applications/应用.app）；后续 Sparkle 更新不再触发 |
| Cannot find latest.yml / HttpError: 404                       | GitHub 仓库为私有、electron-builder 未配置 publish[0].provider: github 或上传不完整 | 确保仓库公开且 publish 首项指向目标 GitHub 仓库，交由 ERK 原子校验发布                    |
| dlopen(): error loading libfuse.so.2（Ubuntu 24.04）          | 旧版 AppImage 运行时依赖系统 FUSE2，Ubuntu 24.04+ 默认未预装                        | 在 electron-builder 26 配置中设置 toolsets.appimage: "1.0.3"                              |
| skipped macOS application code signing ... 0 valid identities | 钥匙串证书未设为受信任，或 PR 构建缺少 CSC_FOR_PULL_REQUEST=true                    | 通过 erk build 构建（自动注入 CSC_FOR_PULL_REQUEST=true）或在系统钥匙串信任证书           |
| Sparkle 下载完更新后应用不退出、无法完成替换重启              | 菜单栏/托盘应用在 before-quit 里无条件调用了 event.preventDefault()                 | 监听 sparkle.on('will-install', ...) 标记正在更新并放行退出                               |

## 核对密钥、隔离属性与线上更新清单

使用以下命令检查 Sparkle 密钥配置、了解用户侧如何放行首次未公证安装，并核对 GitHub Release 中是否完整公开了所有清单和安装包。

```bash
# 1. Verify EdDSA keys & Info.plist settings
npx erk keys check

# 2. Strip quarantine once on un-notarized first-launch macOS DMG installs (user side)
xattr -cr /Applications/YourApp.app

# 3. Inspect published GitHub Release assets and update manifests
gh release view v1.0.1 --repo owner/repo --json assets --jq '.assets[].name'
```

## 自动更新故障排查清单

- 确认 GitHub 仓库为公开状态，且未登录浏览器可直接打开 appcast-arm64.xml 与 latest.yml。
- 检查打包产物中的 resources/app-update.yml 以及 macOS Info.plist 内的 SUFeedURL 和 SUPublicEDKey。
- 确认 SPARKLE_PUBLIC_ED_KEY 填在 GitHub Variables（而非 Secrets），SPARKLE_PRIVATE_KEY 填在 Secrets。
- 确保每次发版的 macOS CFBundleVersion 严格高于上一版，否则 Sparkle 不会触发升级。

## 为什么 macOS 用 electron-updater 会报 Could not get code signature for running application？

electron-updater 在 macOS 底层调用 Squirrel.Mac，未购买付费苹果证书或仅做 ad-hoc 签名时会被系统签名校验拦截。ERK 用 Sparkle + EdDSA 替代 Squirrel.Mac，无苹果证书也能稳定更新。

## 首次打开提示“已损坏，无法打开”，后续应用内更新还会提示吗？

只有首次从浏览器手动下载的未公证 DMG 会被加上隔离属性；用户按“右键 → 打开”或 xattr -cr 放行一次后，后续通过 Sparkle + EdDSA 下载验签的更新会直接替换应用，不再触发 Gatekeeper。

## Ubuntu 24.04 打不开 Linux AppImage 怎么解决？

Ubuntu 24.04 默认移除了 libfuse2。在 electron-builder 26 配置中加入 toolsets: { appimage: "1.0.3" }，即可打包静态链接的 AppImage 运行时。

## 为什么 Windows ARM64 设备更新时下载了 x64 安装包？

Windows 双架构共用一份 latest.yml，请将项目依赖中的 electron-updater 升级至 6.6.4 或更高版本，才能正确匹配 win-arm64 条目。

- [常见问题](https://pzrvm.github.io/electron-release-kit/zh-CN/faq/)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-CN/quickstart/)
- [如何在 macOS、Windows 和 Linux 上实现 Electron 应用内更新？](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-auto-update/)
- [在 Electron 主进程接入 Sparkle 原生更新](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-sparkle/)

## 相关指南

[Electron 在 macOS 上自动更新需要 Apple 开发者证书吗？](https://pzrvm.github.io/electron-release-kit/zh-CN/macos-auto-update-without-certificate/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-auto-update-troubleshooting/)
