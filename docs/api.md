# 主进程 API 与命令行

## 接入「检查更新」

```js
import { app, Menu } from 'electron'
import { initSparkle } from 'electron-release-kit/main'

app.whenReady().then(() => {
  const sparkle = initSparkle({
    onEvent: (event) => console.log('[sparkle]', event.type)
  })
  sparkle.on('will-install', () => flushState()) // Sparkle 即将安装并重启：同步收尾
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { label: '帮助', submenu: [{ label: '检查更新', click: () => sparkle.checkForUpdates() }] }
    ])
  )
})
```

不打包主进程的项目把 kit 放进 `dependencies`，用打包器的放 `devDependencies`。Windows 照旧使用 `electron-updater`。

## API

```js
// 在 app.whenReady() 之后调用，立即初始化并返回
const sparkle = initSparkle({ onEvent?: (event) => void })
sparkle.checkForUpdates() // 弹出标准更新窗口；不可用，或上一个更新会话尚未结束时返回 false
sparkle.canCheckForUpdates() // 更新器已就绪且可以发起新的检查，用于决定「检查更新」菜单是否置灰
sparkle.on(type, listener) // type：found | not-found | downloaded | will-install | cycle-finished
sparkle.available // 是否可用
sparkle.reason // 不可用的原因：unsupported-platform | bridge-missing | bridge-invalid | init-failed
```

`downloaded` 只表示下载完成，此时尚未验签。验签失败会以 `cycle-finished`（`signature: true`）结束，不会进入 `will-install`。

初始化失败不会抛错：应用照常启动，只是没有更新入口，原因同时打印到主进程日志。需要自己控制初始化时机时，用 `createSparkle(options)` 创建，之后调用 `sparkle.init(callback)`。

原生桥只导出 `init`、`checkForUpdates`、`canCheckForUpdates` 三个函数，窗口、下载、验签和替换全部由官方 Sparkle 完成。

## 试用工具用的底层接口

`electron-release-kit/sparkle` 导出几个现成的函数，供项目自己的本地试用工具使用：需要构造新旧两个版本、给打过补丁的应用重新签名时才用得上，正式发布不需要。

```js
import {
  prepareSparkleSdk, // 下载并校验 sdk/sparkle.json 钉死的 Sparkle SDK，返回解包目录
  signArchive, // 用官方 sign_update 给更新包签名，私钥取自 SPARKLE_PRIVATE_KEY
  renderAppcast, // 渲染 kit 约定的单版本 appcast
  releaseUrls, // GitHub Release 的 feed 与下载地址
  validateArchive, // 校验更新包里的 Info.plist 与主程序
  validateAppcast // 校验 appcast 的格式、归档大小与 EdDSA 签名
} from 'electron-release-kit/sparkle'
```

只有 ES Module 一种导入方式。类型定义见包内的 `src/sparkle/index.d.ts`。

## `erk` 命令行

安装后有两个等价的入口：`npx electron-release-kit <命令>` 和 `npx erk <命令>`。

| 命令                                               | 作用                                                                                |
| -------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `init`                                             | 写入调用发布工作流的 `.github/workflows/release.yml`                                |
| `keys generate --stdout` 或 `--out <项目外的文件>` | 生成 Sparkle EdDSA 密钥对                                                           |
| `keys check`                                       | 校验环境里的公钥与私钥是否匹配                                                      |
| `build [electron-builder 参数]`                    | 用生成的发布配置调用 electron-builder，参数原样保留，例如 `erk build --mac --arm64` |
| `headers <Electron 版本>`                          | 下载 headers 并打印 SHA-256，供 `sparkle.headers.sha256` 录入参考                   |

`version`、`mac-artifacts`、`artifact-list`、`collect`、`checksums`、`publish`、`workflow-check` 是发布工作流内部使用的命令，一般不需要手动调用。
