# 在 Electron 主进程接入 Sparkle 原生更新

Electron Release Kit 在打包 macOS 应用时嵌入 Sparkle 原生桥。在 Electron 就绪后，从主进程初始化更新功能。

在 Electron 中自行接入 Sparkle 通常需要维护 Objective-C 原生桥接代码、Xcode 编译环境以及与 Electron 版本对齐的头文件。Electron Release Kit（ERK）基于稳定的 Node-API（N-API v8）编译原生桥，在打包阶段自动嵌入官方 Sparkle.framework，并向主进程提供零运行时依赖、同时支持 ESM 与 CommonJS 的封装接口。

## 托盘应用如何配合 will-install 放行重启

如果应用在 before-quit 里拦截退出以常驻菜单栏，必须在收到 will-install 时放行退出，否则 Sparkle 无法完成替换与重启。will-install 内只做同步状态保存。

```js
let isUpdating = false
sparkle.on('will-install', () => {
  isUpdating = true
  flushDatabaseSync()
})
app.on('before-quit', (event) => {
  if (!isUpdating) event.preventDefault() // keep tray app alive on normal close
})
```

## 主进程接口与事件生命周期

| 接口 / 事件                | 类型          | 作用与跨平台行为                                                                       |
| -------------------------- | ------------- | -------------------------------------------------------------------------------------- |
| initSparkle(options?)      | 函数          | 在 app.whenReady() 后初始化原生桥；开发模式或 Windows/Linux 下安全降级不抛异常         |
| sparkle.available / reason | 布尔 / 字符串 | 就绪时为 true；不可用时通过 reason 说明原因（如 unsupported-platform、bridge-missing） |
| sparkle.checkForUpdates()  | 方法          | 唤起 macOS 原生 Sparkle 更新弹窗；不可用或已有更新进行中时返回 false                   |
| found / not-found          | 事件          | 通知是否在 appcast 中发现新版本；未发现时随即进入 cycle-finished                       |
| downloaded                 | 事件          | 更新包下载完成，但此时尚未通过 EdDSA 校验，不应在此执行不可逆操作                      |
| will-install               | 事件          | EdDSA 验签通过且 Sparkle 即将重启安装；仅在此处做同步状态清理                          |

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

## 主进程接入检查清单

- 主进程未经过 Vite、Webpack 或 esbuild 打包时，将 electron-release-kit 安装在 dependencies 而非 devDependencies。
- 仅在 app.whenReady() 之后的主线程中调用 initSparkle()。
- 在 will-install 中只执行同步清理，切勿在 before-quit 中无条件调用 event.preventDefault()。
- 将菜单项的 enabled 绑定到 sparkle.available，即可在非 macOS 平台安全保留菜单代码。

## 为什么 available 是 false？

在 electron . 开发模式或其他操作系统中，原生桥默认不可用。请用安装后的 macOS 版本测试，确认构建时确实执行了打包钩子。

## 安装更新时应用为什么不退出？

检查 before-quit 监听器是否取消了所有退出请求。允许安装器退出应用，在收到 will-install 事件时只做同步清理。

## 每次升级 Electron 大版本都需要重新编译原生桥吗？

通常不需要。原生桥仅使用 C 层稳定的 Node-API（N-API v8），默认采用与 Electron 版本解耦的头文件策略，并在 CI 中持续验证 Electron 33 与 45。

## electron-release-kit/main 会给应用带来额外运行时依赖吗？

不会。主进程包装层零运行时依赖，在 Windows、Linux 与未打包开发环境均会自动静默降级。

- [API 与命令行](https://pzrvm.github.io/electron-release-kit/zh-CN/api/)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-CN/quickstart/)
- [如何在 macOS、Windows 和 Linux 上实现 Electron 应用内更新？](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-auto-update/)
- [Electron 自动更新报错排查：macOS 签名、已损坏与 latest.yml](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-auto-update-troubleshooting/)
- [示例应用版本 v1.0.0](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.0)
- [示例应用版本 v1.0.1](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.1)
- [发布记录](https://github.com/PZRvm/electron-release-kit-demo/actions/runs/48626829485)

## 相关指南

[Electron 在 macOS 上自动更新需要 Apple 开发者证书吗？](https://pzrvm.github.io/electron-release-kit/zh-CN/macos-auto-update-without-certificate/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-sparkle/)
