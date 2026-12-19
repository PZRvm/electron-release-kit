# 在 Electron 主程序接入 Sparkle 原生更新

Electron Release Kit 在打包 macOS 應用程式時嵌入 Sparkle 原生橋。在 Electron 就緒後，從主程序初始化更新功能。

在 Electron 中自行接入 Sparkle 通常需要維護 Objective-C 原生橋接程式碼、Xcode 建置環境以及與 Electron 版本對齊的標頭檔。Electron Release Kit（ERK）基於穩定的 Node-API（N-API v8）編譯原生橋，在打包階段自動嵌入官方 Sparkle.framework，並向主程序提供零執行期相依、同時支援 ESM 與 CommonJS 的封裝介面。更新介面預設用 Sparkle 的官方視窗，也可以由應用程式完全自繪，下載與解壓進度即時給到主程序。

## 常駐列應用如何配合 will-install 放行重啟

若應用程式在 before-quit 攔截結束以常駐選單列，必須在收到 will-install 時放行退出，否則 Sparkle 無法完成替換與重啟。will-install 內只做同步狀態儲存。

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

## 自己畫更新彈窗與進度條

傳 ui: 'custom' 後 Sparkle 不彈任何視窗：found 與 ready-to-install 停下來等你呼叫 acceptUpdate() 或 cancelUpdate()，下載與解壓進度以事件給出（1.9.0 起）。

```js
import { app } from 'electron'
import { initSparkle } from 'electron-release-kit/main'

// No native update window at all: your app draws its own dialog.
app.whenReady().then(() => {
  const sparkle = initSparkle({ ui: 'custom' })

  sparkle.on('found', ({ version, stage }) => {
    // What accepting does depends on stage: 'not-downloaded' starts the download,
    // 'downloaded' only extracts, 'installing' resumes an interrupted install and quits right away.
    showUpdateDialog(version, stage, {
      onAccept: () => sparkle.acceptUpdate(),
      onCancel: () => sparkle.cancelUpdate()
    })
  })

  sparkle.on('download-progress', ({ percent, receivedBytes, expectedBytes }) => {
    setProgress(percent, receivedBytes, expectedBytes) // your progress bar
  })
  sparkle.on('extraction-progress', ({ percent }) => setProgress(percent))

  sparkle.on('ready-to-install', () => {
    showReadyDialog({
      onAccept: () => sparkle.acceptUpdate(), // install and relaunch
      onCancel: () => sparkle.cancelUpdate() // postpone
    })
  })
})
// showUpdateDialog, setProgress and showReadyDialog are your own UI.
```

## 主程序介面與事件生命週期

| 介面 / 事件                             | 類型        | 作用與跨平台行為                                                                                                                    |
| --------------------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| initSparkle(options?)                   | 函式        | 在 app.whenReady() 後初始化原生橋；開發模式或 Windows/Linux 下安全降級不拋例外                                                      |
| sparkle.available / reason              | 布林 / 字串 | 就緒時為 true；不可用時透過 reason 說明原因（如 unsupported-platform、bridge-missing）                                              |
| sparkle.checkForUpdates()               | 方法        | 開始檢查更新：standard 模式彈 macOS 原生 Sparkle 更新視窗，custom 模式只把事件發給主程序；不可用或已有更新進行中時回傳 false        |
| found / not-found                       | 事件        | 通知是否在 appcast 中發現新版本；未發現時隨即進入 cycle-finished                                                                    |
| ui: 'standard' \| 'custom' \| 'none'    | 選項        | initSparkle 的更新介面：standard 彈官方原生視窗（預設）；custom 不彈任何原生視窗，由應用程式自繪更新介面；none 無介面，供腳本化演練 |
| acceptUpdate() / cancelUpdate()         | 方法        | 僅 custom 模式：應答暫存的 found / ready-to-install 詢問，選「安裝」或「暫不」；cancelUpdate() 也能中止進行中的下載                 |
| download-progress / extraction-progress | 事件        | 僅 custom 模式：下載進度（receivedBytes、expectedBytes、percent）與解壓進度（percent，0–100）                                       |
| ready-to-install                        | 事件        | 僅 custom 模式：驗簽與解壓完成，等宿主呼叫 acceptUpdate() 安裝或 cancelUpdate() 暫緩                                                |
| downloaded                              | 事件        | 更新套件下載完成，但此時尚未通過 EdDSA 驗證，不應在此執行不可逆操作                                                                 |
| will-install                            | 事件        | EdDSA 驗章通過且 Sparkle 即將重新啟動安裝；僅在此處做同步狀態清理                                                                   |

