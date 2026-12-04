# electron-release-kit

Reusable release infrastructure for `electron-builder` apps: Sparkle + EdDSA auto-update on macOS, NSIS + `electron-updater` on Windows, and a GitHub Actions reusable workflow that packages three targets and publishes atomically. Works with React / Vue / Svelte / plain HTML, TS or JS, any bundler.

让任何基于 `electron-builder` 的 Electron 项目，用十几行 workflow 配置接入「macOS 免费 Sparkle + EdDSA 自动更新 + Windows NSIS 更新 + GitHub Actions 三目标打包与原子 Release」。

- 不需要 Apple 开发者证书：macOS 用 ad-hoc 签名，更新包由官方 [Sparkle](https://github.com/sparkle-project/Sparkle) 通过 EdDSA 验证来源。
- 不绑定框架或打包器：原生桥直接对接官方 `Sparkle.framework`，主进程包装只有几十行、零运行时依赖。
- 防坑机制内置：PR 合并触发时的签名陷阱、版本门禁零依赖、Windows PowerShell 参数、原子发布、Electron 版本漂移。

## 快速接入

前提：项目使用 `electron-builder`（已在 26.15.3 上验证），`package.json` 的 `version` 是稳定版本号（`X.Y.Z`）。

1. 安装并生成调用入口：

   ```bash
   npm i -D electron-release-kit
   npx electron-release-kit init
   ```

   `init` 写入 `.github/workflows/release.yml`。这个文件只是调用入口，完整流程留在本仓库：

   ```yaml
   jobs:
     release:
       if: >-
         github.event.pull_request.merged == true &&
         github.event.pull_request.head.repo.full_name == github.repository
       uses: PZRvm/electron-release-kit/.github/workflows/release.yml@v1
       permissions:
         contents: write
       with:
         build-command: npm run build
         sparkle-public-ed-key: ${{ vars.SPARKLE_PUBLIC_ED_KEY }}
       secrets:
         SPARKLE_PRIVATE_KEY: ${{ secrets.SPARKLE_PRIVATE_KEY }}
   ```

   可选参数：`--branch main`（发布分支）、`--head-branch dev`（只允许来自 `dev` 的 PR）、`--working-directory apps/desktop`（monorepo）、`--build-command "npm run build"`。

2. 生成一对密钥，配置到项目仓库的 Settings → Secrets and variables → Actions：

   ```bash
   npx electron-release-kit keys generate --stdout
   ```

   - 公钥填入 **Variable** `SPARKLE_PUBLIC_ED_KEY`
   - 私钥填入 **Secret** `SPARKLE_PRIVATE_KEY`，妥善备份。它只用于构建时签名，不进产物、不进日志

3. 主进程接入「检查更新」：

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

   不打包主进程的项目把 kit 放进 `dependencies`，用打包器的放 `devDependencies` 即可。Windows 照旧使用 `electron-updater`。

4. 准备发布说明，合并 PR。默认读取 `changelogs/**/release-notes-v<版本号>.md`，没有就发布失败；路径与严格程度可配置。

`electron-builder.yml` 不需要改。`erk build` 会自动补上 `afterPack` 钩子、ad-hoc 签名、`dmg + zip` 目标和安装包命名。本地打包请把 `electron-builder` 换成 `erk build`，参数原样保留；如果本地仍要直接运行 `electron-builder`，在配置里加一行 `afterPack: electron-release-kit/after-pack`。

## 发布流程做了什么

| 阶段       | 做什么                                                                                           | 防的是什么                                                                     |
| ---------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| 版本门禁   | 在 `npm ci` **之前**运行，只用 Node 内置模块                                                     | 版本问题不必等到构建结束；门禁脚本不需要 `node_modules`                        |
| 打包       | macOS arm64 / x64、Windows x64 各一个任务                                                        | 由已合并的 PR 触发时固定 `CSC_FOR_PULL_REQUEST=true`，否则 ad-hoc 签名会被跳过 |
| macOS 收尾 | `codesign --verify --deep --strict`、加载冒烟、官方 `sign_update` 生成 appcast、`hdiutil verify` | 签名失效、桥在目标 Electron 上加载失败、DMG 损坏                               |
| 汇总       | 逐份校验 appcast、`latest.yml` 的大小与 SHA-512、发布说明一致                                    | 缺架构、错签名、日志不一致、多余文件                                           |
| 发布       | 草稿 → 上传 → 远程逐个核对大小与 SHA-256 → 才公开                                                | 已发布版本永不覆盖；草稿用分页接口按 `tag_name` 查找                           |

其他约定：

- 只传 `--config`，不传 `-c.` 点属性参数（Windows PowerShell 会剥掉 `-c` 前缀）。
- 不设置任何镜像变量，Electron 下载遵循项目自己的 `.npmrc`。
- Sparkle 私钥只交给 macOS 的两个构建步骤，Windows 任务拿不到它。
- 已有 `afterPack` 钩子不用动：kit 的钩子会先执行它，再写入 Sparkle。
- tag 已存在且指向别的提交时，只有打包输入有变化才要求更新版本；默认把 `**/*.md`、`docs/**`、`.github/**`、`LICENSE` 视为纯文档改动。

## `release-kit.config.json`

全部可省略，放在应用目录（`working-directory`）下。

```jsonc
{
  "releaseNotes": {
    "file": "changelogs/**/release-notes-v<version>.md", // 模板，必须含 <version>
    "strict": true, // false：文件缺失时用带发布页链接的说明，不阻断
    "maxLength": 12000
  },
  "releaseInputs": {
    "paths": [], // 打包输入范围；留空表示除 ignore 外的全部文件
    "ignore": ["**/*.md", "docs/**", ".github/**", "LICENSE"]
  },
  "hooks": { "afterPack": "" }, // 直接运行 electron-builder 时，用它串接你自己的钩子
  "artifacts": { "baseName": "" }, // 包名带作用域或大写时，用它指定安装包文件名
  "release": { "bodyFooter": "" }, // 自定义 Release 页脚，可用 <version> <commit> <repository>
  "sparkle": {
    "deploymentTarget": "13.0",
    "patchExecutableUUID": true, // 按 appId 派生稳定的 LC_UUID，避免本地网络权限串用
    "localizedDisplayNames": {}, // 例：{ "zh_CN": "示例应用", "en": "Example App" }
    "infoPlist": {}, // 追加或覆盖 Info.plist 里的 Sparkle 键
    "headers": "kit", // 见「Electron headers 策略」
    "loadSmoke": "warn", // warn | required | off
    "allowInsecureFeed": false // 本地联调时允许 SPARKLE_FEED_URL 为非 HTTPS
  }
}
```

也支持 `release-kit.config.mjs` / `.cjs`。

## 工作流输入

| 输入                                                         | 默认值                                         | 说明                                                 |
| ------------------------------------------------------------ | ---------------------------------------------- | ---------------------------------------------------- |
| `build-command`                                              | 必填                                           | 生产构建命令                                         |
| `sparkle-public-ed-key`                                      | 必填                                           | Sparkle 公钥，不是机密                               |
| `lint-command`                                               | 空                                             | 构建前的检查命令                                     |
| `install-command`                                            | `npm ci`                                       | 安装依赖的命令                                       |
| `node-version` / `node-cache`                                | `22` / `npm`                                   | 传给 `actions/setup-node`，`node-cache` 留空则不缓存 |
| `working-directory`                                          | `.`                                            | 应用所在目录                                         |
| `output-directory`                                           | `dist`                                         | electron-builder 的输出目录                          |
| `head-branch`                                                | 空                                             | 只允许来自该分支的已合并 PR 触发发布                 |
| `macos-arm64-runner` / `macos-x64-runner` / `windows-runner` | `macos-15` / `macos-15-intel` / `windows-2025` | 运行环境                                             |
| `dry-run`                                                    | `false`                                        | 只构建并校验，不创建标签和 Release                   |

机密：`SPARKLE_PRIVATE_KEY`（必填）。

## 主进程 API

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

## Electron headers 策略

桥只用 C 层 Node-API，不碰 V8 或 Node 内部符号，而 Node-API 的 ABI 是稳定的。headers 只在编译期起作用，所以它和消费方运行的 Electron 版本**解耦**：

| `sparkle.headers`                               | 含义                                                                                           |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `"kit"`（默认）                                 | 用 [sdk/sparkle.json](sdk/sparkle.json) 钉死的 headers（含 SHA-256），与你的 Electron 版本无关 |
| `{ "sha256": "…" }`                             | 版本自动取 `node_modules/electron`，SHA-256 必填                                               |
| `{ "version": "…", "sha256": "…", "url": "…" }` | 自己钉死版本与 SHA-256；升级 Electron 后对不上就失败，强制人工复核                             |

任何模式都不允许没有 SHA-256 就下载。三道兜底：

1. 钩子把 headers 版本和消费方 Electron 版本写进构建清单并打印。
2. 打包后让成品 `.app` 自己加载 `bridge.node`（加载冒烟），证明桥在真实 Electron 上可用。
3. kit 自己的 CI 用同一份 headers 在 Electron 33 和 45 上各跑一次加载冒烟。

`npx electron-release-kit headers 33.4.11` 下载并打印某个版本的 SHA-256，录入前请与 Electron 官方的 `SHASUMS256.txt` 核对。

## 常见问题

**安装更新时应用不退出。** 不要在 `before-quit` 里无条件 `preventDefault`。需要保存状态时监听 `will-install` 做同步收尾。

**第一个 Sparkle 版本要手动安装。** EdDSA 验证的是更新包来源，不能消除未公证应用首次安装时的 Gatekeeper 限制。之后的老版本沿原 feed 升级。

**有 Apple 开发者证书。** 在 `electron-builder` 配置里设置 `mac.identity`，并配置 electron-builder 的证书材料（如 `CSC_LINK`）。kit 只在没有证书材料时才默认 `mac.identity: "-"`。

**CI 里 macOS 签名校验失败。** 确认发布由 `erk build` 打包，且不是自己绕过工作流直接调用 `electron-builder`。

**本地联调更新。** 构建时设置 `SPARKLE_FEED_URL`（模板里可用 `<arch>`）指向本地 appcast，并在配置里打开 `sparkle.allowInsecureFeed`。示例应用支持两个开关：`ERK_EXAMPLE_CHECK=1` 启动后自动检查一次更新，`ERK_EXAMPLE_QUIT_ON=downloaded` 下载完成后自动退出以演练安装与重启，`ERK_EXAMPLE_EVENT_LOG=<文件>` 把每个事件追加到文件（安装重启时终端输出会丢失）。

**国内网络。** Sparkle 与 headers 从 GitHub 和 Electron 官方地址下载；安装包走项目自己的 `.npmrc` 镜像。

## 自测

本仓库的 CI 每次推送都会跑完整流程，不需要预先配置：单元测试与工作流静态检查、原生桥在 Electron 33 / 45 上的加载冒烟、macOS 收尾路径的真实签名测试，以及一次完整的发布流程演练（`dry-run`）。演练用的 Sparkle 密钥由 CI 现场生成、用完即弃，不会创建标签或 Release。

发布新版本：合并后推送标签 `v1.x.y`，`Publish to npm` 工作流自动发布，并把 `v1` 标签指向新提交。

## License

MIT
