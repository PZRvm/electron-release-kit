# electron-release-kit

[简体中文](./README.md) | [繁體中文](./README.zh-TW.md) | [English](./README.en.md)

[![npm](https://img.shields.io/npm/v/electron-release-kit)](https://www.npmjs.com/package/electron-release-kit)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Kit self-test](https://github.com/PZRvm/electron-release-kit/actions/workflows/selftest.yml/badge.svg)](https://github.com/PZRvm/electron-release-kit/actions/workflows/selftest.yml)

让任何基于 `electron-builder` 的 Electron 项目接入自动发版与更新：macOS 不需要 Apple 开发者证书就能用官方 Sparkle 自动更新，Windows 沿用 `electron-updater` 的 NSIS 更新，再由一个 GitHub Actions 工作流完成三目标打包与原子发布。不绑定框架或打包器，TypeScript、JavaScript 都可以。

## 特性

- **不需要 Apple 开发者证书。** macOS 的更新包由官方 Sparkle 框架用 EdDSA 签名验证，应用用 ad-hoc 签名即可。
- **Windows 不用改。** NSIS 安装包和更新继续走 `electron-updater`。
- **一个工作流，三个目标。** macOS arm64、macOS x64 和 Windows x64 一起构建、一起校验、一起发布。
- **不覆盖已发布的版本。** 所有附件上传并在远端逐个核对通过后才公开，已发布的版本原样保留。
- **不绑定框架。** 主进程包装零运行时依赖，React、Vue、Svelte 或纯 HTML 都可以用。

## 前提

- 项目用 `electron-builder` 打包。
- `package.json` 的 `version` 是稳定版本号（`X.Y.Z`），GitHub 仓库写在 electron-builder 配置的 `publish` 里，或 `package.json` 的 `repository` 里。
- 有一个 GitHub 仓库，以及一条产出生产构建的命令。
- CI 使用 Node.js 20 或更高版本。

## 接入

### 1. 安装

```bash
npm install -D electron-release-kit
```

主进程不经过打包器的项目，改用 `npm install electron-release-kit`，放进 `dependencies`。

### 2. 添加发布工作流

```bash
npx electron-release-kit init
```

它会写入 `.github/workflows/release.yml`，内容如下。这个文件只负责调用本仓库的可复用工作流，不想运行命令也可以直接复制：

<!-- prettier-ignore -->
```yaml
name: Release

on:
  pull_request:
    branches: [main]
    types: [closed]

jobs:
  release:
    if: >-
      github.event.pull_request.merged == true &&
      github.event.pull_request.head.repo.full_name == github.repository
    uses: PZRvm/electron-release-kit/.github/workflows/release.yml@v1
    permissions:
      contents: write
    with:
      build-command: "npm run build"
      sparkle-public-ed-key: ${{ vars.SPARKLE_PUBLIC_ED_KEY }}
    secrets:
      SPARKLE_PRIVATE_KEY: ${{ secrets.SPARKLE_PRIVATE_KEY }}
```

可选参数：`--branch` 指定发布分支，`--head-branch` 只允许来自该分支的 PR 触发发布，`--working-directory` 指定 monorepo 里的应用目录，`--build-command` 指定构建命令。加 `--print` 只查看内容，不写入文件。

```bash
npx electron-release-kit init --branch main --head-branch dev --working-directory apps/desktop --build-command "npm run build"
```

### 3. 生成更新密钥

```bash
npx electron-release-kit keys generate --stdout
```

输出一对密钥。在仓库的 Settings → Secrets and variables → Actions 里：

- 公钥填入 **Variable** `SPARKLE_PUBLIC_ED_KEY`
- 私钥填入 **Secret** `SPARKLE_PRIVATE_KEY`

私钥请另行备份。已安装的版本只认打包时写入的那把公钥，所以应用的整个生命周期都要用同一对密钥。

### 4. 在应用里加「检查更新」

```js
import { app, Menu } from 'electron'
import { initSparkle } from 'electron-release-kit/main'

app.whenReady().then(() => {
  const sparkle = initSparkle({
    onEvent: (event) => console.log('[sparkle]', event.type)
  })
  // Sparkle 即将安装并重启：只做同步收尾
  sparkle.on('will-install', () => flushState())

  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: '帮助',
        submenu: [{ label: '检查更新', click: () => sparkle.checkForUpdates() }]
      }
    ])
  )
})
```

更新窗口、下载、验证和重启都由 Sparkle 的标准界面完成。

### 5. 写发布说明并合并

在 `changelogs/release-notes-v<版本号>.md` 写下这个版本的更新说明，例如 `changelogs/release-notes-v1.2.0.md`，然后合并 PR。工作流会在安装依赖之前检查版本，构建三个目标，校验每一份产物，最后发布 GitHub Release。

用户在应用菜单里检查更新。带 Sparkle 的第一个版本仍需手动安装，之后的版本都通过更新源分发。

## 常用的工作流输入

| 输入                    | 默认值  | 说明                                 |
| ----------------------- | ------- | ------------------------------------ |
| `build-command`         | 必填    | 生产构建命令                         |
| `sparkle-public-ed-key` | 必填    | Sparkle 公钥，不是机密               |
| `working-directory`     | `.`     | 应用所在目录，monorepo 项目使用      |
| `head-branch`           | 空      | 只允许来自该分支的已合并 PR 触发发布 |
| `output-directory`      | `dist`  | electron-builder 的输出目录          |
| `dry-run`               | `false` | 只构建并校验，不创建标签和 Release   |

完整列表见[配置](docs/configuration.md#工作流输入)。

## 文档

- [配置](docs/configuration.md)：`release-kit.config.json` 与工作流输入
- [主进程 API 与命令行](docs/api.md)
- [工作原理](docs/how-it-works.md)：每个阶段防的是什么，以及 Electron headers 策略
- [常见问题](docs/faq.md)
- [参与开发](docs/development.md)

## 许可证

MIT
