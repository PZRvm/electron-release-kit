# 在 Electron 主程序接入 Sparkle 原生更新

Electron Release Kit 在打包 macOS 應用程式時嵌入 Sparkle 原生橋。在 Electron 就緒後，從主程序初始化更新功能。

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

## 為什麼 available 是 false？

在 electron . 開發模式或其他作業系統中，原生橋預設不可用。請用安裝後的 macOS 版本測試，確認建置時確實執行了打包鉤子。

## 安裝更新時應用程式為什麼不退出？

檢查 before-quit 監聽器是否取消了所有退出請求。允許安裝器退出應用程式，在收到 will-install 事件時只做同步清理。

- [專案文件](https://github.com/PZRvm/electron-release-kit/blob/main/docs/zh-TW/api.md)
- [快速接入](https://pzrvm.github.io/electron-release-kit/zh-TW/#start)
- [範例應用程式版本 v1.0.0](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.0)
- [範例應用程式版本 v1.0.1](https://github.com/PZRvm/electron-release-kit-demo/releases/tag/v1.0.1)
- [發布紀錄](https://github.com/PZRvm/electron-release-kit-demo/actions/runs/48626829485)

## 相關指南

[Electron 在 macOS 上自動更新需要 Apple 開發者憑證嗎？](https://pzrvm.github.io/electron-release-kit/zh-TW/macos-auto-update-without-certificate/)

[HTML](https://pzrvm.github.io/electron-release-kit/zh-TW/electron-sparkle/)
