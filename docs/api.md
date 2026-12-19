# 主进程 API 与命令行

[简体中文](./api.md) · [繁體中文](./zh-TW/api.md) · [English](./en/api.md)

[返回 README](../README.zh-CN.md) · [配置指南](./configuration.md) · [工作原理](./how-it-works.md) · [常见问题](./faq.md)

## 目录

- [主进程接入（electron-release-kit/main）](#主进程接入electron-release-kitmain)
- [Sparkle 事件生命周期](#sparkle-事件生命周期)
- [API 参考](#api-参考)
- [erk 命令行手册](#erk-命令行手册)
- [本地试用底层接口（electron-release-kit/sparkle）](#本地试用底层接口electron-release-kitsparkle)

---

## 主进程接入（`electron-release-kit/main`）

主进程包装层 **零运行时依赖**，同时支持 ESM 与 CommonJS。Windows 沿用你原有的 `electron-updater` 逻辑。

> **安装位置提示**：主进程不经过打包器（Webpack / Vite / esbuild）直接运行的项目，请把 `electron-release-kit` 装在 `dependencies`；主进程会一起打包的项目装在 `devDependencies` 即可。

### ESM 示例

```js
import { app, Menu } from 'electron'
import { initSparkle } from 'electron-release-kit/main'

app.whenReady().then(() => {
  const sparkle = initSparkle({
    onEvent: (event) => console.log('[sparkle]', event.type)
  })

  // Sparkle 即将替换应用并重启：只做同步收尾，不要在 before-quit 里阻止退出
  sparkle.on('will-install', () => flushState())

  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: '帮助',
        submenu: [
          {
            label: '检查更新',
            enabled: sparkle.available,
            click: () => sparkle.checkForUpdates()
          }
        ]
      }
    ])
  )
})
```

### CommonJS 示例

```js
const { app, Menu } = require('electron')
const { initSparkle } = require('electron-release-kit/main')
```

### 优雅降级

初始化失败**绝对不会抛出未捕获异常**：在非 macOS 平台、未打包的本地开发模式、或原生桥加载失败时，应用照常启动，`sparkle.available` 为 `false`，具体原因会记录在 `sparkle.reason` 并打印到主进程日志。

---

## Sparkle 事件生命周期

![Sparkle 主进程事件生命周期](./assets/sparkle-event-lifecycle.png)

| 事件名                | 载荷字段                                                                                                     | 触发时机与注意事项                                                                                              |
| --------------------- | ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `found`               | `{ type: 'found', version: string, date: number, stage?: 'not-downloaded' \| 'downloaded' \| 'installing' }` | 发现新版本。standard 模式弹原生窗口；custom 模式由宿主自绘 UI，`stage` 仅 custom 模式提供，含义见下方 `ui` 选项 |
| `not-found`           | `{ type: 'not-found' }`                                                                                      | 当前已是最新版本，随后触发 `cycle-finished`                                                                     |
| `download-progress`   | `{ type: 'download-progress', receivedBytes: number, expectedBytes: number, percent: number }`               | **仅 custom 模式**：下载进度（字节与百分比）；`expectedBytes` 为 0 表示总大小未知                               |
| `extraction-progress` | `{ type: 'extraction-progress', percent: number }`                                                           | **仅 custom 模式**：解压进度（0-100）                                                                           |
| `downloaded`          | `{ type: 'downloaded', version: string }`                                                                    | 更新包下载完成。**⚠️ 此时尚未验签**，验签失败会直接进入 `cycle-finished`，不会触发 `will-install`               |
| `ready-to-install`    | `{ type: 'ready-to-install', version: string }`                                                              | **仅 custom 模式**：验签解压完成，等待 `acceptUpdate()` 安装或 `cancelUpdate()` 暂缓                            |
| `will-install`        | `{ type: 'will-install', version: string }`                                                                  | EdDSA 验签通过，Sparkle 即将替换应用并重启。请在此做**同步收尾**（如写入状态文件）                              |
| `cycle-finished`      | `{ type: 'cycle-finished', message?: string, signature?: boolean }`                                          | 本次更新检查会话结束；若 `signature: true` 表示 EdDSA 验签失败被拒绝                                            |

传 `ui: 'custom'` 由应用自己画更新界面时，流程多出两次“等宿主应答”和两个进度事件：

![Sparkle 自绘更新界面的事件生命周期（ui: 'custom'）](./assets/sparkle-custom-ui-lifecycle.png)

---

## API 参考

完整 TypeScript 类型定义见包内 [`src/main/index.d.ts`](../src/main/index.d.ts)。

### 入口函数

| 函数                      | 说明                                                                                          |
| ------------------------- | --------------------------------------------------------------------------------------------- |
| `initSparkle(options?)`   | 创建并立即初始化 Sparkle 实例，返回 `Sparkle` 对象。必须在 `app.whenReady()` 之后、主线程调用 |
| `createSparkle(options?)` | 只创建不初始化；需要自行控制初始化时机时使用，之后手动调用 `sparkle.init(onEvent?)`           |

### `SparkleOptions`

- `onEvent?: (event: SparkleEvent) => void`：监听所有更新事件（也可以之后通过 `sparkle.on()` 订阅）。监听器抛出的异常会被打印（`console.error`，含堆栈），其余监听器照常执行。
- `ui?: 'standard' | 'custom' | 'none'`：更新 UI 驱动档位（默认 `'standard'`）。
  - `'standard'`：官方标准原生更新窗口（原 `interactive: true` 的行为）。
  - `'custom'`：**无任何原生窗口**，宿主应用完全自绘更新 UI。发现更新与“可以安装”的询问不再自动应答，而是暂存并向 JavaScript 发 `found`（多带 `stage` 字段）/ `ready-to-install` 事件，等宿主调用 `acceptUpdate()`（安装）或 `cancelUpdate()`（暂缓/取消下载）再继续；下载与解压进度经 `download-progress` / `extraction-progress` 事件外发（带字节数与百分比）。要求桥支持命令面：旧桥（1.8.x）会按 `bridge-invalid` 拒绝初始化。
    - `found` 的 `stage` 决定 `acceptUpdate()` 的效果：`'not-downloaded'` 开始下载；`'downloaded'` 已在后台下载完，直接解压；`'installing'` 表示上次安装在应用退出前没完成，应答“安装”会**立即继续安装并退出应用**，应当作“已就绪”等用户确认。
    - 何时检查由宿主决定（调用 `checkForUpdates()`）：Sparkle 的“自动检查更新？”权限询问按“不自动检查”应答，不会在后台静默下载更新包；确需自动检查的应用在 `Info.plist` 里设置 `SUEnableAutomaticChecks`。
    - 应用取消或延迟退出时安装会一直等待，直到应用自行退出，何时再次退出由宿主自己决定。
    - 与无界面档位一样应答不了操作系统弹出的授权对话框。
  - `'none'`：无界面自动应答“安装”（原 `interactive: false` 的行为，保持兼容）；供 CI 升级测试与脚本化演练使用。
  - `none` 档位：应用延迟退出时驱动会立即重试退出请求，应用持续阻止退出则流程一直等待——升级演练要求应用不阻止退出。
  - `ui` 只在第一次初始化时生效；多个实例共用更新器时以首个实例为准。
- `interactive?: boolean`：**已废弃**的旧选项，`false` 等价于 `ui: 'none'`，其余等价于 `ui: 'standard'`；显式给出 `ui` 时被忽略。仅为兼容保留。
- `bridgePath?: () => string`：自定义桥文件路径（默认 `process.resourcesPath/sparkle/bridge.node`）。
- `load?: (bridgePath: string) => unknown` / `platform?: string`：主要用于测试注入。

### `Sparkle` 实例方法与属性

| 成员                           | 类型 / 返回值 | 说明                                                                                                                                                                          |
| ------------------------------ | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sparkle.available`            | `boolean`     | 原生桥是否已就绪                                                                                                                                                              |
| `sparkle.reason`               | `string`      | 不可用原因：`unsupported-platform`（非 macOS）、`bridge-missing`（开发模式无桥文件）、`bridge-invalid`（桥导出接口不完整）、`init-failed`（加载或启动失败）；可用时为空字符串 |
| `sparkle.init(onEvent?)`       | `boolean`     | 手动启动 Sparkle；重复调用无副作用                                                                                                                                            |
| `sparkle.checkForUpdates()`    | `boolean`     | 弹出官方标准更新窗口。不可用或上一个会话尚未结束时忽略本次调用并返回 `false`                                                                                                  |
| `sparkle.canCheckForUpdates()` | `boolean`     | 更新器是否已就绪且可发起新检查（适合在程序化触发前轮询判断，或控制菜单置灰）                                                                                                  |
| `sparkle.acceptUpdate()`       | `boolean`     | **仅 custom 模式**：应答暂存的 found / ready-to-install 询问，选择“安装”。无可应答项时返回 `false`，不抛错                                                                    |
| `sparkle.cancelUpdate()`       | `boolean`     | **仅 custom 模式**：应答暂存询问选择“暂不”（Dismiss），或中止进行中的下载。无可操作项时返回 `false`，不抛错                                                                   |
| `sparkle.on(type, listener)`   | `() => void`  | 按事件类型订阅，返回取消订阅的函数。某个监听器抛出的异常会被打印（`console.error`，含堆栈），其余监听器照常执行，不影响更新流程与其他实例                                     |
| `sparkle.dispose()`            | `void`        | 解除本实例的事件接收：之后 `on` 的订阅与 `onEvent` 都不再收到事件；不影响已启动的更新器与其他实例。重复调用无副作用                                                           |

> 原生桥只导出 `init`、`checkForUpdates`、`canCheckForUpdates`、`acceptUpdate`、`cancelUpdate` 几个底层函数及只读的 `buildInfo` 字符串，更新界面、下载、验签和替换重启均由官方 `Sparkle.framework` 完成。

---

## `erk` 命令行手册

安装后提供两个完全等价的 CLI 入口：`npx erk <命令>` 和 `npx electron-release-kit <命令>`。

**多语言支持（`zh-CN` / `zh-TW` / `en`）**：在交互式终端直接运行 `npx erk init` 时，会先提供语言选择提示（`1) English` / `2) 简体中文` / `3) 繁體中文`）；在脚本或非交互模式下，`init`、`prepare-release`、`keys generate`、`keys check` 与帮助页面均支持通过 `--lang <zh-CN|zh-TW|en>`、环境变量 `ERK_LANG` 指定语言，或自动检测系统 `LC_ALL` / `LC_MESSAGES` / `LANG`（默认回退 `zh-CN`）。

### 日常使用命令

| 命令                        | 说明                                                                                                                                  | 示例                                                        |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `init [选项]`               | 在 `.github/workflows/release.yml` 生成发布工作流入口；加 `--print` 只预览不写文件                                                    | `npx erk init --lang zh-CN --branch main --head-branch dev` |
| `prepare-release [--print]` | 交互准备应用版本与发布说明                                                                                                            | `npx erk prepare-release`                                   |
| `keys generate`             | 生成一对 Sparkle EdDSA 密钥（`--stdout` 打印到终端，`--out <路径>` 保存私钥到**项目目录外**；目标文件已存在时拒绝，`--force` 才替换） | `npx erk keys generate --stdout`                            |
| `keys check`                | 校验环境变量 `SPARKLE_PUBLIC_ED_KEY` 与 `SPARKLE_PRIVATE_KEY` 格式正确且配对                                                          | `npx erk keys check`                                        |
| `build [参数]`              | 使用生成的发布配置调用 `electron-builder`，原样透传参数                                                                               | `npx erk build --mac --arm64`                               |
| `headers <版本>`            | 下载指定版本 Electron headers 并打印 SHA-256，供配置 `sparkle.headers.sha256` 参考                                                    | `npx erk headers 33.4.11`                                   |

`init` 支持的可选参数：`--branch`（发布分支，默认 `main`）、`--head-branch`（限制来源 PR 分支）、`--working-directory`（Monorepo 子目录，默认 `.`）、`--build-command`（构建命令，默认 `npm run build`）、`--workflow-ref`（工作流引用，默认不可变的 `v<kit 完整版本号>`；kit 版本号非稳定版时退回 `v<major>` 并打印提醒）、`--lang`（输出语言：`zh-CN` / `zh-TW` / `en`）、`--print`。

#### `prepare-release`

在应用的 `package.json` 所在目录运行 `npx erk prepare-release`。选择 `patch`、`minor`、`major`，也可以输入目标稳定版本号。向导预览版本和文件清单，确认后调用 npm 更新 `package.json` 与已有 npm 锁文件。

如果已有同版 Markdown，向导会校验后复用。选择生成时，每行输入一条改动，最后输入空行。文件路径遵循 `releaseNotes.file`，通配符目录默认建议 `YYYY-MM`。项目配置 `releaseNotes.strict: false` 时，可以跳过说明并使用默认内容。

配置 [`releaseNotes.translations`](./configuration.md#多语言发布说明) 后，向导只生成默认文件。如果默认文件已存在，向导会在复用前一起校验所有已配置的译文。请将版本文件、默认说明和译文一起提交。

加 `--print` 可以完成交互并预览而不写文件。写入后核对 `git diff` 和 `git status`，运行 `npx erk version --dry-run`，再按仓库规则提交并合并发布 PR。标签和 Release 由既有 CI 创建。

### 工作流内部与自测命令

以下命令主要在 GitHub Actions 可复用工作流及仓库自测中使用，一般无需手动执行。例外是 `erk appcast`：它给不走 GitHub 发布的自托管项目手动使用：

| 命令                                                                                                      | 作用                                                                                                                                                                                                                                                                              |
| --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `version [--dry-run]`                                                                                     | 版本门禁，在 `npm ci` 前运行（仅依赖 Node 内置模块），输出 `version` / `publish`，补发时另有 `ref`（要构建的提交）。标签判断基于本地标签，CI 用 `fetch-depth: 0` 检出                                                                                                             |
| `workflow-check`                                                                                          | 校验项目安装的 `electron-release-kit` 与调用工作流配套：大版本一致，且认识工作流声明的全部 CLI 能力（`ERK_WORKFLOW_REQUIRES`，形如 `release-plan@1.4.0`）；全部认识时输出确认行 `erk-workflow-capabilities: ok`，工作流以这一行为准（早于 1.4.0 的 CLI 不认识这个约定，不会输出） |
| `mac-artifacts <arm64\|x64> [--config <文件>]`                                                            | macOS 收尾：核对更新 ZIP 与 DMG 中的应用、代码验签、原生桥加载冒烟、生成 `appcast-*.xml`、校验 DMG。私钥只在这一步使用，经 stdin 交给 `sign_update`，不传给任何子进程                                                                                                             |
| `appcast <更新包.zip> --notes <发布说明.md> [--base <下载基址>] [--releases <发布页地址>] [--out <目录>]` | 自托管发布：校验更新包与发布说明，签名并生成 `appcast-<arch>.xml`。不需要 GitHub，也不需要构建清单；验证清单与上传顺序见下文                                                                                                                                                      |
| `artifact-list <mac\|win\|linux> <arch> [--config <文件>]`                                                | 输出本平台需上传的构建产物列表                                                                                                                                                                                                                                                    |
| `collect <产物目录> <输出目录> [--plan <文件>]`                                                           | 汇总各发布目标的产物并交叉校验一致性，与上一个公开版本比较（停发架构、提高最低系统版本会被拒绝）；`--plan` 另外写出发布计划                                                                                                                                                       |
| `checksums <附件目录> [产物目录] [--plan <文件>]`                                                         | 生成 `SHA256SUMS.txt`。只提供已有的 `--plan` 时，按计划核对附件和正文；同时提供构建产物目录时，还核对更新清单和发布兼容性                                                                                                                                                         |
| `publish <附件目录> [产物目录] [--plan <文件>]`                                                           | 原子发布 GitHub Release。`--plan` 只认发布计划与核对过的附件，不需要项目的配置与依赖；不带 `--plan` 且声明了 macOS 目标时产物目录必填（要核对 appcast）                                                                                                                           |
| `native-smoke --arch <arch> --electron <路径> [--bridge <源文件>]`                                        | 在指定 Electron 二进制上编译并冒烟加载原生桥（支持 `--bridge` 测试自定义桥）                                                                                                                                                                                                      |

#### `erk appcast`

给自托管项目用：electron-builder（挂上 kit 的 afterPack 钩子）打出更新包之后，一条命令完成「验证安装包与发布说明 → 签名 → 生成 appcast → 自校验」。它不依赖 GitHub，也不依赖 ERK 的构建清单：全部身份信息直接读自更新包本身。私钥从环境变量 `SPARKLE_PRIVATE_KEY` 取走，经 stdin 交给官方 `sign_update`，不进任何子进程；`--base` 缺省读环境变量 `SPARKLE_DOWNLOAD_URL`，都没有就报错（非 HTTPS 地址需要在 `release-kit.config.json` 设置 `sparkle.allowInsecureFeed: true`）。

**安装包验证**（任何一项不过都不签名、不产出文件）：

1. 更新包是合法 ZIP；
2. 解包后顶层恰好一个 `.app`；
3. `Info.plist`：`CFBundleIdentifier`、`CFBundleName` 非空；`CFBundleShortVersionString` 是稳定版本号（X.Y.Z）；`CFBundleVersion` 是受支持的构建版本；`LSMinimumSystemVersion` 非空；
4. 是经过 kit 的 afterPack 钩子嵌入 Sparkle 的应用：`SUPublicEDKey` 是有效公钥、`SUFeedURL` 是 http(s) 地址、包里有 `Sparkle.framework` 与 `bridge.node`；
5. 主程序的架构是 arm64 或 x64 之一；
6. `codesign --verify --deep --strict` 通过——签名坏了的包装上去也起不来。

**发布说明验证**：文件存在；去掉 BOM 与 front matter 后非空，且不超过 `releaseNotes.maxLength`（默认 12000）；文件名或正文第一个标题里出现更新包的版本号，防止拿错版本的说明。

**钥匙核对**：私钥必须与更新包里嵌的 `SUPublicEDKey` 配对（应用装得上这个更新）；环境变量 `SPARKLE_PUBLIC_ED_KEY` 给出时必须与包里的一致。`sparkle.signedFeed` 打开时明确报「暂不支持」。

**生成与自校验**：附件地址是 `<基址>/v<版本>/<更新包文件名>`，发布说明地址是 `<基址>/v<版本>/<说明文件名>`——文件名用真实名字，不要求 kit 的约定命名；`--releases` 作为「完整更新说明」链接，不给就不写这个元素。`appcast-<arch>.xml` 先通过自校验（用包里嵌的公钥）才落盘，放在更新包旁边或 `--out` 指的目录。

**上传顺序**：命令最后会列出三个文件。先传更新包和发布说明到 `<基址>/v<版本>/`，最后用新的 `appcast-<arch>.xml` 替换更新源根目录里的旧文件（更新源就是 `SPARKLE_FEED_URL` 指向的地址；没设置时命令会提醒你）。

> `publish` 与 `collect` 里对 Release 的操作经 `gh` CLI 完成。gh 的 release 子命令按标签定位 Release 时，先查已发布的（REST），再按待发布标签查草稿（GraphQL）——这一查找自 gh v2.21.0（2022-12）起才可靠，更早的版本有按标签找不到草稿的已知问题（cli/cli#6198）。运行发布的环境里 gh 不应低于 v2.21.0。

---

## 本地试用底层接口（`electron-release-kit/sparkle`）

如果你的项目自己编写本地升级演练工具（例如给打过补丁的测试包重新签名、生成本地 `appcast` 并校验归档），可以直接导入 kit 提供的底层 ESM 助手（**正式发版不需要**）：

```js
import {
  prepareSparkleSdk,
  signArchive,
  renderAppcast,
  releaseUrls,
  validateArchive,
  validateAppcast
} from 'electron-release-kit/sparkle'
```

| 导出函数                                         | 说明                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `prepareSparkleSdk({ projectDir, log? })`        | 下载并校验 `sdk/sparkle.json` 钉死的 Sparkle SDK，返回解包目录                                                                                                                                                                                                                                                                                                                                                                          |
| `signArchive(file, sdkRoot, { privateKey }?)`    | 调用官方 `sign_update` 给更新 ZIP 签名。私钥取自参数或环境变量 `SPARKLE_PRIVATE_KEY`，只经 stdin 传入；子进程的环境里没有它                                                                                                                                                                                                                                                                                                             |
| `renderAppcast(input)`                           | 渲染 kit 约定的单版本 `appcast` XML 字符串。`buildVersion` 给出时写进 `sparkle:version`（应用实际的 `CFBundleVersion`，Sparkle 按它比较），`version` 用于 `sparkle:shortVersionString` 与标题；不给时两者相同。`notesSignature`/`notesLength` 给出时，发布说明的签名与大小会写进 `sparkle:releaseNotesLink` 属性；`feedSignature` 给出时在文件末尾追加 Sparkle 的签名块（`sparkle.signedFeed`）                                         |
| `releaseUrls(repository)`                        | 返回 GitHub Release 的 `feed(arch)`、`download(version)` 与 `releases` URL                                                                                                                                                                                                                                                                                                                                                              |
| `validateArchive(file, expected)`                | 校验更新 ZIP 内的 `Info.plist` 与主程序架构等是否与目标逐项一致（类型也要相同）；目标给出 `appId` 时一并比对 `CFBundleIdentifier`，给出 `buildVersion` 时一并比对 `CFBundleVersion`（不给时必须等于 `version`）                                                                                                                                                                                                                         |
| `validateAppcast(directory, expected, options?)` | 逐字重建比对 `appcast`，并校验归档大小与 EdDSA 签名；签名要求是规范的 Base64——`==` 前那个字符只有高 2 位参与解码，同组的其它写法解码相同但 kit 不会写出（一律拒绝）。`expected.date`（取自构建清单的 `builtAt`）给出时发布日期必须逐字一致，`expected.buildVersion` 给出时 `sparkle:version` 必须是它；`expected.sparkle.signedFeed` 为 true 时还要求文件末尾有 Sparkle 签名块，并用公钥验更新源自身的 EdDSA 签名，发布说明也必须带签名 |

该子路径仅提供 ES Module 导入，完整类型定义见包内 [`src/sparkle/index.d.ts`](../src/sparkle/index.d.ts)。
