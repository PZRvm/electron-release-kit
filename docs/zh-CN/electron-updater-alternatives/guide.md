# Electron 自动更新选 Sparkle 还是 electron-updater？

Sparkle 面向 macOS，electron-updater 支持多个平台。Electron Release Kit 在 macOS 集成 Sparkle，在 Windows 和 Linux 沿用 electron-updater，并统一发布各平台的更新文件。

选择 Sparkle 还是 electron-updater 不必非此即彼。electron-updater 在 macOS 底层使用 Squirrel.Mac，无法在无 Apple 开发者证书时自动更新；而 Sparkle 既提供原生 macOS 弹窗体验，又支持基于 EdDSA 的更新验签。Electron Release Kit 将两者组合在同一个工作流中，macOS 走 Sparkle，Windows 和 Linux 继续走 electron-updater，并在同一份 GitHub Release 中交叉校验所有清单。

## 三种自动更新方案对比

| 评估维度                       | 纯 electron-updater         | 仅 Sparkle 桥接包     | electron-release-kit                                |
| ------------------------------ | --------------------------- | --------------------- | --------------------------------------------------- |
| 平台覆盖                       | macOS、Windows、Linux       | 仅限 macOS            | macOS（Sparkle）+ Windows/Linux（electron-updater） |
| 无 Apple 证书实现 Mac 自动更新 | 不支持（Squirrel.Mac 拦截） | 支持（EdDSA 验签）    | 开箱支持（EdDSA + ad-hoc 签名）                     |
| macOS 更新交互                 | 需自行编写前端更新提示      | 原生 Sparkle 更新弹窗 | 原生 Sparkle 弹窗 + 主进程事件回调                  |
| 跨平台发布校验                 | 各平台清单需自行核对        | 不处理 Windows/Linux  | 单工作流统一校验 appcast-\*.xml 与 latest\*.yml     |
| 主进程运行时依赖               | 需引入 electron-updater     | 视具体桥接库而定      | electron-release-kit/main 零运行时依赖              |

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

- [项目文档](https://pzrvm.github.io/electron-release-kit/zh-CN/how-it-works/)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-CN/quickstart/)
- [electron-updater](https://www.electron.build/docs/features/auto-update/)
- [Sparkle](https://sparkle-project.org/documentation/)

## 相关指南

[如何在 macOS、Windows 和 Linux 上实现 Electron 应用内更新？](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-auto-update/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-updater-alternatives/)
