# electron-release-kit

[English](https://github.com/PZRvm/electron-release-kit/blob/main/README.md) · [简体中文](https://github.com/PZRvm/electron-release-kit/blob/main/README.zh-CN.md) · [繁體中文](https://github.com/PZRvm/electron-release-kit/blob/main/README.zh-TW.md) | **[在 npm 查看](https://www.npmjs.com/package/electron-release-kit)** · **[项目官网](https://pzrvm.github.io/electron-release-kit/zh-CN/)**

[![npm version](https://img.shields.io/npm/v/electron-release-kit)](https://www.npmjs.com/package/electron-release-kit)
[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://github.com/PZRvm/electron-release-kit/blob/main/LICENSE)
[![Kit self-test](https://github.com/PZRvm/electron-release-kit/actions/workflows/selftest.yml/badge.svg)](https://github.com/PZRvm/electron-release-kit/actions/workflows/selftest.yml)

**`electron-release-kit`（Electron Release Kit / ERK）是一个可安装的 npm 工具包，提供 `erk` 命令行、零运行时依赖的 `electron-release-kit/main` Sparkle 包装层，以及可复用的 GitHub Actions 工作流（`release.yml`），直接接入现有 `electron-builder` 项目——它不是模板仓库。**

任选一个或多个平台（`macOS`、`Windows`、`Linux`）。同一个可复用工作流会完成打包，等所有产物通过校验后，再一起发布到同一个 GitHub Release，用 Sparkle 替代 macOS 上的 Squirrel.Mac，避免 ad-hoc 签名触发 `Could not get code signature for running application`。

- **macOS** — **无需 Apple 开发者证书**，Sparkle 通过 EdDSA 签名验证更新包。
- **Windows** — 发布 NSIS 安装包，通过 `electron-updater` 自动更新。
- **Linux** — 发布 AppImage 安装包和更新元数据。

[5 步快速接入](#5-步快速接入) · [体验 macOS 自动更新](#30-秒演示) · [Electron 打包发布指南](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-release/) · [Electron 应用内更新指南](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-auto-update/)

![electron-release-kit 全链路架构](https://raw.githubusercontent.com/PZRvm/electron-release-kit/main/docs/assets/architecture-overview.png)

## 30 秒演示

[electron-release-kit-demo](https://github.com/PZRvm/electron-release-kit-demo) 是一个**独立的示例项目仓库**，通过安装 `electron-release-kit` 并调用可复用工作流 `release.yml` 来发布最小 Electron 应用。该应用在 macOS 上采用 ad-hoc 签名，无需 Apple 开发者证书，Sparkle 使用 EdDSA 验证更新包。

- **30 秒体验**：下载 v1.0.0 DMG ([Apple silicon](https://github.com/PZRvm/electron-release-kit-demo/releases/download/v1.0.0/erk-demo-1.0.0-mac-arm64.dmg) / [Intel](https://github.com/PZRvm/electron-release-kit-demo/releases/download/v1.0.0/erk-demo-1.0.0-mac-x64.dmg)) → 首次打开需经 Gatekeeper 放行（右键 → 打开，或系统设置 → 隐私与安全性 → 仍要打开）→ 点击 "Check for Updates" → 弹出 Sparkle 原生更新窗口 → 自动重启并升级到 `v1.0.1`。
- **真实发版记录**：可查看发布 `v1.0.0` 的 [GitHub Actions 运行记录](https://github.com/PZRvm/electron-release-kit-demo/actions/runs/48626829485) 与对应的 [v1.0.0 Release 页面](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.0)。
- **可选模板起步**：该独立示例仓库设为 GitHub Template，需要看现成样例时可点击 **Use this template**；已有项目直接通过 npm 安装 `electron-release-kit` 即可。

## 为什么用 electron-release-kit？

| 常见痛点                                            | `electron-release-kit` 的做法                                                                                                                |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| **macOS 没买 Apple 开发者证书，无法走官方自动更新** | 嵌入官方 Sparkle 框架并使用 **EdDSA（Ed25519）签名**验证更新包，应用本体只需 ad-hoc 签名（`identity: "-"`）                                  |
| **三平台各自打包，产物命名和清单容易对不上**        | 一个工作流并行构建 `macOS arm64`、`macOS x64`、`Windows x64`（可选 Windows arm64 与 Linux），自动生成并核对 `appcast-*.xml` 与 `latest*.yml` |
| **CI 中途失败导致 Release 出现半成品或覆盖旧版**    | **原子发布**：先传草稿 Release，全部附件在远端逐一核对大小和 SHA-256 一致后才公开，已发布版本永不覆盖                                        |
| **框架或打包器绑定，接入改造成本高**                | 主进程包装层 **零运行时依赖**，ESM / CommonJS 皆可用，支持 React、Vue、Svelte 或纯 HTML，无需改动原有 `electron-builder` 配置                |
| **合并只改文档的 PR 却被迫重发一版**                | `npm ci` 前先跑**版本门禁**，若版本 tag 已存在、该版本已发布且仅文档改动则自动跳过构建                                                       |

### 快速方案对比与适用边界

| 方案                                    | macOS 无 Apple 开发者证书自动更新                 | Windows / Linux 更新                  | 原子发布与远端摘要校验                       |
| --------------------------------------- | ------------------------------------------------- | ------------------------------------- | -------------------------------------------- |
| **`electron-release-kit`（ERK）**       | 支持 —— Sparkle + EdDSA（ad-hoc `identity: "-"`） | NSIS + AppImage（`electron-updater`） | 支持 —— 草稿上传 + 大小与 SHA-256 核对       |
| 仅用 `electron-updater`（Squirrel.Mac） | 不支持 —— Squirrel.Mac 强制要求 Apple 签名        | NSIS / AppImage / deb                 | 不支持 —— 各任务独立上传                     |
| `update-electron-app`                   | 不支持 —— 需 Apple 签名与公证                     | Squirrel.Windows / Linux deb/rpm      | 不支持 —— 依赖 `update.electronjs.org`       |
| Electron Forge                          | 不支持 —— Squirrel.Mac 强制要求 Apple 签名        | Squirrel.Windows / Linux              | 不支持 —— `@electron-forge/publisher-github` |

> **适用边界与取舍**：要求 **公开** GitHub 仓库与 `electron-builder` 26.x（`Node.js >= 20`）；Windows 固定为 NSIS、Linux 固定为 AppImage。未公证应用的**首个** `.dmg` 仍需用户首次手动放行 Gatekeeper，且 EdDSA 密钥对需长期保管不可丢失。

## 接入前提

开始前，请确认你的项目满足以下条件：

- 使用 `electron-builder` 26.x 打包，且有一条产出生产构建的命令（如 `npm run build`）。完整的依赖版本范围见配置指南的[依赖版本支持矩阵](https://github.com/PZRvm/electron-release-kit/blob/main/docs/configuration.md#依赖版本支持矩阵)。
- `package.json` 的 `version` 为稳定版本号（`X.Y.Z`）。
- GitHub 仓库已声明在 `electron-builder` 配置的 `publish` 字段或 `package.json` 的 `repository` 字段中。
- CI 环境为 Node.js 20 或更高版本。

---

## 5 步快速接入

以下动图演示了前 3 步的终端操作（命令支持 `npx erk` 或完整包名 `npx electron-release-kit`）：

![CLI 快速接入演示](https://raw.githubusercontent.com/PZRvm/electron-release-kit/main/docs/assets/quickstart-cli.gif)

### 第 1 步：安装依赖

```bash
npm install -D electron-release-kit
```

> **注意**：如果你的项目**没有使用打包器处理主进程代码**（直接由 Electron 运行源码），请改用 `npm install electron-release-kit` 将其安装到 `dependencies`，确保安装包里包含 `electron-release-kit/main`。

### 第 2 步：一键生成发布工作流

```bash
npx erk init
```

> 在交互式终端直接运行 `npx erk init` 时，会提示你选择 **English / 简体中文 / 繁體中文**；也可以显式传入 `--lang zh-CN|zh-TW|en` 或设置 `ERK_LANG` 跳过交互（脚本/CI 环境会自动识别系统区域）。

它会在仓库中生成 `.github/workflows/release.yml`（只负责调用本仓库的可复用工作流，不想运行命令也可以直接复制）：

<!-- prettier-ignore -->
```yaml
name: Release

on:
  pull_request:
    branches: ["main"]
    types: [closed]

jobs:
  release:
    if: >-
      github.event.pull_request.merged == true &&
      github.event.pull_request.head.repo.full_name == github.repository
    uses: PZRvm/electron-release-kit/.github/workflows/release.yml@v1.9.0
    permissions:
      contents: write
    with:
      build-command: "npm run build"
      sparkle-public-ed-key: ${{ vars.SPARKLE_PUBLIC_ED_KEY }}
    secrets:
      SPARKLE_PRIVATE_KEY: ${{ secrets.SPARKLE_PRIVATE_KEY }}
```

> **工作流引用**：`erk init` 默认生成与安装版本对应的**不可变版本标签**（如 `@v1.9.0`）：kit 升级后发布流程不会自动跟着变，把 `uses:` 行手动改成新版本的标签即可（`npm ls electron-release-kit` 可查当前版本）。想保持以前的行为（自动跟随 `v<major>` 标签移动）请加 `--workflow-ref v1`；kit 版本号不是稳定版（如 `1.4.0-beta.2`）时没有对应的发布标签，会退回 `@v<major>` 并打印提醒。已有工作流里的 `@v1` 可以保持不变，`v<major>` 标签仍随每次发版移动；这时工作流会自己用上新版 kit，项目依赖里的 kit 要跟着一起升级，否则构建任务会在打包前停下（见[常见问题与本地联调](https://github.com/PZRvm/electron-release-kit/blob/main/docs/faq.md)第 13 条）。

常用生成参数（支持 `--lang zh-CN|zh-TW|en` 切换输出语言，默认自动识别系统区域或环境变量 `ERK_LANG`；加 `--print` 可先预览不写文件）：

```bash
# Monorepo 示例：指定应用子目录，且只允许从 dev 分支合并到 main 的 PR 触发发版
npx erk init --lang zh-CN --branch main --head-branch dev --working-directory apps/desktop --build-command "npm run build"
```

### 第 3 步：生成并配置 Sparkle EdDSA 密钥

```bash
npx erk keys generate --stdout
```

命令会打印一对密钥。请打开你的 GitHub 仓库 **Settings → Secrets and variables → Actions**，分别填入对应标签页：

- **Variables** 标签页 → 新建 `SPARKLE_PUBLIC_ED_KEY`（填入第 1 行**公钥**，非机密）
- **Secrets** 标签页 → 新建 `SPARKLE_PRIVATE_KEY`（填入第 2 行**私钥**，严格保密）

![GitHub Repository Variables 与 Secrets 配置位置](https://raw.githubusercontent.com/PZRvm/electron-release-kit/main/docs/assets/github-secrets-setup.png)

> **重要提醒**：
>
> 1. 不要把 `SPARKLE_PUBLIC_ED_KEY` 误填进 Secrets（工作流通过 `vars.SPARKLE_PUBLIC_ED_KEY` 读取）。
> 2. **请务必离线备份 `SPARKLE_PRIVATE_KEY`**。已安装的应用只信任打包时写入 `Info.plist` 的那把公钥，应用整个生命周期都应沿用同一对密钥。

> **只发 Windows / Linux 的应用可以跳过这一步**：`targets` 里没有 macOS 目标时不需要 Sparkle 密钥，两个值留空即可（需要 1.4.0 及以上版本）。

### 第 4 步：在主进程接入「检查更新」

在 Electron 主进程 `app.whenReady()` 之后初始化 Sparkle 并挂载菜单项（Windows 与 Linux 继续沿用你原有的 `electron-updater` 逻辑）：

```js
import { app, Menu } from 'electron'
import { initSparkle } from 'electron-release-kit/main'

app.whenReady().then(() => {
  const sparkle = initSparkle({
    onEvent: (event) => console.log('[sparkle]', event.type)
  })

  // Sparkle 即将替换应用并重启：只做同步收尾，不要在 before-quit 里无条件 preventDefault()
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

CommonJS 项目同样支持：`const { initSparkle } = require('electron-release-kit/main')`。  
更新提示窗口、进度条、下载、EdDSA 验签与重启均由官方 Sparkle 标准界面自动接管；在非 macOS 或未打包的本地开发模式下，`initSparkle()` 会安全返回 `available: false` 而不会抛错。

**应用内自绘更新界面**（无原生窗口）：传 `ui: 'custom'` 即可自绘更新对话框，下载、EdDSA 验签与重启仍由 Sparkle 负责。发现更新与“可以安装”的询问会暂存等待 `acceptUpdate()` / `cancelUpdate()`，下载与解压进度以事件外发：

```js
const sparkle = initSparkle({ ui: 'custom' })

sparkle.on('found', (e) => {
  // 'installing' = 上次安装在应用退出前没完成：应答会立即安装并退出，按“已就绪”等用户确认
  if (e.stage === 'installing') return showInstallButton()
  sparkle.acceptUpdate() // 开始下载
})
sparkle.on('download-progress', (e) => setProgressBar(e.percent))
sparkle.on('extraction-progress', (e) => setExtractingLabel(e.percent))
sparkle.on('ready-to-install', () => showInstallButton()) // -> acceptUpdate() 安装并重启
sparkle.on('cycle-finished', () => resetUi())
```

`custom` 模式下何时检查由宿主决定：Sparkle 的“自动检查更新？”询问按“不自动检查”应答，不会在后台静默下载更新包（确需自动检查时在 `Info.plist` 里设置 `SUEnableAutomaticChecks`）；应用取消或延迟退出时，安装会一直等到应用自行退出。

完整事件表与 `standard` / `custom` / `none` 三档对比见 [`docs/api.md`](docs/api.md)。

如果要在同一函数里统一三端更新入口，可按平台分流：

```js
if (process.platform === 'darwin') {
  const sparkle = initSparkle()
  if (sparkle.available) sparkle.checkForUpdates()
} else {
  const { autoUpdater } = await import('electron-updater')
  autoUpdater.checkForUpdatesAndNotify()
}
```

### 第 5 步：编写更新说明并合并 PR 触发发布

在应用的 `package.json` 所在目录运行发版向导。它会引导你选择 `patch`、`minor`、`major` 或指定版本，并选择是否生成同版 Markdown。确认后同步版本号与 npm 锁文件。加 `--print` 可以先预览。

```bash
npx erk prepare-release
```

已有说明会直接复用。若配置了 `releaseNotes.strict: false`，可跳过手写说明，由 kit 提供默认内容。 [发版向导](https://github.com/PZRvm/electron-release-kit/blob/main/docs/api.md#prepare-release)

需要[多语言发布说明](https://github.com/PZRvm/electron-release-kit/blob/main/docs/configuration.md#多语言发布说明)时，把英文写在默认文件里，每种译文单独提交一个 Markdown 文件。GitHub 在英文正文上方显示语言链接。

1. 如果手工维护发布说明，按 `package.json` 的版本号命名 Markdown（例如 `1.2.0` 对应 `changelogs/release-notes-v1.2.0.md`）：

   ```markdown
   ### 新增功能

   - 支持 macOS 自动检查与后台更新

   ### 问题修复

   - 修复首次启动窗口位置偏移的问题
   ```

2. 提交并合并 PR 到发布分支（默认 `main`），工作流将自动完成**版本门禁 → 三平台并行打包 → 校验与签名 → 原子发布**：

![GitHub Actions 三平台构建与发布流水线实景](https://raw.githubusercontent.com/PZRvm/electron-release-kit/main/docs/assets/github-actions-pipeline.png)

> **关于首次升级**：带有 Sparkle 的**第一个版本**仍需用户手动下载 `.dmg` 安装（以消除未公证应用首次安装的 Gatekeeper 限制），此后所有版本都会通过更新源无缝升级。

---

## 一次发版会产出什么？

每次成功发布会在 GitHub Release 公开 **10 项必需附件**（默认三个平台全发；不发 Intel Mac 时为 7 项），以及 Windows 可选的 `.blockmap` 增量文件（只发其中一部分平台时，只包含对应平台的附件与发布说明）：

- **macOS 首次安装**：`*-mac-arm64.dmg`、`*-mac-x64.dmg`（均通过 `hdiutil verify` 校验）
- **macOS 自动更新**：`*-mac-arm64.zip`、`*-mac-x64.zip`、`appcast-arm64.xml`、`appcast-x64.xml`（含 EdDSA 签名）
- **Windows 安装与更新**：`*-win-x64-setup.exe`、`latest.yml`（SHA-512 一致性校验）、`*.blockmap`（可选）
- **说明与校验文件**：`release-notes-v<版本号>.md`、`SHA256SUMS.txt`

各附件的详细用途与校验规则见[发布产物清单](https://github.com/PZRvm/electron-release-kit/blob/main/docs/how-it-works.md#发布产物清单)。

声明可选目标后会多出对应附件。`win-arm64` 增加 `*-win-arm64-setup.exe` 及其 `.blockmap`：两个 Windows 安装包共用一份 `latest.yml`（`x64` 排在前面），`electron-updater` 按设备架构选择安装包。`linux-x64` / `linux-arm64` 增加 `*-linux-x86_64.AppImage` / `*-linux-arm64.AppImage`，以及各自的 `latest-linux.yml` / `latest-linux-arm64.yml`；Linux 上的自动更新与 Windows 一样由 `electron-updater` 完成，使用 AppImage 格式。`win-arm64` 要求应用里的 `electron-updater` 为 6.6.4 及以上版本。

## 选择发布哪些平台

每个应用在自己的 `release-kit.config.json`（应用根目录）里决定，本仓库不需要为任何项目改动。不写 `targets` 就发原有的三个平台。六个目标任选，只写其中几个也可以，例如暂不支持 Intel Mac 的应用只发 macOS Apple Silicon 与 Windows x64：

```json
{
  "targets": ["mac-arm64", "win-x64"]
}
```

工作流只启动列出的目标，`collect` 与 `publish` 也只校验它们；产物里出现没列出的目标会直接报错，不会被悄悄发布。

也可以只发一个平台。`targets` 里没有 macOS 目标时，Sparkle 密钥（`sparkle-public-ed-key` 与 `SPARKLE_PRIVATE_KEY`）都不需要配置，例如一个只发 Windows 的应用：

```json
{
  "targets": ["win-x64", "win-arm64"]
}
```

Windows arm64 与 Linux 默认不构建，写上才会发布：

```json
{
  "targets": ["mac-arm64", "mac-x64", "win-x64", "win-arm64", "linux-x64", "linux-arm64"]
}
```

| 想发布的内容                                             | 是否支持            |
| -------------------------------------------------------- | ------------------- |
| 原有的三个平台（macOS arm64、macOS x64、Windows x64）    | ✅                  |
| macOS Apple Silicon + Windows x64                        | ✅                  |
| 只发 macOS（Apple Silicon、Intel 任选）                  | ✅                  |
| 只发 Windows（x64、arm64 任选）                          | ✅                  |
| 加 Windows arm64（可选）                                 | ✅                  |
| 加 Linux AppImage，x64 / arm64（可选，也可以只发 Linux） | ✅                  |
| `targets` 为空                                           | ❌ 至少声明一个目标 |

**更新的信任模型**：macOS 的更新包由 Sparkle 用 EdDSA 验证来源（更新包里的应用另有 ad-hoc 或开发者签名）；Windows 与 Linux 的安装包**没有**独立的来源验证——应用里的 `electron-updater` 只核对发布清单里的 SHA-512 与文件名。这两个平台的更新来源就是 GitHub Release 本身：能改写仓库 Release 的人就能替换安装包。需要更强的来源保证时，配置 Windows 代码签名证书（见配置指南的可选 Secret）；Linux 目前只有校验和这一层。

`targets` 需要 electron-release-kit 1.2.0 及以上版本；只发单一平台（或 `targets` 里没有 macOS）需要 1.4.0 及以上版本；`win-arm64` 与 Linux 目标需要 1.3.0 及以上版本，旧版本会把它当作未知配置项报错。完整说明见[配置指南](https://github.com/PZRvm/electron-release-kit/blob/main/docs/configuration.md#完整配置结构)。

## 常用工作流输入

| 输入                    | 默认值          | 说明                                                                             |
| ----------------------- | --------------- | -------------------------------------------------------------------------------- |
| `build-command`         | **必填**        | 产出生产构建的命令（如 `npm run build`）                                         |
| `sparkle-public-ed-key` | 发 macOS 时必填 | Sparkle EdDSA 公钥（填入仓库 Variable，非机密）；`targets` 没有 macOS 目标时留空 |
| `working-directory`     | `.`             | 应用所在目录，Monorepo 项目使用                                                  |
| `head-branch`           | 空              | 只允许来自该分支的已合并 PR 触发发布（空则不限制来源分支）                       |
| `output-directory`      | `dist`          | `electron-builder` 的输出目录                                                    |
| `lint-command`          | 空              | 构建前执行的检查命令，留空则跳过                                                 |
| `dry-run`               | `false`         | 只构建、签名并校验，不创建 git tag 和 Release                                    |

完整输入项与 `release-kit.config.json` 配置参考见[配置指南](https://github.com/PZRvm/electron-release-kit/blob/main/docs/configuration.md#工作流输入与机密)。

---

## 文档导航

| 文档                                                          | 官网阅读                                                                      | 仓库原文                                                                                  |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 快速接入与 5 步初始化                                         | [快速接入](https://pzrvm.github.io/electron-release-kit/zh-CN/quickstart/)    | [文档总览](https://pzrvm.github.io/electron-release-kit/zh-CN/docs/)                      |
| 配置指南（`release-kit.config.json`、Monorepo、工作流参数）   | [配置指南](https://pzrvm.github.io/electron-release-kit/zh-CN/configuration/) | [Markdown](https://github.com/PZRvm/electron-release-kit/blob/main/docs/configuration.md) |
| 主进程 API 与 `erk` 命令行（`sparkle`、`prepare-release`）    | [API 与命令行](https://pzrvm.github.io/electron-release-kit/zh-CN/api/)       | [Markdown](https://github.com/PZRvm/electron-release-kit/blob/main/docs/api.md)           |
| 工作原理（5 阶段流水线、安全边界与 headers 策略）             | [工作原理](https://pzrvm.github.io/electron-release-kit/zh-CN/how-it-works/)  | [Markdown](https://github.com/PZRvm/electron-release-kit/blob/main/docs/how-it-works.md)  |
| 常见问题与本地联调（签名、退出、Gatekeeper 与本地 HTTP 测试） | [常见问题](https://pzrvm.github.io/electron-release-kit/zh-CN/faq/)           | [Markdown](https://github.com/PZRvm/electron-release-kit/blob/main/docs/faq.md)           |
| 参与开发（CI 自测体系与 npm Trusted Publisher 发布）          | —                                                                             | [Markdown](https://github.com/PZRvm/electron-release-kit/blob/main/docs/development.md)   |

### 专题指南

- [Electron 打包发布全流程](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-release/) · [GitHub Actions 自动发版](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-github-actions/) · [`electron-builder` 发布配置](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-builder-release/)
- [Electron 应用内更新指南](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-auto-update/) · [Sparkle 主进程接入](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-sparkle/) · [无苹果证书 macOS 自动更新](https://pzrvm.github.io/electron-release-kit/zh-CN/macos-auto-update-without-certificate/)
- [自动更新报错排查](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-auto-update-troubleshooting/) · [Sparkle 与 `electron-updater` 对比](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-updater-alternatives/) · [多平台多架构打包](https://pzrvm.github.io/electron-release-kit/zh-CN/electron-cross-platform-build/)
- 机器可读索引：[`llms.txt`](https://pzrvm.github.io/electron-release-kit/llms.txt) · [`llms-full.txt`](https://pzrvm.github.io/electron-release-kit/llms-full.txt)

## 许可证

[MIT](https://github.com/PZRvm/electron-release-kit/blob/main/LICENSE)
