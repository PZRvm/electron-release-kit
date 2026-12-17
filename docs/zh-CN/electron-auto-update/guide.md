# 如何在 macOS、Windows 和 Linux 上实现 Electron 应用内更新？

实现 Electron 自动更新时，macOS 用 Sparkle，Windows 和 Linux 用 electron-updater。Electron Release Kit（ERK）负责发布更新包和清单，已安装的应用负责检查新版本。

在 Electron 主进程中接入更新器。macOS 上等 app.whenReady() 完成后再调用 initSparkle()。Windows 和 Linux 上把 electron-updater 装为运行时依赖，调用它的 autoUpdater.checkForUpdates()。ERK 打包时会写入 macOS 的更新源地址，并在发布前核对 Windows 和 Linux 安装包中的仓库地址。

## 在 Electron 主进程启动时检查更新

配置好发布工作流后，把这段 CommonJS 代码加到已有的主进程中，用打包后的应用测试。主进程未经打包器处理时，把 electron-release-kit 装为生产依赖。Windows 和 Linux 上可监听 update-downloaded 事件，提示用户重启应用。

```js
const { app } = require('electron')

app
  .whenReady()
  .then(async () => {
    if (!app.isPackaged) return
    if (process.platform === 'darwin') {
      const { initSparkle } = require('electron-release-kit/main')
      const sparkle = initSparkle()
      if (sparkle.available) sparkle.checkForUpdates()
    } else if (process.platform === 'win32' || process.platform === 'linux') {
      const { autoUpdater } = require('electron-updater')
      autoUpdater.on('error', console.error)
      await autoUpdater.checkForUpdates()
    }
  })
  .catch(console.error)
```

## 以 MyApp 1.2.3 为例查看各平台的更新文件

| 目标        | 安装包 / 更新包                                      | 更新引擎                    | 更新清单文件              |
| ----------- | ---------------------------------------------------- | --------------------------- | ------------------------- |
| mac-arm64   | MyApp-1.2.3-mac-arm64.dmg, MyApp-1.2.3-mac-arm64.zip | Sparkle (EdDSA)             | appcast-arm64.xml         |
| mac-x64     | MyApp-1.2.3-mac-x64.dmg, MyApp-1.2.3-mac-x64.zip     | Sparkle (EdDSA)             | appcast-x64.xml           |
| win-x64     | MyApp-1.2.3-win-x64-setup.exe                        | electron-updater (NSIS)     | latest.yml                |
| win-arm64   | MyApp-1.2.3-win-arm64-setup.exe                      | electron-updater >= 6.6.4   | latest.yml（与 x64 共用） |
| linux-x64   | MyApp-1.2.3-linux-x86_64.AppImage                    | electron-updater (AppImage) | latest-linux.yml          |
| linux-arm64 | MyApp-1.2.3-linux-arm64.AppImage                     | electron-updater (AppImage) | latest-linux-arm64.yml    |

## 跟着 macOS 示例从 v1.0.0 升到 v1.0.1

用 GitHub CLI 列出 macOS 示例应用的发布附件。以 arm64 版为例，打开 appcast-arm64.xml，其中 enclosure 的 URL 应指向 arm64 的 ZIP 更新包。DMG 用于首次安装。Intel 版可打开 appcast-x64.xml 核对。

```bash
gh release view v1.0.1 --repo PZRvm/electron-release-kit-demo --json assets --jq '.assets[].name'
```

## 应用检查不到新版本时，先核对这四项

- 确认新版已公开发布。用未登录 GitHub 的浏览器打开更新清单，确认用户无需令牌即可下载。
- 检查 electron-builder 的首个 publish 配置或 package.json 的 repository 是否指向实际发布版本的 GitHub 仓库。
- 在 macOS 的 Info.plist 中检查 SUFeedURL。它指向的 appcast 要与已安装的应用架构一致，新版的 sparkle:version 必须高于当前的 CFBundleVersion。
- 在 Windows 和 Linux 上检查 resources/app-update.yml 中的仓库地址。打开对应架构的更新清单，确认能从清单中的链接下载更新包。

## 发布 GitHub Release 后，老用户就能在应用内更新吗？

要看旧版是否已经接入更新器并检查这个更新源。如果 v1.0.0 没有更新功能，用户需要先手动安装一个带更新器的版本，之后才能在应用内升级。

## 怎样验证 Electron 自动更新成功了？

在测试用的 Mac 上用 DMG 安装示例应用 v1.0.0。在应用内检查更新并确认升级，重启应用后查看版本号。如果最新的兼容版本仍是 v1.0.1，应用应显示 1.0.1。

## Windows 和 Linux 能共用 latest.yml 吗？

Windows x64 和 arm64 的 NSIS 安装包共用 latest.yml，arm64 要求 electron-updater 6.6.4 或更高版本。Linux AppImage 单独读取清单，x64 用 latest-linux.yml，arm64 用 latest-linux-arm64.yml。

## 如何按用户语言显示发布说明？

配置 releaseNotes.translations 后，macOS 应用按语言选择更新源，例如 appcast-arm64.zh-CN.xml。Windows 应用读取 latest.yml 里的 localizedReleaseNotes。没有对应译文时，应用应显示默认说明。

- [工作原理](https://pzrvm.github.io/electron-release-kit/zh-CN/how-it-works/)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-CN/quickstart/)
- [在 Electron 主进程接入 Sparkle 原生更新](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-sparkle/)
- [Electron 自动更新报错排查：macOS 签名、已损坏与 latest.yml](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-auto-update-troubleshooting/)
- [示例应用版本 v1.0.0](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.0)
- [示例应用版本 v1.0.1](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.1)
- [发布记录](https://github.com/PZRvm/electron-release-kit-demo/actions/runs/48626829485)
- [主进程 API](https://pzrvm.github.io/electron-release-kit/zh-CN/api/)
- [electron-updater](https://www.electron.build/docs/features/auto-update/)
- [Sparkle](https://sparkle-project.org/documentation/)

## 相关指南

[Electron 自动更新选 Sparkle 还是 electron-updater？](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-updater-alternatives/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-auto-update/)
