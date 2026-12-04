# electron-release-kit

[English](./README.md) | [简体中文](./README.zh-CN.md)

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
- `package.json` 的 `version` 是稳定版本号（`X.Y.Z`），GitHub 仓库写在 electron-builder 配置的 `publish` 里或 `package.json` 的 `repository` 里。
- 有一个 GitHub 仓库，以及一条产出生产构建的命令。
- CI 使用 Node.js 20 或更高版本。

## 接入

### 1. 安装

执行 `npm install -D electron-release-kit`。主进程不经过打包器的项目，改为放进 `dependencies`。

### 2. 添加发布工作流

执行 `npx electron-release-kit init`。它会写入 `.github/workflows/release.yml`，这个文件只负责调用本仓库的可复用工作流，不需要再复制别的东西。

可选参数：`--branch` 指定发布分支，`--head-branch` 只允许来自该分支的 PR 触发发布，`--working-directory` 指定 monorepo 里的应用目录，`--build-command` 指定构建命令。

### 3. 生成更新密钥

执行 `npx electron-release-kit keys generate --stdout`，或者用 `--out` 把私钥直接写到项目目录之外的文件里。

在仓库的 Settings → Secrets and variables → Actions 里，把公钥填入 **Variable** `SPARKLE_PUBLIC_ED_KEY`，私钥填入 **Secret** `SPARKLE_PRIVATE_KEY`。

私钥请另行备份。已安装的版本只认打包时写入的那把公钥，所以应用的整个生命周期都要用同一对密钥。

### 4. 在应用里加「检查更新」

在主进程引入 `electron-release-kit/main` 的 `initSparkle`，应用就绪后调用一次，再在菜单项里调用它的 `checkForUpdates()`。更新窗口、下载、验证和重启都由 Sparkle 的标准界面完成，可直接使用的示例见[主进程 API](docs/api.md)。

### 5. 写发布说明并合并

为 `package.json` 里的当前版本准备 `changelogs/release-notes-v<版本号>.md`，然后合并 PR。工作流会在安装依赖之前检查版本，构建三个目标，校验每一份产物，最后发布 GitHub Release。

用户在应用菜单里检查更新。带 Sparkle 的第一个版本仍需手动安装，之后的版本都通过更新源分发。

## 文档

- [配置](docs/configuration.md)：`release-kit.config.json` 与工作流输入
- [主进程 API 与命令行](docs/api.md)
- [工作原理](docs/how-it-works.md)：每个阶段防的是什么，以及 Electron headers 策略
- [常见问题](docs/faq.md)
- [参与开发](docs/development.md)

## 许可证

MIT
