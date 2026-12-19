# Electron 自動更新選 Sparkle 還是 electron-updater？

Sparkle 面向 macOS，electron-updater 支援 Windows 和 Linux。Electron Release Kit 整合兩者，統一發布各平台的更新檔案。

選擇 Sparkle 還是 electron-updater 不必非此即彼。electron-updater、update-electron-app 與 Electron Forge 在 macOS 底層都使用 Squirrel.Mac，無法在無 Apple 開發者憑證時自動更新；而 Sparkle 既提供原生 macOS 彈窗體驗，又支援基於 EdDSA 的更新驗章。Electron Release Kit（ERK）在 macOS 走 Sparkle，在 Windows 和 Linux 走 electron-updater，並在同一份 GitHub Release 中交叉驗證所有清單。

## 保留 Windows / Linux 更新的 ESM 路由封裝

Electron Release Kit 同時支援 ESM 與 CommonJS。僅在非 macOS 平台按需載入 electron-updater，確保 macOS 不會走到 Squirrel.Mac。

```js
import { initSparkle } from 'electron-release-kit/main'

export async function checkAppUpdates() {
  if (process.platform === 'darwin') {
    const sparkle = initSparkle()
    return sparkle.available ? sparkle.checkForUpdates() : false
  }
  const { autoUpdater } = await import('electron-updater')
  await autoUpdater.checkForUpdatesAndNotify()
  return true
}
```

## electron-updater、update-electron-app、Electron Forge 與 ERK 對比

| 評估維度                   | 純 electron-updater         | update-electron-app              | Electron Forge              | electron-release-kit（ERK）                                                      |
| -------------------------- | --------------------------- | -------------------------------- | --------------------------- | -------------------------------------------------------------------------------- |
| 平台涵蓋                   | macOS、Windows、Linux       | macOS、Windows、Linux（deb/rpm） | macOS、Windows、Linux       | macOS（Sparkle）+ Windows/Linux（electron-updater）                              |
| 無 Apple 憑證實現 Mac 更新 | 不支援（Squirrel.Mac 攔截） | 不支援（需蘋果簽章與公證）       | 不支援（Squirrel.Mac 攔截） | 開箱支援（EdDSA + ad-hoc 簽章）                                                  |
| macOS 更新互動             | 需自行編寫前端更新提示      | 系統通知 / 預設彈窗              | 需自行編寫更新提示          | 原生 Sparkle 視窗，或由應用程式完全自繪（含下載 / 解壓即時進度）+ 主程序事件回呼 |
| 跨平台發布驗證             | 各平台清單需自行核對        | 依賴 update.electronjs.org 服務  | 各 Maker 分別發布至 GitHub  | 單工作流程統一驗證 appcast-\*.xml 與 latest\*.yml                                |
| 主程序執行期相依           | 需引入 electron-updater     | 需引入 update-electron-app       | 依賴 Forge 執行期設定       | electron-release-kit/main 零執行期相依                                           |

## 按作業系統分配更新檢查

在打包後的主程序等待 app.whenReady() 完成，再執行下面的 CommonJS 程式碼。需要安裝兩個依賴。已有定時檢查時避免重複觸發。

```js
if (process.platform === 'darwin') {
  const { initSparkle } = require('electron-release-kit/main')
  const updater = initSparkle()
  if (updater.available) updater.checkForUpdates()
} else {
  require('electron-updater').autoUpdater.checkForUpdatesAndNotify()
}
```

## 選型與遷移核對清單

- 在主程序中對 process.platform === 'darwin' 走 initSparkle()，其他平台保留 electron-updater。
- 從 Squirrel.Mac 切換到 Sparkle 時，需先發一個過渡版本或引導舊版使用者手動重裝，因為兩者清單格式不互通。
- 若包含 Windows arm64，務必將應用程式內的 electron-updater 升至 6.6.4 或更高版本。
- 只發布 Windows 或 Linux 時，可在 targets 中移除 macOS，無須接入 Sparkle 或設定金鑰。

## 什麼時候保留 electron-updater？

如果現有的 macOS 簽章和更新源執行穩定，保留統一的 API 可以降低維護成本。需要原生 macOS 更新體驗及 EdDSA 更新套件驗證時，可以選擇 Sparkle。

## 只改服務端更新源就能切換嗎？

不能。Sparkle 的 appcast 與 electron-updater 的清單格式不同。需要規劃過渡版本，將新更新模塊交付給舊使用者，或提供手動安裝說明。

## 只做 Windows 和 Linux 應用程式可以用 Electron Release Kit 嗎？

可以。在 release-kit.config.json 的 targets 中不填 macOS 目標即可，工作流程會跳過 Sparkle，同時繼續提供原子發布與 latest\*.yml 驗證。

## 不同平台更新套件的信任邊界有什麼區別？

macOS 更新套件由 Sparkle 使用 EdDSA 驗章；Windows 和 Linux 依賴 latest\*.yml 中的 SHA-512 摘要與公開 GitHub Release 來源（Windows 可選配程式碼簽章憑證）。

- [工作原理](https://pzrvm.github.io/electron-release-kit/zh-TW/how-it-works/)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-TW/quickstart/)
- [Electron 在 macOS 上自動更新需要 Apple 開發者憑證嗎？](https://pzrvm.github.io/electron-release-kit/zh-TW/macos-auto-update-without-certificate/)
- [Electron 自動更新報錯排查：macOS 簽章、已損壞與 latest.yml](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-auto-update-troubleshooting/)
- [electron-updater](https://www.electron.build/docs/features/auto-update/)
- [Sparkle](https://sparkle-project.org/documentation/)

## 相關指南

[如何在 macOS、Windows 和 Linux 上實作 Electron 應用程式內更新？](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-auto-update/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-updater-alternatives/)
