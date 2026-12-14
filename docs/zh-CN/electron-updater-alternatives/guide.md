# Electron 自动更新选 Sparkle 还是 electron-updater？

Sparkle 面向 macOS，electron-updater 支持多个平台。Electron Release Kit 在 macOS 集成 Sparkle，在 Windows 和 Linux 沿用 electron-updater，并统一发布各平台的更新文件。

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

## 什么时候保留 electron-updater？

如果现有的 macOS 签名和更新源运行稳定，保留统一的 API 可以降低维护成本。需要原生 macOS 更新体验及 EdDSA 更新包验证时，可以选择 Sparkle。

## 只改服务端更新源就能切换吗？

不能。Sparkle 的 appcast 与 electron-updater 的清单格式不同。需要规划过渡版本，将新更新模块交付给旧用户，或提供手动安装说明。

- [项目文档](https://github.com/PZRvm/electron-release-kit/blob/main/docs/how-it-works.md)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-CN/#start)
- [electron-updater](https://www.electron.build/docs/features/auto-update/)
- [Sparkle](https://sparkle-project.org/documentation/)

## 相关指南

[Electron 自动更新怎样找到正确的安装包？](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-auto-update/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-updater-alternatives/)
