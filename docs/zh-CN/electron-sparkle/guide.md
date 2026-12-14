# 在 Electron 主进程接入 Sparkle 原生更新

Electron Release Kit 在打包 macOS 应用时嵌入 Sparkle 原生桥。在 Electron 就绪后，从主进程初始化更新功能。

## 启动时检查一次

下面的示例在启动时发起一次检查。若希望用户从菜单触发，请保留返回的对象，在菜单点击事件中调用 checkForUpdates。主进程没有经过打包器处理时，把工具包安装到生产依赖。

```js
import { app } from 'electron'
import { initSparkle } from 'electron-release-kit/main'

app.whenReady().then(() => {
  const sparkle = initSparkle()
  if (sparkle.available) sparkle.checkForUpdates()
})
```

## 为什么 available 是 false？

在 electron . 开发模式或其他操作系统中，原生桥默认不可用。请用安装后的 macOS 版本测试，确认构建时确实执行了打包钩子。

## 安装更新时应用为什么不退出？

检查 before-quit 监听器是否取消了所有退出请求。允许安装器退出应用，在收到 will-install 事件时只做同步清理。

- [项目文档](https://github.com/PZRvm/electron-release-kit/blob/main/docs/api.md)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-CN/#start)
- [示例应用版本 v1.0.0](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.0)
- [示例应用版本 v1.0.1](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.1)
- [发布记录](https://github.com/PZRvm/electron-release-kit-demo/actions/runs/48626829485)

## 相关指南

[Electron 在 macOS 上自动更新需要 Apple 开发者证书吗？](https://pzrvm.github.io/electron-release-kit/zh-CN/macos-auto-update-without-certificate/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-sparkle/)
