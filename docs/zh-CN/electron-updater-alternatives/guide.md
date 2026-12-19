# Electron 自动更新选 Sparkle 还是 electron-updater？

Sparkle 面向 macOS，electron-updater 支持 Windows 和 Linux。Electron Release Kit 集成两者，统一发布各平台的更新文件。

选择 Sparkle 还是 electron-updater 不必非此即彼。electron-updater、update-electron-app 和 Electron Forge 在 macOS 底层都使用 Squirrel.Mac，无法在无 Apple 开发者证书时自动更新；而 Sparkle 既提供原生 macOS 弹窗体验，又支持基于 EdDSA 的更新验签。Electron Release Kit（ERK）在 macOS 走 Sparkle，在 Windows 和 Linux 走 electron-updater，并在同一份 GitHub Release 中交叉校验所有清单。

## 保留 Windows / Linux 更新的 ESM 路由封装

Electron Release Kit 同时支持 ESM 与 CommonJS。仅在非 macOS 平台按需加载 electron-updater，确保 macOS 不会走到 Squirrel.Mac。

```js
import { initSparkle } from 'electron-release-kit/main'

export async function checkAppUpdates() {
  if (process.platform === 'darwin') {
    const sparkle = initSparkle()
    return sparkle.available ? sparkle.checkForUpdates() : false
  }
  const { autoUpdater } = await import('electron-updater')
  await autoUpdater.checkForUpdatesAndNotify()
  return true
}
```

## electron-updater、update-electron-app、Electron Forge 与 ERK 对比

| 评估维度                   | 纯 electron-updater         | update-electron-app              | Electron Forge              | electron-release-kit（ERK）                                                  |
| -------------------------- | --------------------------- | -------------------------------- | --------------------------- | ---------------------------------------------------------------------------- |
| 平台覆盖                   | macOS、Windows、Linux       | macOS、Windows、Linux（deb/rpm） | macOS、Windows、Linux       | macOS（Sparkle）+ Windows/Linux（electron-updater）                          |
| 无 Apple 证书实现 Mac 更新 | 不支持（Squirrel.Mac 拦截） | 不支持（需苹果签名与公证）       | 不支持（Squirrel.Mac 拦截） | 开箱支持（EdDSA + ad-hoc 签名）                                              |
| macOS 更新交互             | 需自行编写前端更新提示      | 系统通知 / 默认弹窗              | 需自行编写更新提示          | 原生 Sparkle 弹窗，或由应用完全自绘（含下载 / 解压实时进度）+ 主进程事件回调 |
| 跨平台发布校验             | 各平台清单需自行核对        | 依赖 update.electronjs.org 服务  | 各 Maker 分开发布到 GitHub  | 单工作流统一校验 appcast-\*.xml 与 latest\*.yml                              |
| 主进程运行时依赖           | 需引入 electron-updater     | 需引入 update-electron-app       | 依赖 Forge 运行时配置       | electron-release-kit/main 零运行时依赖                                       |

## 按操作系统分配更新检查

在打包后的主进程等待 app.whenReady() 完成，再运行下面的 CommonJS 代码。需要安装两个依赖。已有定时检查时避免重复触发。

```js
if (process.platform === 'darwin') {
  const { initSparkle } = require('electron-release-kit/main')
  const updater = initSparkle()
  if (updater.available) updater.checkForUpdates()
} else {
  require('electron-updater').autoUpdater.checkForUpdatesAndNotify()
}
```

## 选型与迁移核对清单

- 在主进程中对 process.platform === 'darwin' 走 initSparkle()，其他平台保留 electron-updater。
- 从 Squirrel.Mac 切换到 Sparkle 时，需先发一个过渡版本或引导旧版用户手动重装，因为两者清单格式不互通。
- 若包含 Windows arm64，务必将应用内的 electron-updater 升至 6.6.4 或更高版本。
- 只发布 Windows 或 Linux 时，可在 targets 中移除 macOS，无需接入 Sparkle 或配置密钥。

## 什么时候保留 electron-updater？

如果现有的 macOS 签名和更新源运行稳定，保留统一的 API 可以降低维护成本。需要原生 macOS 更新体验及 EdDSA 更新包验证时，可以选择 Sparkle。

## 只改服务端更新源就能切换吗？

不能。Sparkle 的 appcast 与 electron-updater 的清单格式不同。需要规划过渡版本，将新更新模块交付给旧用户，或提供手动安装说明。

## 只做 Windows 和 Linux 应用可以用 Electron Release Kit 吗？

可以。在 release-kit.config.json 的 targets 中不填 macOS 目标即可，工作流会跳过 Sparkle，同时继续提供原子发布与 latest\*.yml 校验。

## 不同平台更新包的信任边界有什么区别？

macOS 更新包由 Sparkle 使用 EdDSA 验签；Windows 和 Linux 依赖 latest\*.yml 中的 SHA-512 摘要与公开 GitHub Release 来源（Windows 可选配代码签名证书）。

- [工作原理](https://pzrvm.github.io/electron-release-kit/zh-CN/how-it-works/)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-CN/quickstart/)
- [Electron 在 macOS 上自动更新需要 Apple 开发者证书吗？](https://pzrvm.github.io/electron-release-kit/zh-CN/macos-auto-update-without-certificate/)
- [Electron 自动更新报错排查：macOS 签名、已损坏与 latest.yml](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-auto-update-troubleshooting/)
- [electron-updater](https://www.electron.build/docs/features/auto-update/)
- [Sparkle](https://sparkle-project.org/documentation/)

## 相关指南

[如何在 macOS、Windows 和 Linux 上实现 Electron 应用内更新？](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-auto-update/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-updater-alternatives/)
