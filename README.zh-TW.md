# electron-release-kit

[简体中文](./README.md) | [繁體中文](./README.zh-TW.md) | [English](./README.en.md)

[![npm](https://img.shields.io/npm/v/electron-release-kit)](https://www.npmjs.com/package/electron-release-kit)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Kit self-test](https://github.com/PZRvm/electron-release-kit/actions/workflows/selftest.yml/badge.svg)](https://github.com/PZRvm/electron-release-kit/actions/workflows/selftest.yml)

讓任何基於 `electron-builder` 的 Electron 專案接入自動發布與更新：macOS 不需要 Apple 開發者憑證就能用官方 Sparkle 自動更新，Windows 沿用 `electron-updater` 的 NSIS 更新，再由一個 GitHub Actions 工作流程完成三目標打包與原子發布。不綁定框架或打包工具，TypeScript、JavaScript 都可以。

## 特性

- **不需要 Apple 開發者憑證。** macOS 的更新檔由官方 Sparkle 框架以 EdDSA 簽章驗證，應用程式用 ad-hoc 簽章即可。
- **Windows 不用改。** NSIS 安裝檔與更新繼續走 `electron-updater`。
- **一個工作流程，三個目標。** macOS arm64、macOS x64 與 Windows x64 一起建置、一起驗證、一起發布。
- **不覆寫已發布的版本。** 所有附件上傳並在遠端逐一核對通過後才公開，已發布的版本原樣保留。
- **不綁定框架。** 主程序包裝層零執行期相依，React、Vue、Svelte 或純 HTML 都可以使用。

## 前提

- 專案用 `electron-builder` 打包。
- `package.json` 的 `version` 是穩定版本號（`X.Y.Z`），GitHub 儲存庫寫在 electron-builder 設定的 `publish` 裡，或 `package.json` 的 `repository` 裡。
- 有一個 GitHub 儲存庫，以及一條產出正式建置的指令。
- CI 使用 Node.js 20 或更新版本。

## 接入

### 1. 安裝

```bash
npm install -D electron-release-kit
```

主程序不經過打包工具的專案，改用 `npm install electron-release-kit`，放進 `dependencies`。

### 2. 新增發布工作流程

```bash
npx electron-release-kit init
```

它會寫入 `.github/workflows/release.yml`，內容如下。這個檔案只負責呼叫本儲存庫的可複用工作流程，不想執行指令也可以直接複製：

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

選用參數：`--branch` 指定發布分支，`--head-branch` 只允許來自該分支的 PR 觸發發布，`--working-directory` 指定 monorepo 裡的應用目錄，`--build-command` 指定建置指令。加 `--print` 只查看內容，不寫入檔案。

```bash
npx electron-release-kit init --branch main --head-branch dev --working-directory apps/desktop --build-command "npm run build"
```

### 3. 產生更新金鑰

```bash
npx electron-release-kit keys generate --stdout
```

輸出一對金鑰。在儲存庫的 Settings → Secrets and variables → Actions 裡：

- 公鑰填入 **Variable** `SPARKLE_PUBLIC_ED_KEY`
- 私鑰填入 **Secret** `SPARKLE_PRIVATE_KEY`

私鑰請另行備份。已安裝的版本只認打包時寫入的那把公鑰，所以應用程式的整個生命週期都要用同一對金鑰。

### 4. 在應用程式裡加上「檢查更新」

```js
import { app, Menu } from 'electron'
import { initSparkle } from 'electron-release-kit/main'

app.whenReady().then(() => {
  const sparkle = initSparkle({
    onEvent: (event) => console.log('[sparkle]', event.type)
  })
  // Sparkle 即將安裝並重新啟動：只做同步收尾
  sparkle.on('will-install', () => flushState())

  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: '說明',
        submenu: [{ label: '檢查更新', click: () => sparkle.checkForUpdates() }]
      }
    ])
  )
})
```

更新視窗、下載、驗證與重新啟動都由 Sparkle 的標準介面完成。

### 5. 撰寫發布說明並合併

在 `changelogs/release-notes-v<版本號>.md` 寫下這個版本的更新說明，例如 `changelogs/release-notes-v1.2.0.md`，然後合併 PR。工作流程會在安裝相依套件之前檢查版本，建置三個目標，驗證每一份產物，最後發布 GitHub Release。

使用者在應用程式選單裡檢查更新。帶 Sparkle 的第一個版本仍需手動安裝，之後的版本都透過更新來源發送。

## 常用的工作流程輸入

| 輸入                    | 預設值  | 說明                                 |
| ----------------------- | ------- | ------------------------------------ |
| `build-command`         | 必填    | 正式建置指令                         |
| `sparkle-public-ed-key` | 必填    | Sparkle 公鑰，不是機密               |
| `working-directory`     | `.`     | 應用程式所在目錄，monorepo 專案使用  |
| `head-branch`           | 空      | 只允許來自該分支的已合併 PR 觸發發布 |
| `output-directory`      | `dist`  | electron-builder 的輸出目錄          |
| `dry-run`               | `false` | 只建置並驗證，不建立標籤和 Release   |

完整列表見[設定](docs/configuration.md#工作流输入)（簡體中文）。

## 文件

以下指南以簡體中文撰寫。

- [設定](docs/configuration.md)：`release-kit.config.json` 與工作流程輸入
- [主程序 API 與命令列](docs/api.md)
- [工作原理](docs/how-it-works.md)：每個階段防的是什麼，以及 Electron headers 策略
- [常見問題](docs/faq.md)
- [參與開發](docs/development.md)

## 授權

MIT
