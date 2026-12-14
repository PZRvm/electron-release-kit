# Electron 自動更新選 Sparkle 還是 electron-updater？

Sparkle 面向 macOS，electron-updater 支援多個平台。Electron Release Kit 在 macOS 整合 Sparkle，在 Windows 和 Linux 沿用 electron-updater，並統一發布各平台的更新檔案。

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

## 什麼時候保留 electron-updater？

如果現有的 macOS 簽章和更新源執行穩定，保留統一的 API 可以降低維護成本。需要原生 macOS 更新體驗及 EdDSA 更新套件驗證時，可以選擇 Sparkle。

## 只改服務端更新源就能切換嗎？

不能。Sparkle 的 appcast 與 electron-updater 的清單格式不同。需要規劃過渡版本，將新更新模塊交付給舊使用者，或提供手動安裝說明。

- [專案文件](https://github.com/PZRvm/electron-release-kit/blob/main/docs/zh-TW/how-it-works.md)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-TW/#start)
- [electron-updater](https://www.electron.build/docs/features/auto-update/)
- [Sparkle](https://sparkle-project.org/documentation/)

## 相關指南

[Electron 自動更新怎樣找到正確的安裝套件？](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-auto-update/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-updater-alternatives/)
