# electron-release-kit

[English](https://github.com/PZRvm/electron-release-kit/blob/main/README.md) · [简体中文](https://github.com/PZRvm/electron-release-kit/blob/main/README.zh-CN.md) · [繁體中文](https://github.com/PZRvm/electron-release-kit/blob/main/README.zh-TW.md) | **[在 npm 查看](https://www.npmjs.com/package/electron-release-kit)** · **[專案官網](https://pzrvm.github.io/electron-release-kit/zh-TW/)**

[![npm version](https://img.shields.io/npm/v/electron-release-kit)](https://www.npmjs.com/package/electron-release-kit)
[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://github.com/PZRvm/electron-release-kit/blob/main/LICENSE)
[![Kit self-test](https://github.com/PZRvm/electron-release-kit/actions/workflows/selftest.yml/badge.svg)](https://github.com/PZRvm/electron-release-kit/actions/workflows/selftest.yml)

**`electron-release-kit`（Electron Release Kit / ERK）是一個可安裝的 npm 套件，提供 `erk` 命令列、零執行期相依的 `electron-release-kit/main` Sparkle 包裝層，以及可重複使用的 GitHub Actions 工作流程（`release.yml`），直接接入現有 `electron-builder` 專案——它不是範本儲存庫。**

任選一個或多個平台（`macOS`、`Windows`、`Linux`）。同一個可重複使用的工作流程會完成打包，等所有產物通過驗證後，再一起發布到同一個 GitHub Release，用 Sparkle 取代 macOS 上的 Squirrel.Mac，避免 ad-hoc 簽章觸發 `Could not get code signature for running application`。

- **macOS** — **無需 Apple 開發者憑證**，Sparkle 透過 EdDSA 簽章驗證更新套件。
- **Windows** — 發布 NSIS 安裝程式，透過 `electron-updater` 自動更新。
- **Linux** — 發布 AppImage 套件與更新中繼資料。

[5 步快速接入](#5-步快速接入) · [體驗 macOS 自動更新](#30-秒演示) · [Electron 打包發布指南](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-release/) · [Electron 應用程式內更新指南](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-auto-update/)

![electron-release-kit 全鏈路架構](https://raw.githubusercontent.com/PZRvm/electron-release-kit/main/docs/assets/zh-TW/architecture-overview.png)

## 30 秒演示

[electron-release-kit-demo](https://github.com/PZRvm/electron-release-kit-demo) 是一個**獨立的範例專案儲存庫**，透過安裝 `electron-release-kit` 並呼叫可重複使用工作流程 `release.yml` 來發布最小 Electron 應用程式。此應用程式在 macOS 上採用 ad-hoc 簽章，無須 Apple 開發者憑證，Sparkle 使用 EdDSA 驗證更新套件。

- **30 秒體驗**：下載 v1.0.0 DMG ([Apple silicon](https://github.com/PZRvm/electron-release-kit-demo/releases/download/v1.0.0/erk-demo-1.0.0-mac-arm64.dmg) / [Intel](https://github.com/PZRvm/electron-release-kit-demo/releases/download/v1.0.0/erk-demo-1.0.0-mac-x64.dmg)) → 首次開啟需經 Gatekeeper 放行（右鍵 → 打開，或系統設定 → 隱私權與安全性 → 仍要打開）→ 點擊 "Check for Updates" → 顯示 Sparkle 原生更新視窗 → 自動重新啟動並升級到 `v1.0.1`。
- **真實發布紀錄**：可檢視發布 `v1.0.0` 的 [GitHub Actions 執行紀錄](https://github.com/PZRvm/electron-release-kit-demo/actions/runs/48626829485) 與對應的 [v1.0.0 Release 頁面](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.0)。
- **選用範本起步**：該獨立示範儲存庫設為 GitHub Template，想瀏覽現成範例時可點擊 **Use this template**；既有專案直接透過 npm 安裝 `electron-release-kit` 即可。

## 為什麼使用 electron-release-kit？

| 常見痛點                                            | `electron-release-kit` 的做法                                                                                                                  |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| **macOS 沒買 Apple 開發者憑證，無法走官方自動更新** | 嵌入官方 Sparkle 框架並以 **EdDSA（Ed25519）簽章**驗證更新包，應用程式本體只需 ad-hoc 簽章（`identity: "-"`）                                  |
| **三平台各自打包，產物命名與清單容易對不上**        | 一個工作流程平行建置 `macOS arm64`、`macOS x64`、`Windows x64`（選用 Windows arm64 與 Linux），自動產生並核對 `appcast-*.xml` 與 `latest*.yml` |
| **CI 中途失敗導致 Release 出現半成品或覆蓋舊版**    | **原子發布**：先傳草稿 Release，全部附件在遠端逐一核對大小與 SHA-256 一致後才公開，已發布版本永不覆蓋                                          |
| **綁定特定前端框架或打包工具，改造成本高**          | 主程序包裝層**零執行期相依**，ESM / CommonJS 皆可用，支援 React、Vue、Svelte 或純 HTML，無須修改原有 `electron-builder` 設定                   |
| **合併僅修改文件的 PR 卻被迫重發一版**              | `npm ci` 前先執行**版本門禁**，若版本 tag 已存在、該版本已發布且僅文件異動則自動跳過建置                                                       |

### 快速方案比較與適用邊界

| 方案                                    | macOS 無 Apple 開發者憑證自動更新                 | Windows / Linux 更新                  | 原子發布與遠端摘要核對                       |
| --------------------------------------- | ------------------------------------------------- | ------------------------------------- | -------------------------------------------- |
| **`electron-release-kit`（ERK）**       | 支援 —— Sparkle + EdDSA（ad-hoc `identity: "-"`） | NSIS + AppImage（`electron-updater`） | 支援 —— 草稿上傳 + 大小與 SHA-256 核對       |
| 僅用 `electron-updater`（Squirrel.Mac） | 不支援 —— Squirrel.Mac 強制要求 Apple 簽章        | NSIS / AppImage / deb                 | 不支援 —— 各工作獨立上傳                     |
| `update-electron-app`                   | 不支援 —— 需 Apple 簽章與公證                     | Squirrel.Windows / Linux deb/rpm      | 不支援 —— 依賴 `update.electronjs.org`       |
| Electron Forge                          | 不支援 —— Squirrel.Mac 強制要求 Apple 簽章        | Squirrel.Windows / Linux              | 不支援 —— `@electron-forge/publisher-github` |

> **適用邊界與取捨**：需要 **公開** GitHub 儲存庫與 `electron-builder` 26.x（`Node.js >= 20`）；Windows 固定為 NSIS、Linux 固定為 AppImage。未公證應用的**第一個** `.dmg` 仍須使用者首次手動放行 Gatekeeper，且 EdDSA 金鑰對須長期保存不可遺失。

## 接入前提

開始前，請確認你的專案符合以下條件：

- 使用 `electron-builder` 26.x 打包，且有一條產出正式建置的指令（如 `npm run build`）。完整的相依版本範圍見設定指南的[相依版本支援矩陣](https://github.com/PZRvm/electron-release-kit/blob/main/docs/zh-TW/configuration.md#相依版本支援矩陣)。
- `package.json` 的 `version` 為穩定版本號（`X.Y.Z`）。
- GitHub 儲存庫已宣告在 `electron-builder` 設定的 `publish` 欄位或 `package.json` 的 `repository` 欄位中。
- CI 環境為 Node.js 20 或更新版本。

---

## 5 步快速接入

以下動圖示範了前 3 步的終端機操作（指令支援 `npx erk` 或完整套件名稱 `npx electron-release-kit`）：

![CLI 快速接入示範](https://raw.githubusercontent.com/PZRvm/electron-release-kit/main/docs/assets/zh-TW/quickstart-cli.gif)

### 第 1 步：安裝相依套件

```bash
npm install -D electron-release-kit
```

> **注意**：如果你的專案**沒有使用打包工具處理主程序程式碼**（直接由 Electron 執行原始碼），請改用 `npm install electron-release-kit` 將其安裝到 `dependencies`，確保安裝包內包含 `electron-release-kit/main`。

### 第 2 步：一鍵產生發布工作流程

```bash
npx erk init
```

> 在互動式終端機直接執行 `npx erk init` 時，會提示你選擇 **English / 简体中文 / 繁體中文**；亦可明確傳入 `--lang zh-CN|zh-TW|en` 或設定 `ERK_LANG` 跳過互動（腳本 / CI 環境會自動偵測系統語系）。

它會在儲存庫寫入 `.github/workflows/release.yml`（只負責呼叫本儲存庫的可複用工作流程，不想執行指令也可以直接複製）：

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
    uses: PZRvm/electron-release-kit/.github/workflows/release.yml@v1.9.1
    permissions:
      contents: write
    with:
      build-command: "npm run build"
      sparkle-public-ed-key: ${{ vars.SPARKLE_PUBLIC_ED_KEY }}
    secrets:
      SPARKLE_PRIVATE_KEY: ${{ secrets.SPARKLE_PRIVATE_KEY }}
```

> **工作流程引用**：`erk init` 預設產生與安裝版本對應的**不可變版本標籤**（如 `@v1.9.1`）：kit 升級後發布流程不會自動跟著變，把 `uses:` 行手動改成新版本的標籤即可（`npm ls electron-release-kit` 可查目前版本）。想保持以前的行為（自動跟隨 `v<major>` 標籤移動）請加 `--workflow-ref v1`；kit 版本號不是穩定版（如 `1.4.0-beta.2`）時沒有對應的發布標籤，會退回 `@v<major>` 並列印提醒。已有工作流程裡的 `@v1` 可以保持不變，`v<major>` 標籤仍隨每次發版移動；此時工作流程會自行用上新版 kit，專案相依套件裡的 kit 要跟著一起升級，否則建置工作會在打包前停下（見[常見問題與本地聯調](https://github.com/PZRvm/electron-release-kit/blob/main/docs/zh-TW/faq.md)第 13 條）。

常用產生參數（加 `--print` 可先預覽而不寫入檔案）：

```bash
# Monorepo 範例：指定應用程式子目錄，且只允許從 dev 分支合併到 main 的 PR 觸發發布
npx erk init --lang zh-TW --branch main --head-branch dev --working-directory apps/desktop --build-command "npm run build"
```

### 第 3 步：產生並設定 Sparkle EdDSA 金鑰

```bash
npx erk keys generate --stdout
```

指令會輸出一對金鑰。請打開你的 GitHub 儲存庫 **Settings → Secrets and variables → Actions**，分別填入對應分頁：

- **Variables** 分頁 → 新增 `SPARKLE_PUBLIC_ED_KEY`（填入第 1 行**公鑰**，非機密）
- **Secrets** 分頁 → 新增 `SPARKLE_PRIVATE_KEY`（填入第 2 行**私鑰**，嚴格保密）

![GitHub Repository Variables 與 Secrets 設定位置](https://raw.githubusercontent.com/PZRvm/electron-release-kit/main/docs/assets/zh-TW/github-secrets-setup.png)

> **重要提醒**：
>
> 1. 不要把 `SPARKLE_PUBLIC_ED_KEY` 誤填進 Secrets（工作流程透過 `vars.SPARKLE_PUBLIC_ED_KEY` 讀取）。
> 2. **請務必離線備份 `SPARKLE_PRIVATE_KEY`**。已安裝的應用程式只信任打包時寫入 `Info.plist` 的那把公鑰，應用程式的整個生命週期都應沿用同一對金鑰。

> **只發 Windows / Linux 的應用程式可以跳過這一步**：`targets` 裡沒有 macOS 目標時不需要 Sparkle 金鑰，兩個值留空即可（需要 1.4.0 及以上版本）。

### 第 4 步：在主程序接入「檢查更新」

在 Electron 主程序 `app.whenReady()` 之後初始化 Sparkle 並掛載選單項目（Windows 與 Linux 繼續沿用你原有的 `electron-updater` 邏輯）：

```js
import { app, Menu } from 'electron'
import { initSparkle } from 'electron-release-kit/main'

app.whenReady().then(() => {
  const sparkle = initSparkle({
    onEvent: (event) => console.log('[sparkle]', event.type)
  })

  // Sparkle 即將替換應用程式並重新啟動：只做同步收尾，不要在 before-quit 裡無條件 preventDefault()
  sparkle.on('will-install', () => flushState())

  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: '說明',
        submenu: [
          {
            label: '檢查更新',
            enabled: sparkle.available,
            click: () => sparkle.checkForUpdates()
          }
        ]
      }
    ])
  )
})
```

CommonJS 專案同樣支援：`const { initSparkle } = require('electron-release-kit/main')`。  
更新視窗、進度條、下載、EdDSA 驗簽與重新啟動皆由官方 Sparkle 標準介面自動接管；在非 macOS 或未打包的本地開發模式下，`initSparkle()` 會安全回傳 `available: false` 而不會拋出錯誤。

**應用程式內自繪更新介面**（無原生視窗）：傳入 `ui: 'custom'` 即可自繪更新對話框，下載、EdDSA 驗簽與重新啟動仍由 Sparkle 負責。發現更新與「可安裝」的詢問會暫存等待 `acceptUpdate()` / `cancelUpdate()`，下載與解壓進度以事件外發：

```js
const sparkle = initSparkle({ ui: 'custom' })

sparkle.on('found', (e) => {
  // 'installing' = 上次安裝在應用程式退出前沒完成：應答會立即安裝並退出，按「已就緒」等使用者確認
  if (e.stage === 'installing') return showInstallButton()
  sparkle.acceptUpdate() // 開始下載
})
sparkle.on('download-progress', (e) => setProgressBar(e.percent))
sparkle.on('extraction-progress', (e) => setExtractingLabel(e.percent))
sparkle.on('ready-to-install', () => showInstallButton()) // -> acceptUpdate() 安裝並重啟
sparkle.on('cycle-finished', () => resetUi())
```

`custom` 模式下何時檢查由宿主決定：Sparkle 的「自動檢查更新？」詢問按「不自動檢查」應答，不會在背景靜默下載更新檔（確需自動檢查時在 `Info.plist` 裡設定 `SUEnableAutomaticChecks`）；應用程式取消或延遲退出時，安裝會一直等到應用程式自行退出。

完整事件表與 `standard` / `custom` / `none` 三檔對比見 [`docs/api.md`](docs/api.md)。

若要在同一函式統一三端更新入口，可依平台分流：

```js
if (process.platform === 'darwin') {
  const sparkle = initSparkle()
  if (sparkle.available) sparkle.checkForUpdates()
} else {
  const { autoUpdater } = await import('electron-updater')
  autoUpdater.checkForUpdatesAndNotify()
}
```

### 第 5 步：撰寫更新說明並合併 PR 觸發發布

在應用程式的 `package.json` 所在目錄執行發行引導指令。依提示選擇 `patch`、`minor`、`major` 或指定版本，並選擇是否產生同版本的 Markdown。確認後會同步版本號與 npm 鎖定檔。加上 `--print` 可先預覽。

```bash
npx erk prepare-release
```

已有說明會直接沿用。若設定 `releaseNotes.strict: false`，可以略過手寫說明，由 kit 提供預設內容。 [發行引導指令](https://github.com/PZRvm/electron-release-kit/blob/main/docs/zh-TW/api.md#prepare-release)

需要[多語言發行說明](https://github.com/PZRvm/electron-release-kit/blob/main/docs/zh-TW/configuration.md#多語言發行說明)時，將英文寫在預設檔案中，每種譯文各自提交一個 Markdown 檔案。GitHub 會在英文正文上方顯示語言連結。

1. 如果手動撰寫發行說明，請按 `package.json` 的版本號命名 Markdown（例如 `1.2.0` 對應 `changelogs/release-notes-v1.2.0.md`）：

   ```markdown
   ### 新增功能

   - 支援 macOS 自動檢查與背景更新

   ### 問題修復

   - 修正首次啟動視窗位置偏移的問題
   ```

2. 提交並合併 PR 到發布分支（預設 `main`），工作流程將自動完成**版本門禁 → 三平台平行打包 → 驗證與簽章 → 原子發布**：

![GitHub Actions 三平台建置與發布流水線實景](https://raw.githubusercontent.com/PZRvm/electron-release-kit/main/docs/assets/zh-TW/github-actions-pipeline.png)

> **關於首次升級**：帶有 Sparkle 的**第一個版本**仍須由使用者手動下載 `.dmg` 安裝（以消除未公證應用程式首次安裝時的 Gatekeeper 限制），此後所有版本都會透過更新來源無縫升級。

---

## 一次發布會產出什麼？

每次成功發布會在 GitHub Release 公開 **10 項必需附件**（預設三個平台全發；不發 Intel Mac 時為 7 項），以及 Windows 選用的 `.blockmap` 增量檔案（只發其中一部分平台時，只包含對應平台的附件與發布說明）：

- **macOS 首次安裝**：`*-mac-arm64.dmg`、`*-mac-x64.dmg`（均通過 `hdiutil verify` 驗證）
- **macOS 自動更新**：`*-mac-arm64.zip`、`*-mac-x64.zip`、`appcast-arm64.xml`、`appcast-x64.xml`（含 EdDSA 簽章）
- **Windows 安裝與更新**：`*-win-x64-setup.exe`、`latest.yml`（SHA-512 一致性驗證）、`*.blockmap`（選用）
- **說明與驗證檔**：`release-notes-v<版本號>.md`、`SHA256SUMS.txt`

各附件的詳細用途與驗證規則見[發布產物清單](https://github.com/PZRvm/electron-release-kit/blob/main/docs/zh-TW/how-it-works.md#發布產物清單)。

宣告可選目標後會多出對應附件。`win-arm64` 增加 `*-win-arm64-setup.exe` 及其 `.blockmap`：兩個 Windows 安裝包共用一份 `latest.yml`（`x64` 排在前面），`electron-updater` 依裝置架構選擇安裝包。`linux-x64` / `linux-arm64` 增加 `*-linux-x86_64.AppImage` / `*-linux-arm64.AppImage`，以及各自的 `latest-linux.yml` / `latest-linux-arm64.yml`；Linux 上的自動更新與 Windows 一樣由 `electron-updater` 完成，使用 AppImage 格式。`win-arm64` 要求應用裡的 `electron-updater` 為 6.6.4 及以上版本。

## 選擇發布哪些平台

每個應用程式在自己的 `release-kit.config.json`（應用程式根目錄）裡決定，本儲存庫不需要為任何專案改動。不寫 `targets` 就發原有的三個平台。六個目標任選，只寫其中幾個也可以，例如暫不支援 Intel Mac 的應用程式只發 macOS Apple Silicon 與 Windows x64：

```json
{
  "targets": ["mac-arm64", "win-x64"]
}
```

工作流程只啟動列出的目標，`collect` 與 `publish` 也只驗證它們；產物裡出現沒列出的目標會直接報錯，不會被悄悄發布。

也可以只發一個平台。`targets` 裡沒有 macOS 目標時，Sparkle 金鑰（`sparkle-public-ed-key` 與 `SPARKLE_PRIVATE_KEY`）都不需要設定，例如一個只發 Windows 的應用程式：

```json
{
  "targets": ["win-x64", "win-arm64"]
}
```

Windows arm64 與 Linux 預設不建置，寫上才會發布：

```json
{
  "targets": ["mac-arm64", "mac-x64", "win-x64", "win-arm64", "linux-x64", "linux-arm64"]
}
```

| 想發布的內容                                             | 是否支援            |
| -------------------------------------------------------- | ------------------- |
| 原有的三個平台（macOS arm64、macOS x64、Windows x64）    | ✅                  |
| macOS Apple Silicon + Windows x64                        | ✅                  |
| 只發 macOS（Apple Silicon、Intel 任選）                  | ✅                  |
| 只發 Windows（x64、arm64 任選）                          | ✅                  |
| 加 Windows arm64（選用）                                 | ✅                  |
| 加 Linux AppImage，x64 / arm64（選用，也可以只發 Linux） | ✅                  |
| `targets` 為空                                           | ❌ 至少宣告一個目標 |

**更新的信任模型**：macOS 的更新套件由 Sparkle 用 EdDSA 驗證來源（更新套件裡的應用程式另有 ad-hoc 或開發者簽章）；Windows 與 Linux 的安裝套件**沒有**獨立的來源驗證——應用程式裡的 `electron-updater` 只核對發布清單裡的 SHA-512 與檔名。這兩個平台的更新來源就是 GitHub Release 本身：能改寫儲存庫 Release 的人就能替換安裝套件。需要更強的來源保證時，設定 Windows 程式碼簽章憑證（見設定指南的選用 Secret）；Linux 目前只有校驗和這一層。

`targets` 需要 electron-release-kit 1.2.0 及以上版本；只發單一平台（或 `targets` 裡沒有 macOS）需要 1.4.0 及以上版本；`win-arm64` 與 Linux 目標需要 1.3.0 及以上版本，舊版本會把它當作未知設定項報錯。完整說明見[設定指南](https://github.com/PZRvm/electron-release-kit/blob/main/docs/zh-TW/configuration.md#完整設定結構)。

## 常用的工作流程輸入

| 輸入                    | 預設值          | 說明                                                                               |
| ----------------------- | --------------- | ---------------------------------------------------------------------------------- |
| `build-command`         | **必填**        | 產出正式建置的指令（如 `npm run build`）                                           |
| `sparkle-public-ed-key` | 發 macOS 時必填 | Sparkle EdDSA 公鑰（填入儲存庫 Variable，非機密）；`targets` 沒有 macOS 目標時留空 |
| `working-directory`     | `.`             | 應用程式所在目錄，Monorepo 專案使用                                                |
| `head-branch`           | 空              | 只允許來自該分支的已合併 PR 觸發發布（空則不限制來源分支）                         |
| `output-directory`      | `dist`          | `electron-builder` 的輸出目錄                                                      |
| `lint-command`          | 空              | 建置前執行的檢查指令，留空則跳過                                                   |
| `dry-run`               | `false`         | 只建置、簽章並驗證，不建立 git tag 和 Release                                      |

完整輸入項目與 `release-kit.config.json` 設定參考見[設定指南](https://github.com/PZRvm/electron-release-kit/blob/main/docs/zh-TW/configuration.md#工作流程輸入與機密)。

---

## 文件導覽

| 文件                                                          | 官網閱讀                                                                      | 儲存庫原文                                                                                      |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| 快速接入與 5 步初始化                                         | [快速接入](https://pzrvm.github.io/electron-release-kit/zh-TW/quickstart/)    | [文件總覽](https://pzrvm.github.io/electron-release-kit/zh-TW/docs/)                            |
| 設定指南（`release-kit.config.json`、Monorepo、工作流程輸入） | [設定指南](https://pzrvm.github.io/electron-release-kit/zh-TW/configuration/) | [Markdown](https://github.com/PZRvm/electron-release-kit/blob/main/docs/zh-TW/configuration.md) |
| 主程序 API 與 `erk` 命令列（`sparkle`、`prepare-release`）    | [API 與命令列](https://pzrvm.github.io/electron-release-kit/zh-TW/api/)       | [Markdown](https://github.com/PZRvm/electron-release-kit/blob/main/docs/zh-TW/api.md)           |
| 工作原理（5 階段流水線、安全邊界與 headers 策略）             | [工作原理](https://pzrvm.github.io/electron-release-kit/zh-TW/how-it-works/)  | [Markdown](https://github.com/PZRvm/electron-release-kit/blob/main/docs/zh-TW/how-it-works.md)  |
| 常見問題與本地聯調（簽章、結束、Gatekeeper 與本地 HTTP 測試） | [常見問題](https://pzrvm.github.io/electron-release-kit/zh-TW/faq/)           | [Markdown](https://github.com/PZRvm/electron-release-kit/blob/main/docs/zh-TW/faq.md)           |
| 參與開發（CI 自測體系與 npm Trusted Publisher 發布）          | —                                                                             | [Markdown](https://github.com/PZRvm/electron-release-kit/blob/main/docs/zh-TW/development.md)   |

### 專題指南

- [Electron 打包發布全流程](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-release/) · [GitHub Actions 自動發布](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-github-actions/) · [`electron-builder` 發布設定](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-builder-release/)
- [Electron 應用程式內更新指南](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-auto-update/) · [Sparkle 主程序串接](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-sparkle/) · [無蘋果憑證 macOS 自動更新](https://pzrvm.github.io/electron-release-kit/zh-TW/macos-auto-update-without-certificate/)
- [自動更新報錯排查](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-auto-update-troubleshooting/) · [Sparkle 與 `electron-updater` 比較](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-updater-alternatives/) · [多平台多架構打包](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-cross-platform-build/)
- 機器可讀索引：[`llms.txt`](https://pzrvm.github.io/electron-release-kit/llms.txt) · [`llms-full.txt`](https://pzrvm.github.io/electron-release-kit/llms-full.txt)

## 授權

[MIT](https://github.com/PZRvm/electron-release-kit/blob/main/LICENSE)