## 啟動時檢查一次

下面的範例在啟動時發起一次檢查。若希望使用者從選單觸發，請保留回傳的物件，在選單點選事件中呼叫 checkForUpdates。主程序沒有經過打包工具處理時，把工具包安裝到正式環境相依套件。

```js
import { app } from 'electron'
import { initSparkle } from 'electron-release-kit/main'

app.whenReady().then(() => {
  const sparkle = initSparkle()
  if (sparkle.available) sparkle.checkForUpdates()
})
```

## 主程序接入檢查清單

- 主程序未經過 Vite、Webpack 或 esbuild 打包時，將 electron-release-kit 安裝在 dependencies 而非 devDependencies。
- 僅在 app.whenReady() 之後的主執行緒中呼叫 initSparkle()。
- 在 will-install 中只執行同步清理，切勿在 before-quit 中無條件呼叫 event.preventDefault()。
- 將選單項的 enabled 綁定到 sparkle.available，即可在非 macOS 平台安全保留選單程式碼。
- 用 ui: 'custom' 自繪更新介面時，收到 found 與 ready-to-install 後要呼叫 acceptUpdate() 或 cancelUpdate() 應答，否則更新流程會一直等著。

## 為什麼 available 是 false？

在 electron . 開發模式或其他作業系統中，原生橋預設不可用。請用安裝後的 macOS 版本測試，確認建置時確實執行了打包鉤子。

## 安裝更新時應用程式為什麼不退出？

檢查 before-quit 監聽器是否取消了所有退出請求。允許安裝器退出應用程式，在收到 will-install 事件時只做同步清理。

## 每次升級 Electron 大版本都需要重新編譯原生橋嗎？

通常不需要。原生橋僅使用 C 層穩定的 Node-API（N-API v8），預設採用與 Electron 版本解耦的標頭檔策略，並在 CI 中持續驗證 Electron 33 與 45。

## electron-release-kit/main 會給應用程式帶來額外執行期相依套件嗎？

不會。主程序包裝層零執行期相依，在 Windows、Linux 與未打包開發環境均會自動靜默降級。

## 能用自己的更新彈窗與進度條嗎？

可以。給 initSparkle 傳 ui: 'custom'，Sparkle 就不再彈任何原生視窗：found 與 ready-to-install 事件發出後流程停住，等你呼叫 acceptUpdate() 或 cancelUpdate()；download-progress 與 extraction-progress 事件帶位元組數與百分比，用來更新進度條。下載、EdDSA 驗章與替換重啟仍由 Sparkle 完成。

- [API 與命令列](https://pzrvm.github.io/electron-release-kit/zh-TW/api/)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-TW/quickstart/)
- [如何在 macOS、Windows 和 Linux 上實作 Electron 應用程式內更新？](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-auto-update/)
- [Electron 自動更新報錯排查：macOS 簽章、已損壞與 latest.yml](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-auto-update-troubleshooting/)
- [範例應用程式版本 v1.0.0](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.0)
- [範例應用程式版本 v1.0.1](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.1)
- [發布紀錄](https://github.com/PZRvm/electron-release-kit-demo/actions/runs/48626829485)

## 相關指南

[Electron 在 macOS 上自動更新需要 Apple 開發者憑證嗎？](https://pzrvm.github.io/electron-release-kit/zh-TW/macos-auto-update-without-certificate/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-sparkle/)
