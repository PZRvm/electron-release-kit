# 如何在 macOS、Windows 和 Linux 上實作 Electron 應用程式內更新？

實作 Electron 自動更新時，macOS 使用 Sparkle，Windows 和 Linux 使用 electron-updater。Electron Release Kit（ERK）負責發布更新套件與清單，已安裝的應用程式負責檢查新版本。

在 Electron 主程序中整合更新程式。macOS 上等 app.whenReady() 完成後再呼叫 initSparkle()。Windows 和 Linux 上將 electron-updater 安裝為執行階段相依套件，呼叫它的 autoUpdater.checkForUpdates()。ERK 打包時會寫入 macOS 的更新來源網址，並在發布前核對 Windows 和 Linux 安裝套件中的儲存庫網址。

## 在 Electron 主程序啟動時檢查更新

設定好發布工作流程後，將這段 CommonJS 程式碼加入現有的主程序，使用打包後的應用程式測試。主程序未經打包工具處理時，請將 electron-release-kit 列為正式環境相依套件。在 Windows 和 Linux 上可監聽 update-downloaded 事件，提示使用者重新啟動應用程式。

```js
const { app } = require('electron')

app
  .whenReady()
  .then(async () => {
    if (!app.isPackaged) return
    if (process.platform === 'darwin') {
      const { initSparkle } = require('electron-release-kit/main')
      const sparkle = initSparkle()
      if (sparkle.available) sparkle.checkForUpdates()
    } else if (process.platform === 'win32' || process.platform === 'linux') {
      const { autoUpdater } = require('electron-updater')
      autoUpdater.on('error', console.error)
      await autoUpdater.checkForUpdates()
    }
  })
  .catch(console.error)
```

## 以 MyApp 1.2.3 為例查看各平台的更新檔案

| 目標        | 安裝套件 / 更新套件                                  | 更新引擎                    | 更新清單檔案              |
| ----------- | ---------------------------------------------------- | --------------------------- | ------------------------- |
| mac-arm64   | MyApp-1.2.3-mac-arm64.dmg, MyApp-1.2.3-mac-arm64.zip | Sparkle (EdDSA)             | appcast-arm64.xml         |
| mac-x64     | MyApp-1.2.3-mac-x64.dmg, MyApp-1.2.3-mac-x64.zip     | Sparkle (EdDSA)             | appcast-x64.xml           |
| win-x64     | MyApp-1.2.3-win-x64-setup.exe                        | electron-updater (NSIS)     | latest.yml                |
| win-arm64   | MyApp-1.2.3-win-arm64-setup.exe                      | electron-updater >= 6.6.4   | latest.yml（與 x64 共用） |
| linux-x64   | MyApp-1.2.3-linux-x86_64.AppImage                    | electron-updater (AppImage) | latest-linux.yml          |
| linux-arm64 | MyApp-1.2.3-linux-arm64.AppImage                     | electron-updater (AppImage) | latest-linux-arm64.yml    |

## 追蹤 macOS 範例從 v1.0.0 升級至 v1.0.1 的過程

使用 GitHub CLI 列出 macOS 範例應用程式的發布附件。以 arm64 版為例，開啟 appcast-arm64.xml，其中 enclosure 的網址應指向 arm64 的 ZIP 更新檔。DMG 用於首次安裝。Intel 版可開啟 appcast-x64.xml 核對。

```bash
gh release view v1.0.1 --repo PZRvm/electron-release-kit-demo --json assets --jq '.assets[].name'
```

## 應用程式找不到新版本時，先核對這四項

- 確認新版已公開發布。使用未登入 GitHub 的瀏覽器開啟更新清單，確認使用者無須權杖即可下載。
- 檢查 electron-builder 的第一個 publish 設定或 package.json 的 repository 是否指向實際發布版本的 GitHub 儲存庫。
- 在 macOS 的 Info.plist 中檢查 SUFeedURL。它指向的 appcast 要與已安裝的應用程式架構一致，新版的 sparkle:version 必須高於目前的 CFBundleVersion。
- 在 Windows 和 Linux 上檢查 resources/app-update.yml 中的儲存庫網址。開啟對應架構的更新清單，確認能從清單中的連結下載更新套件。

## 發布 GitHub Release 後，既有使用者就能在應用程式內更新嗎？

要看舊版是否已整合更新程式並檢查這個更新來源。如果 v1.0.0 沒有更新功能，使用者需要先手動安裝具備更新功能的版本，之後才能在應用程式內升級。

## 如何確認 Electron 自動更新成功？

在測試用的 Mac 上以 DMG 安裝範例應用程式 v1.0.0。在應用程式內檢查更新並確認升級，重新啟動應用程式後查看版本號碼。如果最新的相容版本仍是 v1.0.1，應用程式應顯示 1.0.1。

## Windows 和 Linux 能共用 latest.yml 嗎？

Windows x64 和 arm64 的 NSIS 安裝程式共用 latest.yml，arm64 需要 electron-updater 6.6.4 或更新版本。Linux AppImage 依架構讀取清單，x64 使用 latest-linux.yml，arm64 使用 latest-linux-arm64.yml。

## 如何依使用者語言顯示版本說明？

設定 releaseNotes.translations 後，macOS 應用程式依語言選擇更新來源，例如 appcast-arm64.zh-CN.xml。Windows 應用程式讀取 latest.yml 裡的 localizedReleaseNotes。沒有對應譯文時，應用程式應顯示預設說明。

- [工作原理](https://pzrvm.github.io/electron-release-kit/zh-TW/how-it-works/)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-TW/quickstart/)
- [在 Electron 主程序接入 Sparkle 原生更新](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-sparkle/)
- [Electron 自動更新報錯排查：macOS 簽章、已損壞與 latest.yml](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-auto-update-troubleshooting/)
- [範例應用程式版本 v1.0.0](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.0)
- [範例應用程式版本 v1.0.1](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.1)
- [發布紀錄](https://github.com/PZRvm/electron-release-kit-demo/actions/runs/48626829485)
- [主程序 API](https://pzrvm.github.io/electron-release-kit/zh-TW/api/)
- [electron-updater](https://www.electron.build/docs/features/auto-update/)
- [Sparkle](https://sparkle-project.org/documentation/)

## 相關指南

[Electron 自動更新選 Sparkle 還是 electron-updater？](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-updater-alternatives/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-auto-update/)
